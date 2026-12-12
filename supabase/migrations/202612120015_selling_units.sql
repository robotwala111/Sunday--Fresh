insert into public.fc_units(code,label,is_weight) values ('bundle','Bundles',false),('portion','Portions',false) on conflict(code) do nothing;

create or replace function public.fc_save_weekend_item(p_request jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare weekend date; v public.fc_product_variants; item_product uuid; item_variant uuid;
 price bigint; available boolean; unit text; category uuid; item_name text;
begin
 perform public.fc_require_staff(true);
 weekend:=(p_request->>'weekend')::date;
 if weekend is null or extract(dow from weekend)<>6 or weekend+1<(now() at time zone 'Asia/Kolkata')::date then raise exception 'Choose a current or future weekend'; end if;
 if coalesce(p_request->>'price_paise','') !~ '^[0-9]{1,9}$' then raise exception 'Enter a valid sale price'; end if;
 price:=(p_request->>'price_paise')::bigint;
 available:=coalesce((p_request->>'available')::boolean,true);
 if price>100000000 or (available and price<=0) then raise exception 'Enter a sale price greater than zero'; end if;
 item_name:=trim(p_request->>'name');
 if item_name is null or length(item_name) not between 1 and 100 then raise exception 'Enter an item name'; end if;
 category:=nullif(p_request->>'category_id','')::uuid;
 item_variant:=(p_request->>'variant_id')::uuid;
 if item_variant is null then raise exception 'Item ID required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(item_variant::text,0));
 select * into v from public.fc_product_variants where id=item_variant for update;
 if found then
  item_product:=v.product_id;
  update public.fc_products set name=item_name,category_id=category,active=case when available then true else active end where id=item_product;
  if available then update public.fc_product_variants set active=true where id=v.id; end if;
 else
  unit:=p_request->>'unit';
  if unit is null or unit not in ('kg','piece','bundle','portion','pack') then raise exception 'Choose kg, piece, bundle, fixed amount or pack'; end if;
  insert into public.fc_products(name,category_id) values(item_name,category) returning id into item_product;
  insert into public.fc_product_variants(id,product_id,sku,name,unit_code,pricing_mode,price_paise,pricing_quantity,min_quantity,quantity_step)
  values(item_variant,item_product,'item-'||item_variant::text,case when unit='kg' then 'Loose' when unit='piece' then 'Piece' when unit='bundle' then 'Bundle' when unit='portion' then 'Portion' else 'Pack' end,
   case when unit='kg' then 'gram' else unit end,case when unit='kg' then 'actual_weight' else 'fixed_pack' end,
   price,case when unit='kg' then 1000 else 1 end,1,1);
 end if;
 -- Create both days even if the selected weekend falls beyond the rolling calendar.
 insert into public.fc_delivery_rounds(delivery_date,opens_at,cutoff_at,cancellation_cutoff_at,delivery_starts_at,active,announcement)
 select d,(d::timestamp at time zone 'Asia/Kolkata')-interval '28 days',d::timestamp at time zone 'Asia/Kolkata',
 d::timestamp at time zone 'Asia/Kolkata',(d::timestamp at time zone 'Asia/Kolkata')+interval '8 hours',true,
 'Saturday and Sunday doorstep delivery at SJR Parkway Homes. Order anytime for your preferred delivery day.'
 from (values(weekend),(weekend+1)) days(d) on conflict(delivery_date) do nothing;
 insert into public.fc_round_products(round_id,variant_id,price_paise,inventory_mode,listed)
 select r.id,item_variant,price,'preorder',available from public.fc_delivery_rounds r where r.delivery_date in (weekend,weekend+1)
 on conflict(round_id,variant_id) do update set price_paise=excluded.price_paise,listed=excluded.listed,inventory_mode='preorder';
end;
$$;
revoke all on function public.fc_save_weekend_item(jsonb) from public,anon,authenticated;
grant execute on function public.fc_save_weekend_item(jsonb) to authenticated;

create or replace function public.fc_save_sale(p_request jsonb) returns jsonb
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
  if v.unit_code='portion' and line ? 'amount_paise' then
   if coalesce(line->>'amount_paise','') !~ '^[0-9]{1,9}$' or (line->>'amount_paise')::bigint not between 1 and 100000000 then raise exception 'Enter a valid fixed sale amount'; end if;
   if quantity<>1 then raise exception 'Fixed amount sales use one portion'; end if;
   amount:=(line->>'amount_paise')::bigint;
   price:=amount;
  else
   if line ? 'amount_paise' then raise exception 'Custom amounts are only for fixed amount items'; end if;
   amount:=public.fc_line_total(price,quantity,v.pricing_quantity);
  end if;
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
