alter table public.fc_business_settings add column environment text not null default 'development' check(environment in ('development','production'));
create table public.fc_legacy_imports (
 source_hash text primary key, catalog_snapshot jsonb not null, reconciliation jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.fc_legacy_imports enable row level security;
revoke all on public.fc_legacy_imports from public,anon,authenticated;
grant select on public.fc_legacy_imports to authenticated;
create policy staff_read on public.fc_legacy_imports for select to authenticated using(public.fc_staff_role() is not null);
create function public.fc_import_legacy(p_plan jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
 declare p jsonb; o jsonb; i jsonb; existing jsonb; result jsonb; begin
 if (select environment from public.fc_business_settings where id)<>'development' then raise exception 'Legacy import is development-only'; end if;
 if p_plan->>'version'<>'1' or coalesce(p_plan->>'source_hash','') !~ '^[0-9a-f]{64}$' then raise exception 'Invalid migration plan'; end if;
 perform pg_advisory_xact_lock(88341902);
 select reconciliation into existing from public.fc_legacy_imports where source_hash=p_plan->>'source_hash';
 if found then return existing; end if;
 for p in select value from jsonb_array_elements(p_plan->'products') loop
  insert into public.fc_products(id,legacy_id,name,active) values((p->>'id')::uuid,p->>'legacy_id',p->>'name',(p->>'active')::boolean) on conflict(id) do nothing;
  insert into public.fc_product_variants(id,product_id,sku,name,unit_code,pricing_mode,price_paise,pricing_quantity,active)
  values((p->>'variant_id')::uuid,(p->>'id')::uuid,'LEGACY-'||(p->>'variant_id'),p->>'name',p->>'unit',p->>'pricing_mode',(p->>'price_paise')::bigint,(p->>'pricing_quantity')::integer,(p->>'active')::boolean) on conflict(id) do nothing;
 end loop;
 for o in select value from jsonb_array_elements(p_plan->'orders') loop
  select historical_snapshot into existing from public.fc_orders where id=(o->>'id')::uuid;
  if found then if existing is distinct from o->'historical_snapshot' then raise exception 'Historical order conflicts with imported record'; end if; continue; end if;
  insert into public.fc_orders(id,reference,idempotency_key,request_hash,source,status,customer_snapshot,delivery_snapshot,notes,estimated_total_paise,historical_snapshot,created_at)
  values((o->>'id')::uuid,o->>'reference',(o->>'id')::uuid,p_plan->>'source_hash','legacy',o->>'status',o->'customer_snapshot',o->'delivery_snapshot',o->>'notes',(o->>'total_paise')::bigint,o->'historical_snapshot',(o->>'created_at')::timestamptz);
  for i in select value from jsonb_array_elements(o->'items') loop
   insert into public.fc_order_items(id,order_id,variant_id,product_name,variant_name,unit_code,pricing_mode,unit_price_paise,pricing_quantity,requested_quantity,confirmed_quantity,fulfilled_quantity)
   values((i->>'id')::uuid,(o->>'id')::uuid,(i->>'variant_id')::uuid,i->>'name',i->>'name',i->>'unit',i->>'pricing_mode',coalesce((i->>'price_paise')::bigint,0),(i->>'pricing_quantity')::integer,(i->>'quantity')::integer,null,null);
  end loop;
 end loop;
 result:=jsonb_build_object('orders',(select count(*) from public.fc_orders where id in (select (x->>'id')::uuid from jsonb_array_elements(p_plan->'orders') x)),
 'items',(select count(*) from public.fc_order_items where order_id in (select (x->>'id')::uuid from jsonb_array_elements(p_plan->'orders') x)),
 'original_total_paise',(select coalesce(sum(estimated_total_paise),0) from public.fc_orders where id in (select (x->>'id')::uuid from jsonb_array_elements(p_plan->'orders') x)));
 if result->>'orders' is distinct from p_plan->'report'->>'orders' or result->>'items' is distinct from p_plan->'report'->>'items' or result->>'original_total_paise' is distinct from p_plan->'report'->>'original_total_paise' then raise exception 'Migration reconciliation failed'; end if;
 insert into public.fc_legacy_imports(source_hash,catalog_snapshot,reconciliation) values(p_plan->>'source_hash',p_plan->'catalog_snapshot',result);
 return result;
 end;
$$;
revoke all on function public.fc_import_legacy(jsonb) from public,anon,authenticated;
grant execute on function public.fc_import_legacy(jsonb) to service_role;
