import { supabase } from './supabase';
export function productImageUrl(path: string | null | undefined) {
  return path
    ? supabase?.storage.from('freshclub-products').getPublicUrl(path).data.publicUrl
    : undefined;
}
