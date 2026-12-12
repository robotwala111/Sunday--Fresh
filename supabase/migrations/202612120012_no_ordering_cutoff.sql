-- Active current and future delivery days accept orders at any time.
-- Keep legacy timing columns for compatibility; they no longer gate checkout.
create or replace function public.fc_catalogue_snapshot() returns jsonb language sql stable security definer set search_path='' as $$
 with rounds as (select * from public.fc_delivery_rounds where active and delivery_date >= (now() at time zone 'Asia/Kolkata')::date order by delivery_date)
 select jsonb_build_object(
 'rounds',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'delivery_date',r.delivery_date,'cutoff_at',r.cutoff_at,'cancellation_cutoff_at',r.cancellation_cutoff_at,'announcement',r.announcement,'accepting_orders',true) order by r.delivery_date) from rounds r),'[]'::jsonb),
 'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'slug',c.slug) order by c.sort_order,c.name) from public.fc_categories c where c.active),'[]'::jsonb),
 'products',coalesce((select jsonb_agg(jsonb_build_object('id',rp.id,'product_id',p.id,'round_id',r.id,'delivery_date',r.delivery_date,'category_id',p.category_id,'name',p.name,'description',p.description,'image_path',p.image_path,'variant',v.name,'unit',v.unit_code,'pricing_mode',v.pricing_mode,'price_paise',null,'pricing_quantity',v.pricing_quantity,'pack_weight_grams',v.pack_weight_grams,'min_quantity',v.min_quantity,'quantity_step',v.quantity_step,'inventory_mode',rp.inventory_mode,'available',rp.inventory_mode='preorder' or coalesce(b.on_hand-b.reserved,0)>=v.min_quantity) order by r.delivery_date,p.name,v.name)
 from rounds r join public.fc_round_products rp on rp.round_id=r.id join public.fc_product_variants v on v.id=rp.variant_id join public.fc_products p on p.id=v.product_id left join public.fc_inventory_balances b on b.variant_id=v.id
 where rp.listed and v.active and p.active and (p.category_id is null or exists(select 1 from public.fc_categories c where c.id=p.category_id and c.active))),'[]'::jsonb));
$$;


