-- Read-only verification. No application records or credentials returned.
select jsonb_build_object(
 'tables',(select count(*) from pg_tables where schemaname='public' and tablename like 'fc_%'),
 'tables_with_rls',(select count(*) from pg_tables where schemaname='public' and tablename like 'fc_%' and rowsecurity),
 'public_foreign_keys',(select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_class r on r.oid=c.confrelid join pg_namespace n on n.oid=t.relnamespace join pg_namespace rn on rn.oid=r.relnamespace where c.contype='f' and n.nspname='public' and rn.nspname='public' and t.relname like 'fc_%'),
 'anon_readable_tables',(select coalesce(jsonb_agg(c.relname),'[]') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'fc_%' and has_table_privilege('anon',c.oid,'select')),
 'anon_executable_functions',(select coalesce(jsonb_agg(p.proname order by p.proname),'[]') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'fc_%' and has_function_privilege('anon',p.oid,'execute')),
 'unsafe_definer_functions',(select coalesce(jsonb_agg(p.proname),'[]') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'fc_%' and p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'],false)),
 'payment_summary_invoker',(select reloptions @> array['security_invoker=true'] from pg_class where oid='public.fc_order_payment_summaries'::regclass),
 'product_photo_bucket',(select count(*) from storage.buckets where id='freshclub-products' and public and file_size_limit=2097152),
 'customers',(select count(*) from public.fc_customers),
 'orders',(select count(*) from public.fc_orders),
 'payments',(select count(*) from public.fc_payments),
 'owner_profiles',(select count(*) from public.fc_staff_profiles where active and role='owner')
) verification;
