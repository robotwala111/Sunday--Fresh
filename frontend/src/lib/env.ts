import { z } from 'zod';
import { isPublicSupabaseKey } from '../../../shared/public-key';
const schema = z.object({ url: z.url(), key: z.string().refine(isPublicSupabaseKey) });
const parsed = schema.safeParse({
  url: import.meta.env.VITE_SUPABASE_URL,
  key: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
});
export const environment = parsed.success ? parsed.data : null;
