create function public.fc_line_total(p_price bigint,p_quantity integer,p_basis integer) returns bigint
language sql immutable strict set search_path='' as $$ select round(p_price::numeric*p_quantity/p_basis)::bigint $$;

create function public.fc_catalogue() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('round',case when r.id is null then null else jsonb_build_object('id',r.id,'delivery_date',r.delivery_date,'cutoff_at',r.cutoff_at,'cancellation_cutoff_at',r.cancellation_cutoff_at,'announcement',r.announcement,'accepting_orders',now()>=r.opens_at and now()<r.cutoff_at) end,
 'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'slug',c.slug) order by c.sort_order,c.name) from public.fc_categories c where c.active),'[]'::jsonb),
 'products',coalesce((select jsonb_agg(jsonb_build_object('id',rp.id,'product_id',p.id,'category_id',p.category_id,'name',p.name,'description',p.description,'image_path',p.image_path,'variant',v.name,'unit',v.unit_code,'pricing_mode',v.pricing_mode,'price_paise',rp.price_paise,'pricing_quantity',v.pricing_quantity,'pack_weight_grams',v.pack_weight_grams,'min_quantity',v.min_quantity,'quantity_step',v.quantity_step,'inventory_mode',rp.inventory_mode,'available',rp.inventory_mode='preorder' or coalesce(b.on_hand-b.reserved,0)>=v.min_quantity) order by p.name,v.name)
 from public.fc_round_products rp join public.fc_product_variants v on v.id=rp.variant_id join public.fc_products p on p.id=v.product_id left join public.fc_inventory_balances b on b.variant_id=v.id
 where rp.round_id=r.id and rp.listed and v.active and p.active and (p.category_id is null or exists(select 1 from public.fc_categories c where c.id=p.category_id and c.active))),'[]'::jsonb))
 from (select 1) x left join public.fc_delivery_rounds r on r.active;
$$;

create function public.fc_rate_limit(p_key_hash text,p_action text) returns void language plpgsql security definer set search_path='' as $$
 declare n integer; maximum integer; begin
 if p_key_hash !~ '^[0-9a-f]{64}$' or p_action not in ('checkout','track','cancel') then raise exception 'Invalid rate-limit key'; end if;
 maximum:=case when p_action='checkout' then 10 else 30 end;
 insert into public.fc_rate_limits values(p_key_hash,p_action,date_trunc('minute',now()),1)
 on conflict(key_hash,action,window_start) do update set count=public.fc_rate_limits.count+1 returning count into n;
 if n>maximum then raise exception 'Rate limit exceeded' using errcode='P0429'; end if;
 delete from public.fc_rate_limits where window_start<now()-interval '1 day';
 end;
$$;

create function public.fc_order_receipt(p_order_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',o.id,'reference',o.reference,'status',o.status,'created_at',o.created_at,'estimated_total_paise',o.estimated_total_paise,
 'delivery',o.delivery_snapshot,'items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',i.product_name,'variant',i.variant_name,'unit',i.unit_code,'pricing_mode',i.pricing_mode,'unit_price_paise',i.unit_price_paise,'pricing_quantity',i.pricing_quantity,'requested_quantity',i.requested_quantity,'confirmed_quantity',i.confirmed_quantity,'fulfilled_quantity',i.fulfilled_quantity) order by i.id) from public.fc_order_items i where i.order_id=o.id),'[]'::jsonb),
 'invoice',(select jsonb_build_object('id',inv.id,'reference',inv.reference,'total_paise',inv.total_paise,'paid_paise',coalesce((select sum(pay.amount_paise) from public.fc_payments pay where pay.invoice_id=inv.id),0)) from public.fc_invoices inv where inv.order_id=o.id)) from public.fc_orders o where o.id=p_order_id;
$$;