create or replace function public.fc_place_order(
  p_request jsonb,
  p_token text,
  p_source text default 'online'
) returns jsonb
language plpgsql security definer set search_path='' as $$
 declare o public.fc_orders; r public.fc_delivery_rounds; rp record; i jsonb; q integer; item_id uuid;
 key_id uuid; fingerprint text; order_id uuid; cust_id uuid; total bigint:=0; n integer;
 begin
 if p_source not in ('online','walk_in') then raise exception 'Invalid source'; end if;
 if p_source='walk_in' then perform public.fc_require_staff(); end if;
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'Invalid tracking token'; end if;
 if p_request is null or jsonb_typeof(p_request)<>'object' then raise exception 'Invalid order'; end if;
 key_id:=(p_request->>'idempotency_key')::uuid;
 if key_id is null then raise exception 'Idempotency key required'; end if;
 fingerprint:=encode(sha256(convert_to((p_request||jsonb_build_object('source',p_source))::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(key_id::text,0));
 select * into o from public.fc_orders where idempotency_key=key_id;
 if found then
  if o.request_hash<>fingerprint or o.tracking_token_hash<>encode(sha256(convert_to(p_token,'UTF8')),'hex') then raise exception 'Idempotency conflict'; end if;
  return public.fc_order_receipt(o.id);
 end if;
 if coalesce(p_request->>'service_area','')<>'SJR Parkway Homes' then raise exception 'Outside service area'; end if;
 if coalesce(length(trim(p_request->>'customer')),0) not between 1 and 80 or coalesce(p_request->>'phone','') !~ '^[+]?[0-9]{10,15}$' then raise exception 'Invalid customer details'; end if;
 if coalesce(p_request->>'fulfilment','') not in ('delivery','pickup') or coalesce(length(p_request->>'address'),0)>250 or (p_request->>'fulfilment'='delivery' and coalesce(length(trim(p_request->>'address')),0)=0) or coalesce(length(p_request->>'notes'),0)>500 then raise exception 'Invalid delivery details'; end if;
 select * into r from public.fc_delivery_rounds where id=(p_request->>'round_id')::uuid for share;
 if not found or not r.active or extract(dow from r.delivery_date) not in (0,6) then raise exception 'Invalid weekend delivery round'; end if;
 if p_source='online' and r.delivery_date < (now() at time zone 'Asia/Kolkata')::date then raise exception 'Invalid weekend delivery round'; end if;
 if p_source='walk_in' and (now() at time zone 'Asia/Kolkata')::date<>r.delivery_date then raise exception 'Walk-in billing is delivery-day only'; end if;
 if jsonb_typeof(p_request->'items') is distinct from 'array' then raise exception 'Invalid basket'; end if;
 n:=jsonb_array_length(p_request->'items');
 if n not between 1 and 100 or (select count(distinct x->>'round_product_id') from jsonb_array_elements(p_request->'items') x)<>n then raise exception 'Empty or duplicate basket items'; end if;
 insert into public.fc_customers(name,phone) values(trim(p_request->>'customer'),p_request->>'phone') returning id into cust_id;
 if p_request->>'fulfilment'='delivery' then insert into public.fc_addresses(customer_id,service_area,address) values(cust_id,'SJR Parkway Homes',trim(p_request->>'address')); end if;
 order_id:=gen_random_uuid();
 insert into public.fc_orders(id,reference,round_id,customer_id,idempotency_key,request_hash,tracking_token_hash,source,customer_snapshot,delivery_snapshot,notes)
 values(order_id,'FC-'||upper(replace(order_id::text,'-','')),r.id,cust_id,key_id,fingerprint,encode(sha256(convert_to(p_token,'UTF8')),'hex'),p_source,
 jsonb_build_object('name',trim(p_request->>'customer'),'phone',p_request->>'phone'),jsonb_build_object('service_area','SJR Parkway Homes','address',trim(p_request->>'address'),'fulfilment',p_request->>'fulfilment','delivery_date',r.delivery_date,'delivery_fee_paise',0),coalesce(p_request->>'notes',''));
 for i in select x.value from jsonb_array_elements(p_request->'items') x left join public.fc_round_products lock_order on lock_order.id=(x.value->>'round_product_id')::uuid order by lock_order.variant_id loop
  select x.*,v.unit_code,v.pricing_mode,v.pricing_quantity,v.min_quantity,v.quantity_step,v.name variant_name,p.name product_name
  into rp from public.fc_round_products x join public.fc_product_variants v on v.id=x.variant_id join public.fc_products p on p.id=v.product_id
  where x.id=(i->>'round_product_id')::uuid and x.round_id=r.id and x.listed and v.active and p.active
  and (p.category_id is null or exists(select 1 from public.fc_categories c where c.id=p.category_id and c.active)) for share of x,v,p;
  if not found then raise exception 'Product is unavailable'; end if;
  if coalesce(i->>'quantity','') !~ '^[0-9]{1,8}$' then raise exception 'Quantity must be an integer'; end if;
  q:=(i->>'quantity')::integer;
  if q<rp.min_quantity or q>10000000 or (q-rp.min_quantity)%rp.quantity_step<>0 then raise exception 'Invalid quantity'; end if;
  insert into public.fc_inventory_balances(variant_id) values(rp.variant_id) on conflict do nothing;
  perform 1 from public.fc_inventory_balances where variant_id=rp.variant_id for update;
  if rp.inventory_mode='available_stock' and (select on_hand-reserved from public.fc_inventory_balances where variant_id=rp.variant_id)<q then raise exception 'Insufficient stock'; end if;
  insert into public.fc_order_items(order_id,round_product_id,variant_id,product_name,variant_name,unit_code,pricing_mode,unit_price_paise,pricing_quantity,requested_quantity)
  values(order_id,rp.id,rp.variant_id,rp.product_name,rp.variant_name,rp.unit_code,rp.pricing_mode,rp.price_paise,rp.pricing_quantity,q) returning id into item_id;
  insert into public.fc_inventory_reservations(order_item_id,variant_id,quantity) values(item_id,rp.variant_id,q);
  update public.fc_inventory_balances set reserved=reserved+q where variant_id=rp.variant_id;
  insert into public.fc_inventory_movements(variant_id,kind,quantity_delta,reserved_delta,order_id,reason,actor_id) values(rp.variant_id,'reservation',0,q,order_id,'Order reservation',auth.uid());
  total:=total+public.fc_line_total(rp.price_paise,q,rp.pricing_quantity);
 end loop;
 update public.fc_orders set estimated_total_paise=total where id=order_id;
 return public.fc_order_receipt(order_id);
 end;
$$;

-- Maintain a rolling four-week delivery calendar when the catalogue is loaded.
-- Existing dates and staff availability choices are never overwritten.
create or replace function public.fc_ensure_weekend_rounds() returns void
language plpgsql security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  insert into public.fc_delivery_rounds(
    delivery_date, opens_at, cutoff_at, cancellation_cutoff_at,
    delivery_starts_at, active, announcement
  )
  select d, (d::timestamp at time zone 'Asia/Kolkata') - interval '28 days',
    ((d - 1)::text || ' 19:00:00')::timestamp at time zone 'Asia/Kolkata',
    ((d - 1)::text || ' 19:00:00')::timestamp at time zone 'Asia/Kolkata',
    (d::text || ' 08:00:00')::timestamp at time zone 'Asia/Kolkata',
    true, 'Saturday and Sunday doorstep delivery at SJR Parkway Homes. Order anytime for your preferred delivery day.'
  from (select today + offset_day as d from generate_series(0,27) offset_day) dates
  where extract(dow from d) in (0,6)
  on conflict(delivery_date) do nothing;

  insert into public.fc_round_products(round_id, variant_id, price_paise, inventory_mode, listed)
  select r.id, v.id, coalesce(previous.price_paise, v.price_paise, 0),
    coalesce(previous.inventory_mode, 'preorder'), coalesce(previous.listed, true)
  from public.fc_delivery_rounds r
  cross join public.fc_product_variants v
  join public.fc_products p on p.id=v.product_id
  left join lateral (
    select rp.price_paise, rp.inventory_mode, rp.listed
    from public.fc_round_products rp
    join public.fc_delivery_rounds prior on prior.id=rp.round_id
    where rp.variant_id=v.id and prior.delivery_date < r.delivery_date
    order by prior.delivery_date desc limit 1
  ) previous on true
  where r.delivery_date between today and today+27 and r.active and v.active and p.active
  on conflict(round_id,variant_id) do nothing;
end;
$$;
revoke all on function public.fc_ensure_weekend_rounds() from public,anon,authenticated;


update public.fc_delivery_rounds set announcement=replace(announcement,'Order by 7 PM the previous day.','Order anytime for your preferred delivery day.') where announcement like '%Order by 7 PM the previous day.%';
