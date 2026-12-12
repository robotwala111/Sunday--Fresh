-- Simple till records: server-priced sales, without invoices or inventory prerequisites.
create table public.fc_sales (
 id uuid primary key default gen_random_uuid(), request_key uuid not null unique,
 request_hash text not null, order_id uuid unique references public.fc_orders(id),
 customer text not null default '', flat text not null default '',
 method text not null check(method in ('cash','upi','pending')),
 items jsonb not null, total_paise bigint not null check(total_paise>=0),
 sold_at timestamptz not null default now(), staff_id uuid not null references auth.users(id)
);
alter table public.fc_sales enable row level security;
create policy fc_sales_staff on public.fc_sales for select to authenticated using (public.fc_staff_role() is not null);
grant select on public.fc_sales to authenticated;
create function public.fc_save_sale(p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.fc_sales; o public.fc_orders; v public.fc_product_variants;
 line jsonb; lines jsonb:='[]'; quantity integer; price bigint; amount bigint; total bigint:=0;
 fingerprint text; order_id uuid; sale_round uuid; key_id uuid;
begin
 perform public.fc_require_staff();
 key_id:=(p_request->>'key')::uuid;
 if key_id is null then raise exception 'Sale key required'; end if;
 fingerprint:=encode(sha256(convert_to(p_request::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(key_id::text,0));
 select * into s from public.fc_sales where request_key=key_id;
 if found then
  if s.request_hash<>fingerprint then raise exception 'Sale retry details changed'; end if;
  return to_jsonb(s);
 end if;
 if coalesce(p_request->>'method','') not in ('cash','upi','pending') then raise exception 'Choose cash, UPI or pending'; end if;
 if length(coalesce(p_request->>'customer',''))>80 or length(coalesce(p_request->>'flat',''))>250 then raise exception 'Customer details too long'; end if;
 order_id:=nullif(p_request->>'order_id','')::uuid;
 sale_round:=nullif(p_request->>'round_id','')::uuid;
 if order_id is not null then
  select * into o from public.fc_orders where id=order_id for update;
  if not found or o.status in ('cancelled','delivered') or o.source='legacy' then raise exception 'Order is unavailable for billing'; end if;
  if exists(select 1 from public.fc_invoices where fc_invoices.order_id=o.id) then raise exception 'Order already billed'; end if;
  sale_round:=o.round_id;
 end if;
 if jsonb_typeof(p_request->'items') is distinct from 'array' then raise exception 'Add products'; end if;
 if jsonb_array_length(p_request->'items') not between 1 and 100 then raise exception 'Add 1 to 100 products'; end if;
 if (select count(distinct x->>'variant_id') from jsonb_array_elements(p_request->'items') x)<>jsonb_array_length(p_request->'items') then raise exception 'Duplicate products'; end if;
 for line in select * from jsonb_array_elements(p_request->'items') loop
  select * into v from public.fc_product_variants where id=(line->>'variant_id')::uuid for share;
  if not found then raise exception 'Product not found'; end if;
  if coalesce(line->>'quantity','') !~ '^[0-9]{1,8}$' then raise exception 'Enter whole grams or units'; end if;
  quantity:=(line->>'quantity')::integer;
  if quantity not between 1 and 10000000 then raise exception 'Invalid quantity'; end if;
  select rp.price_paise into price from public.fc_round_products rp where rp.round_id=sale_round and rp.variant_id=v.id;
  price:=coalesce(price,v.price_paise);
  if price is null or price<=0 then raise exception 'Configure a sale price for every product'; end if;
  amount:=public.fc_line_total(price,quantity,v.pricing_quantity);
  total:=total+amount;
  lines:=lines||jsonb_build_array(jsonb_build_object('variant_id',v.id,'name',(select name from public.fc_products where id=v.product_id),'variant',v.name,'quantity',quantity,'unit',v.unit_code,'price_paise',price,'pricing_quantity',v.pricing_quantity,'total_paise',amount));
 end loop;
 insert into public.fc_sales(request_key,request_hash,order_id,customer,flat,method,items,total_paise,staff_id)
 values(key_id,fingerprint,order_id,coalesce(p_request->>'customer',''),coalesce(p_request->>'flat',''),p_request->>'method',lines,total,auth.uid()) returning * into s;
 if order_id is not null then
  perform public.fc_release_order(order_id);
  update public.fc_order_items it set fulfilled_quantity=coalesce((select (x->>'quantity')::integer from jsonb_array_elements(lines) x where it.variant_id=(x->>'variant_id')::uuid),0) where it.order_id=o.id;
  update public.fc_orders set status='delivered' where id=o.id;
 end if;
 return to_jsonb(s);
end;
$$;
create function public.fc_set_sale_payment(p_sale_id uuid,p_method text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.fc_require_staff();
 if p_method not in ('cash','upi') or p_method is null then raise exception 'Choose cash or UPI'; end if;
 update public.fc_sales set method=p_method where id=p_sale_id and method='pending';
 if not found then raise exception 'Sale not pending'; end if;
end;
$$;
revoke all on function public.fc_save_sale(jsonb),public.fc_set_sale_payment(uuid,text) from public,anon,authenticated;
grant execute on function public.fc_save_sale(jsonb),public.fc_set_sale_payment(uuid,text) to authenticated;
