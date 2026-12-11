-- Additive database completion; existing business data is retained.
create table public.fc_order_status_history (
 id bigint generated always as identity primary key,
 order_id uuid not null references public.fc_orders(id),
 from_status text check(from_status in ('received','confirmed','packed','delivered','cancelled')),
 to_status text not null check(to_status in ('received','confirmed','packed','delivered','cancelled')),
 actor_id uuid references auth.users(id), changed_at timestamptz not null default now()
);
create index fc_status_history_order on public.fc_order_status_history(order_id,id);
alter table public.fc_order_status_history enable row level security;
revoke all on public.fc_order_status_history from public,anon,authenticated;
grant select on public.fc_order_status_history to authenticated;
create policy staff_read on public.fc_order_status_history for select to authenticated using(public.fc_staff_role() is not null);
-- Retain an initial known state for records that predate this migration. Do not invent intermediate events.
insert into public.fc_order_status_history(order_id,to_status,changed_at)
select id,status,updated_at from public.fc_orders;
create function public.fc_capture_order_status() returns trigger language plpgsql security definer set search_path='' as $$
 begin
 if tg_op='INSERT' then
  insert into public.fc_order_status_history(order_id,to_status,actor_id,changed_at) values(new.id,new.status,auth.uid(),new.created_at);
 elsif new.status is distinct from old.status then
  insert into public.fc_order_status_history(order_id,from_status,to_status,actor_id) values(new.id,old.status,new.status,auth.uid());
 end if;
 return new;
 end;
$$;
create trigger capture_status after insert or update of status on public.fc_orders for each row execute function public.fc_capture_order_status();
revoke all on function public.fc_capture_order_status() from public,anon,authenticated;
-- Payment status is derived from the immutable invoice and ledger, independent of fulfilment.
create view public.fc_order_payment_summaries with (security_invoker=true) as
select o.id order_id,i.id invoice_id,i.total_paise,
 coalesce(p.paid_paise,0)::bigint paid_paise,
 case when i.id is null then null else (i.total_paise-coalesce(p.paid_paise,0))::bigint end balance_paise,
 case when i.id is null then 'unbilled' when coalesce(p.paid_paise,0)>=i.total_paise then 'paid' when coalesce(p.paid_paise,0)>0 then 'partially_paid' else 'unpaid' end payment_status
from public.fc_orders o left join public.fc_invoices i on i.order_id=o.id
left join (select invoice_id,sum(amount_paise) paid_paise from public.fc_payments group by invoice_id) p on p.invoice_id=i.id;
revoke all on public.fc_order_payment_summaries from public,anon,authenticated;
grant select on public.fc_order_payment_summaries to authenticated;