create function public.fc_place_order(p_request jsonb,p_token text,p_source text default 'online') returns jsonb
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
 -- Serialize identical submissions before looking for an existing result.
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
 if not found or not r.active or extract(dow from r.delivery_date)<>6 then raise exception 'Invalid Saturday delivery round'; end if;
 if p_source='online' and (now()<r.opens_at or now()>=r.cutoff_at) then raise exception 'Ordering cutoff reached or ordering not open'; end if;
 if p_source='walk_in' and (now() at time zone 'Asia/Kolkata')::date<>r.delivery_date then raise exception 'Walk-in billing is Saturday only'; end if;
 if jsonb_typeof(p_request->'items') is distinct from 'array' then raise exception 'Invalid basket'; end if;
 n:=jsonb_array_length(p_request->'items');
 if n not between 1 and 100 or (select count(distinct x->>'round_product_id') from jsonb_array_elements(p_request->'items') x)<>n then raise exception 'Empty or duplicate basket items'; end if;
 insert into public.fc_customers(name,phone) values(trim(p_request->>'customer'),p_request->>'phone') returning id into cust_id;
 if p_request->>'fulfilment'='delivery' then insert into public.fc_addresses(customer_id,service_area,address) values(cust_id,'SJR Parkway Homes',trim(p_request->>'address')); end if;
 order_id:=gen_random_uuid();
 insert into public.fc_orders(id,reference,round_id,customer_id,idempotency_key,request_hash,tracking_token_hash,source,customer_snapshot,delivery_snapshot,notes)
 values(order_id,'FC-'||upper(replace(order_id::text,'-','')),r.id,cust_id,key_id,fingerprint,encode(sha256(convert_to(p_token,'UTF8')),'hex'),p_source,
 jsonb_build_object('name',trim(p_request->>'customer'),'phone',p_request->>'phone'),jsonb_build_object('service_area','SJR Parkway Homes','address',trim(p_request->>'address'),'fulfilment',p_request->>'fulfilment','delivery_date',r.delivery_date,'delivery_fee_paise',0),coalesce(p_request->>'notes',''));
 -- Global variant lock order prevents cross-basket deadlocks. All channels share these rows.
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
create function public.fc_walk_in(p_request jsonb,p_token text) returns jsonb language plpgsql security definer set search_path='' as $$
 begin perform public.fc_require_staff(); return public.fc_place_order(p_request,p_token,'walk_in'); end;
$$;

create function public.fc_release_order(p_order_id uuid) returns void language plpgsql security definer set search_path='' as $$
 declare res record; begin
 for res in select r.* from public.fc_inventory_reservations r join public.fc_order_items i on i.id=r.order_item_id where i.order_id=p_order_id and r.status='active' order by r.variant_id for update of r loop
  update public.fc_inventory_balances set reserved=reserved-res.quantity where variant_id=res.variant_id;
  update public.fc_inventory_reservations set status='released' where id=res.id;
  insert into public.fc_inventory_movements(variant_id,kind,quantity_delta,reserved_delta,order_id,reason,actor_id) values(res.variant_id,'release',0,-res.quantity,p_order_id,'Order cancelled',auth.uid());
 end loop;
 end;
