import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database.generated';
import { environment } from './env';
export const supabase = environment
  ? createClient<Database>(environment.url, environment.key)
  : null;