create function public.fc_admin_order(p_order_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
 begin perform public.fc_require_staff(); return public.fc_order_receipt(p_order_id); end;
$$;
revoke all on function public.fc_admin_order(uuid) from public,anon,authenticated;
grant execute on function public.fc_admin_order(uuid) to authenticated;
-- Support common foreign-key lookups without adding duplicate domain tables.
create index fc_addresses_customer on public.fc_addresses(customer_id);
create index fc_round_products_round on public.fc_round_products(round_id);
create index fc_items_order on public.fc_order_items(order_id);
create index fc_purchase_items_variant on public.fc_purchase_items(variant_id);
create index fc_movements_order on public.fc_inventory_movements(order_id) where order_id is not null;
-- CHECK constraints must reject NULL references rather than treating NULL as a pass.
alter table public.fc_payments add constraint fc_upi_reference_required check(method<>'upi' or (reference is not null and length(trim(reference)) between 1 and 100)) not valid;
alter table public.fc_payments validate constraint fc_upi_reference_required;

-- Small, owner-only configuration API. Field allowlists prevent mass assignment.
create or replace function public.fc_configure(p_entity text,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
 declare tbl text; allowed text[]; cols text; assignments text; result jsonb; pk text; row_exists boolean; begin
 perform public.fc_require_staff(true);
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid configuration fields'; end if;
 case p_entity
 when 'category' then tbl:='fc_categories'; allowed:=array['id','name','slug','sort_order','active'];
 when 'product' then tbl:='fc_products'; allowed:=array['id','category_id','name','description','image_path','active'];
 when 'variant' then tbl:='fc_product_variants'; allowed:=array['id','product_id','sku','name','unit_code','pricing_mode','price_paise','pricing_quantity','pack_weight_grams','min_quantity','quantity_step','active'];
 when 'round' then tbl:='fc_delivery_rounds'; allowed:=array['id','delivery_date','opens_at','cutoff_at','cancellation_cutoff_at','delivery_starts_at','active','announcement'];
 when 'round_product' then tbl:='fc_round_products'; allowed:=array['id','round_id','variant_id','price_paise','inventory_mode','listed'];
 when 'unit' then tbl:='fc_units'; allowed:=array['code','label','is_weight'];
 when 'settings' then
  if exists(select 1 from jsonb_object_keys(p_data) k where k<>'cancellation_minutes_before') then raise exception 'Invalid configuration fields'; end if;
  if p_data ? 'cancellation_minutes_before' then update public.fc_business_settings set cancellation_minutes_before=(p_data->>'cancellation_minutes_before')::integer where id; end if;
  return (select to_jsonb(s) from public.fc_business_settings s where id);
 else raise exception 'Unknown configuration entity'; end case;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) k where not k=any(allowed)) then raise exception 'Invalid configuration fields'; end if;
 pk:=case when p_entity='unit' then 'code' else 'id' end;
 row_exists:=false;
 if p_data ? pk then
  execute format('select true from public.%I where %I=(jsonb_populate_record(null::public.%I,$1)).%I for update',tbl,pk,tbl,pk) into row_exists using p_data;
 end if;
 -- Units/pricing semantics cannot change after any order has snapshotted that variant.
 if p_entity='variant' and p_data ? 'id' and exists(select 1 from public.fc_order_items where variant_id=(p_data->>'id')::uuid) and exists(select 1 from public.fc_product_variants v where v.id=(p_data->>'id')::uuid and ((p_data ? 'unit_code' and v.unit_code is distinct from p_data->>'unit_code') or (p_data ? 'pricing_mode' and v.pricing_mode is distinct from p_data->>'pricing_mode') or (p_data ? 'pricing_quantity' and v.pricing_quantity is distinct from (p_data->>'pricing_quantity')::integer))) then raise exception 'Create a new variant to change ordered units'; end if;
 if p_entity='round' and not p_data ? 'cancellation_cutoff_at' and p_data ? 'delivery_starts_at' then
  p_data:=p_data||jsonb_build_object('cancellation_cutoff_at',(p_data->>'delivery_starts_at')::timestamptz-make_interval(mins=>(select cancellation_minutes_before from public.fc_business_settings where id)));
 end if;
 select string_agg(format('%I',k),','),string_agg(format('%I=excluded.%I',k,k),',') filter(where k not in ('id','code')) into cols,assignments from jsonb_object_keys(p_data) k;
 if cols is null or assignments is null then raise exception 'No configuration fields'; end if;
 if coalesce(row_exists,false) then
  select string_agg(format('%I=(jsonb_populate_record(null::public.%I,$1)).%I',k,tbl,k),',') into assignments from jsonb_object_keys(p_data) k where k<>pk;
  execute format('update public.%I as target set %s where %I=(jsonb_populate_record(null::public.%I,$1)).%I returning to_jsonb(target.*)',tbl,assignments,pk,tbl,pk) into result using p_data;
 else
  execute format('insert into public.%I as target (%s) select %s from jsonb_populate_record(null::public.%I,$1) returning to_jsonb(target.*)',tbl,cols,cols,tbl) into result using p_data;
 end if;
 return result;
 end;
$$;

create or replace function public.fc_order_receipt(p_order_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',o.id,'reference',o.reference,'status',o.status,'created_at',o.created_at,'estimated_total_paise',o.estimated_total_paise,
 'payment',(select to_jsonb(s)-'order_id' from public.fc_order_payment_summaries s where s.order_id=o.id),
 'status_history',coalesce((select jsonb_agg(jsonb_build_object('status',h.to_status,'changed_at',h.changed_at) order by h.id) from public.fc_order_status_history h where h.order_id=o.id),'[]'::jsonb),
 'delivery',o.delivery_snapshot,'items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',i.product_name,'variant',i.variant_name,'unit',i.unit_code,'pricing_mode',i.pricing_mode,'unit_price_paise',i.unit_price_paise,'pricing_quantity',i.pricing_quantity,'requested_quantity',i.requested_quantity,'confirmed_quantity',i.confirmed_quantity,'fulfilled_quantity',i.fulfilled_quantity) order by i.id) from public.fc_order_items i where i.order_id=o.id),'[]'::jsonb),
 'invoice',(select jsonb_build_object('id',inv.id,'reference',inv.reference,'total_paise',inv.total_paise,'paid_paise',coalesce((select sum(pay.amount_paise) from public.fc_payments pay where pay.invoice_id=inv.id),0)) from public.fc_invoices inv where inv.order_id=o.id)) from public.fc_orders o where o.id=p_order_id;
$$;
