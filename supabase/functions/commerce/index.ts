import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createCommerceHandler } from './handler.ts';
const client = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
Deno.serve(
  createCommerceHandler({
    rpc: async (name, args) => {
      const { data, error } = await client.rpc(name, args);
      return { data, error };
    },
    allowedOrigins: (Deno.env.get('FRESHCLUB_ALLOWED_ORIGINS') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    rateLimitSalt: Deno.env.get('FRESHCLUB_RATE_LIMIT_SALT') || '',
  }),
);