$$;
create function public.fc_guest_order(p_order_id uuid,p_token text,p_cancel boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
 declare o public.fc_orders; cutoff timestamptz; begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'Order not found'; end if;
 select * into o from public.fc_orders where id=p_order_id and tracking_token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
 if not found then raise exception 'Order not found'; end if;
 if p_cancel and o.status<>'cancelled' then
  select cancellation_cutoff_at into cutoff from public.fc_delivery_rounds where id=o.round_id;
  if cutoff is null or now()>=cutoff or o.status not in ('received','confirmed') then raise exception 'Cancellation cutoff reached or order already packed'; end if;
  perform public.fc_release_order(o.id);
  update public.fc_orders set status='cancelled' where id=o.id;
 end if;
 return public.fc_order_receipt(o.id);
 end;
$$;

create function public.fc_set_order_status(p_order_id uuid,p_status text) returns jsonb language plpgsql security definer set search_path='' as $$
 declare o public.fc_orders; begin
 perform public.fc_require_staff();
 select * into o from public.fc_orders where id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 if o.source='legacy' then raise exception 'Legacy orders are read-only'; end if;
 if o.status=p_status then return public.fc_order_receipt(o.id); end if;
 if not ((o.status='received' and p_status='confirmed') or (o.status='packed' and p_status='delivered') or (o.status in ('received','confirmed') and p_status='cancelled')) then raise exception 'Invalid order status transition'; end if;
 if p_status='cancelled' then perform public.fc_release_order(o.id); end if;
 if p_status='confirmed' then update public.fc_order_items set confirmed_quantity=requested_quantity where order_id=o.id; end if;
 update public.fc_orders set status=p_status where id=o.id;
 return public.fc_order_receipt(o.id);
 end;
$$;

create function public.fc_finalise_invoice(p_order_id uuid,p_quantities jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
 declare o public.fc_orders; it record; q integer; inv_id uuid; total bigint:=0; line bigint; existing public.fc_invoices;
 begin
 perform public.fc_require_staff();
 select * into o from public.fc_orders where id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 select * into existing from public.fc_invoices where order_id=o.id;
 if found then
  if exists(select 1 from public.fc_order_items i where i.order_id=o.id and (p_quantities->>i.id::text)::integer is distinct from i.fulfilled_quantity) then raise exception 'Invoice already finalised with different quantities'; end if;
  return public.fc_order_receipt(o.id);
 end if;
 if o.source='legacy' or o.status not in ('received','confirmed') then raise exception 'Order cannot be packed'; end if;
 if jsonb_typeof(p_quantities) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_quantities))<>(select count(*) from public.fc_order_items where order_id=o.id) then raise exception 'Provide all packed quantities'; end if;
 inv_id:=gen_random_uuid();
 insert into public.fc_invoices(id,order_id,reference,total_paise) values(inv_id,o.id,'INV-'||o.reference,0);
 for it in select i.*,r.id reservation_id,r.quantity reserved_quantity from public.fc_order_items i join public.fc_inventory_reservations r on r.order_item_id=i.id and r.status='active' where i.order_id=o.id order by i.variant_id for update of i,r loop
  if coalesce(p_quantities->>it.id::text,'') !~ '^[0-9]{1,8}$' then raise exception 'Packed quantity must be an integer'; end if;
  q:=(p_quantities->>it.id::text)::integer;
  if q>10000000 then raise exception 'Packed quantity too large'; end if;
  if it.pricing_mode='fixed_pack' and q>coalesce(it.confirmed_quantity,it.requested_quantity) then raise exception 'Fixed pack quantity exceeds confirmed quantity'; end if;
  perform 1 from public.fc_inventory_balances where variant_id=it.variant_id for update;
  -- A packed order cannot consume units reserved for another order.
  if (select on_hand-greatest(reserved-it.reserved_quantity,0) from public.fc_inventory_balances where variant_id=it.variant_id)<q then raise exception 'Insufficient stock to pack; receive purchases first'; end if;
  update public.fc_inventory_balances set on_hand=on_hand-q,reserved=reserved-it.reserved_quantity where variant_id=it.variant_id;
  update public.fc_inventory_reservations set status='consumed' where id=it.reservation_id;
  update public.fc_order_items set confirmed_quantity=coalesce(confirmed_quantity,requested_quantity),fulfilled_quantity=q where id=it.id;
  line:=public.fc_line_total(it.unit_price_paise,q,it.pricing_quantity); total:=total+line;
  insert into public.fc_invoice_items(invoice_id,order_item_id,name,quantity,unit_code,unit_price_paise,pricing_quantity,total_paise) values(inv_id,it.id,it.product_name,q,it.unit_code,it.unit_price_paise,it.pricing_quantity,line);
  insert into public.fc_inventory_movements(variant_id,kind,quantity_delta,reserved_delta,order_id,reason,actor_id) values(it.variant_id,'sale',-q,-it.reserved_quantity,o.id,'Packed and billed',auth.uid());
 end loop;
 update public.fc_invoices set total_paise=total where id=inv_id;
 update public.fc_orders set status='packed' where id=o.id;
 return public.fc_order_receipt(o.id);
 end;
$$;

create function public.fc_record_payment(p_invoice_id uuid,p_key uuid,p_method text,p_amount bigint,p_reference text default null) returns uuid language plpgsql security definer set search_path='' as $$
 declare inv public.fc_invoices; payment public.fc_payments; result uuid; begin
 perform public.fc_require_staff();
 if p_key is null then raise exception 'Payment idempotency key required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_key::text,1));
 select * into payment from public.fc_payments where idempotency_key=p_key;
 if found then
 if payment.invoice_id<>p_invoice_id or payment.method<>p_method or payment.amount_paise<>p_amount or payment.reference is distinct from p_reference then raise exception 'Payment idempotency conflict'; end if; return payment.id; end if;
 select * into inv from public.fc_invoices where id=p_invoice_id for update;
 if not found then raise exception 'Invoice not found'; end if;
 if p_amount is null or p_amount<=0 or p_amount>(inv.total_paise-coalesce((select sum(amount_paise) from public.fc_payments where invoice_id=inv.id),0)) then raise exception 'Invalid payment or overpayment'; end if;
 if p_method is null or p_method not in ('upi','cash') or (p_method='upi' and coalesce(length(trim(p_reference)),0) not between 1 and 100) then raise exception 'Invalid payment method or UPI reference'; end if;
 insert into public.fc_payments(invoice_id,idempotency_key,method,amount_paise,reference,recorded_by) values(inv.id,p_key,p_method,p_amount,p_reference,auth.uid()) returning id into result;
 return result;
 end;
