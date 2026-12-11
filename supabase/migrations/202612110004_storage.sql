-- Only product photography is public. Never store customer files in this bucket.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('freshclub-products','freshclub-products',true,2097152,array['image/jpeg','image/png','image/webp']) on conflict(id) do nothing;
create policy fc_product_images_read on storage.objects for select to anon,authenticated using(bucket_id='freshclub-products');
create policy fc_product_images_insert on storage.objects for insert to authenticated with check(bucket_id='freshclub-products' and public.fc_staff_role()='owner');
create policy fc_product_images_update on storage.objects for update to authenticated using(bucket_id='freshclub-products' and public.fc_staff_role()='owner') with check(bucket_id='freshclub-products' and public.fc_staff_role()='owner');
create policy fc_product_images_delete on storage.objects for delete to authenticated using(bucket_id='freshclub-products' and public.fc_staff_role()='owner');
