type RpcError = { code?: string; message: string };
type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: RpcError | null }>;
export type CommerceDependencies = { rpc: Rpc; allowedOrigins: string[]; rateLimitSalt: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createCommerceHandler(dependencies: CommerceDependencies) {
  return async (request: Request) => {
    const origin = request.headers.get('origin');
    const allowed = origin !== null && dependencies.allowedOrigins.includes(origin);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Origin',
      ...(allowed
        ? {
            'Access-Control-Allow-Origin': origin!,
            'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
          }
        : {}),
    };
    const respond = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), { status, headers });
    if (origin && !allowed) return respond(403, { error: 'Origin is not allowed.' });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return respond(405, { error: 'POST required.' });
    if (!dependencies.rateLimitSalt) return respond(503, { error: 'Service is not configured.' });
    try {
      // Stream with a hard cap: do not trust Content-Length or buffer arbitrary bodies.
      const reader = request.body?.getReader();
      if (!reader) return respond(400, { error: 'Request body required.' });
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 32768) {
          await reader.cancel();
          return respond(413, { error: 'Request too large.' });
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const body = JSON.parse(new TextDecoder().decode(bytes));
      if (
        !body ||
        !['checkout', 'track', 'cancel'].includes(body.action) ||
        typeof body.token !== 'string' ||
        !/^[0-9a-f]{64}$/.test(body.token)
      )
        return respond(400, { error: 'Invalid request.' });
      // IP is an advisory signal: hosted proxies may vary and headers are not authentication.
      // Token and project-wide budgets below remain effective if the IP signal changes.
      const ip = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'unknown';
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${dependencies.rateLimitSalt}:ip:${ip}`),
      );
      const key = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
        '',
      );
      const tokenDigest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${dependencies.rateLimitSalt}:token:${body.token}`),
      );
      const tokenKey = Array.from(new Uint8Array(tokenDigest), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
      const rate = await dependencies.rpc('fc_enforce_guest_rate', {
        p_ip_hash: key,
        p_token_hash: tokenKey,
        p_action: body.action,
      });
      if (rate.error)
        return respond(rate.error.code === 'P0429' ? 429 : 503, {
          error:
            rate.error.code === 'P0429'
              ? 'Too many requests. Try again shortly.'
              : 'Service unavailable.',
        });
      if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload))
        return respond(400, { error: 'Invalid request.' });
      if (body.action !== 'checkout' && !uuid.test(body.payload.order_id || ''))
        return respond(400, { error: 'Invalid order reference.' });
      const result =
        body.action === 'checkout'
          ? await dependencies.rpc('fc_place_order', {
              p_request: body.payload,
              p_token: body.token,
              p_source: 'online',
            })
          : await dependencies.rpc('fc_guest_order', {
              p_order_id: body.payload.order_id,
              p_token: body.token,
              p_cancel: body.action === 'cancel',
            });
      if (result.error) {
        const message = result.error.message;
        const safe = [
          'Outside service area',
          'Invalid customer details',
          'Invalid delivery details',
          'Invalid Saturday delivery round',
          'Ordering cutoff reached or ordering not open',
          'Product is unavailable',
          'Quantity must be an integer',
          'Invalid quantity',
          'Empty or duplicate basket items',
          'Invalid basket',
          'Insufficient stock',
          'Idempotency conflict',
          'Order not found',
          'Cancellation cutoff reached or order already packed',
        ];
        return respond(
          message === 'Order not found' ? 404 : result.error.code === 'P0001' ? 409 : 400,
          {
            error: safe.includes(message)
              ? message
              : 'Unable to process this request. Check the details and retry with the same reference.',
          },
        );
      }
      return respond(200, result.data);
    } catch {
      return respond(400, { error: 'Invalid request.' });
    }
  };
}
