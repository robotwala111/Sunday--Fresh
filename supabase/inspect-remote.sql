-- One read-only result; no customer rows, credentials or order details.
select jsonb_build_object(
 'database',current_database(), 'role',current_user,
 'tables',(select coalesce(jsonb_agg(jsonb_build_object('schema',schemaname,'table',tablename,'rls',rowsecurity) order by schemaname,tablename),'[]') from pg_tables where schemaname in ('public','supabase_migrations')),
 'columns',(select coalesce(jsonb_agg(jsonb_build_object('table',table_name,'column',column_name,'type',data_type,'nullable',is_nullable) order by table_name,ordinal_position),'[]') from information_schema.columns where table_schema='public' and table_name like 'fc_%'),
 'constraints',(select coalesce(jsonb_agg(jsonb_build_object('name',c.conname,'type',c.contype,'table',c.conrelid::regclass::text,'definition',pg_get_constraintdef(c.oid)) order by c.conname),'[]') from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public'),
 'policies',(select coalesce(jsonb_agg(jsonb_build_object('schema',schemaname,'table',tablename,'policy',policyname,'roles',roles,'command',cmd,'using',qual,'check',with_check) order by schemaname,tablename,policyname),'[]') from pg_policies where schemaname in ('public','storage')),
 'functions',(select coalesce(jsonb_agg(jsonb_build_object('name',p.proname,'security_definer',p.prosecdef,'settings',p.proconfig,'grants',p.proacl) order by p.proname),'[]') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'fc_%'),
 'views',(select coalesce(jsonb_agg(jsonb_build_object('name',viewname,'definition',definition) order by viewname),'[]') from pg_views where schemaname='public' and viewname like 'fc_%')
) inspection;