$$;

create function public.fc_adjust_stock(p_variant_id uuid,p_delta integer,p_kind text,p_reason text) returns void language plpgsql security definer set search_path='' as $$
 begin
 perform public.fc_require_staff();
 if p_delta is null or p_delta=0 or p_kind is null or p_kind not in ('adjustment','wastage') or (p_kind='wastage' and p_delta>0) or coalesce(length(trim(p_reason)),0) not between 1 and 500 then raise exception 'Invalid stock adjustment'; end if;
 insert into public.fc_inventory_balances(variant_id) values(p_variant_id) on conflict do nothing;
 perform 1 from public.fc_inventory_balances where variant_id=p_variant_id for update;
 if (select on_hand+p_delta from public.fc_inventory_balances where variant_id=p_variant_id)<0 then raise exception 'Stock cannot be negative'; end if;
 update public.fc_inventory_balances set on_hand=on_hand+p_delta where variant_id=p_variant_id;
 insert into public.fc_inventory_movements(variant_id,kind,quantity_delta,reason,actor_id) values(p_variant_id,p_kind,p_delta,p_reason,auth.uid());
 end;
$$;
create function public.fc_receive_purchase(p_reference text,p_supplier text,p_items jsonb) returns uuid language plpgsql security definer set search_path='' as $$
 declare purchase_id uuid; x jsonb; total bigint:=0; begin
 perform public.fc_require_staff();
 if coalesce(length(trim(p_reference)),0) not between 1 and 100 or coalesce(length(trim(p_supplier)),0) not between 1 and 150 or jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Invalid purchase'; end if;
 if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'Invalid purchase items'; end if;
 -- Unique supplier reference prevents accidental double receipt; a duplicate is an explicit conflict.
 insert into public.fc_purchases(reference,supplier,total_paise) values(p_reference,p_supplier,0) returning id into purchase_id;
 for x in select value from jsonb_array_elements(p_items) order by value->>'variant_id' loop
  if coalesce(x->>'quantity','') !~ '^[0-9]{1,8}$' or (x->>'quantity')::integer<=0 or coalesce(x->>'cost_paise','') !~ '^[0-9]{1,12}$' then raise exception 'Invalid purchase quantity or cost'; end if;
  insert into public.fc_purchase_items(purchase_id,variant_id,quantity,cost_paise) values(purchase_id,(x->>'variant_id')::uuid,(x->>'quantity')::integer,(x->>'cost_paise')::bigint);
  insert into public.fc_inventory_balances(variant_id) values((x->>'variant_id')::uuid) on conflict do nothing;
  update public.fc_inventory_balances set on_hand=on_hand+(x->>'quantity')::integer where variant_id=(x->>'variant_id')::uuid;
  insert into public.fc_inventory_movements(variant_id,kind,quantity_delta,purchase_id,reason,actor_id) values((x->>'variant_id')::uuid,'purchase',(x->>'quantity')::integer,purchase_id,p_supplier,auth.uid());
  total:=total+(x->>'cost_paise')::bigint;
 end loop;
 update public.fc_purchases set total_paise=total where id=purchase_id;
 return purchase_id;
 end;
$$;
create function public.fc_shortages() returns jsonb language plpgsql stable security definer set search_path='' as $$
 begin perform public.fc_require_staff(); return coalesce((select jsonb_agg(jsonb_build_object('variant_id',b.variant_id,'name',p.name,'unit',v.unit_code,'on_hand',b.on_hand,'reserved',b.reserved,'shortage',greatest(b.reserved-b.on_hand,0))) from public.fc_inventory_balances b join public.fc_product_variants v on v.id=b.variant_id join public.fc_products p on p.id=v.product_id where b.reserved>b.on_hand),'[]'::jsonb); end;
$$;
-- No function inherits PostgreSQL's default PUBLIC execute privilege.
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'fc_%' loop
 execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end $$;
grant execute on function public.fc_staff_role() to authenticated;
grant execute on function public.fc_catalogue() to anon,authenticated;
grant execute on function public.fc_rate_limit(text,text), public.fc_place_order(jsonb,text,text), public.fc_guest_order(uuid,text,boolean) to service_role;
grant execute on function public.fc_walk_in(jsonb,text), public.fc_set_order_status(uuid,text), public.fc_finalise_invoice(uuid,jsonb), public.fc_record_payment(uuid,uuid,text,bigint,text), public.fc_adjust_stock(uuid,integer,text,text), public.fc_receive_purchase(text,text,jsonb), public.fc_shortages() to authenticated;
