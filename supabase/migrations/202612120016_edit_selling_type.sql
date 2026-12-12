-- Keep previous units available to historical and pending orders.
alter table public.fc_product_variants add column replaced_by uuid references public.fc_product_variants(id);
create or replace function public.fc_save_weekend_item(p_request jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare weekend date; v public.fc_product_variants; item_product uuid; item_variant uuid;
 price bigint; available boolean; unit text; category uuid; item_name text; target_unit text; new_variant uuid;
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
  -- Redirect retries from an old selling type to its replacement.
  while v.replaced_by is not null loop
   select * into v from public.fc_product_variants where id=v.replaced_by for update;
  end loop;
  item_variant:=v.id;
  unit:=coalesce(nullif(p_request->>'unit',''),case when v.pricing_mode='actual_weight' then 'kg' when v.unit_code='bunch' then 'bundle' else v.unit_code end);
  target_unit:=case when unit='kg' then 'gram' else unit end;
  if unit not in ('kg','piece','bundle','portion','pack','bunch','egg') then raise exception 'Choose a valid selling type'; end if;
  item_product:=v.product_id;
  if target_unit<>v.unit_code and not (unit='bundle' and v.unit_code='bunch') then
   -- Retain the original variant for historical and pending orders.
   new_variant:=gen_random_uuid();
   insert into public.fc_product_variants(id,product_id,sku,name,unit_code,pricing_mode,price_paise,pricing_quantity,min_quantity,quantity_step)
   values(new_variant,v.product_id,'item-'||new_variant::text,
     case when unit='kg' then 'Loose' when unit='piece' then 'Piece' when unit='bundle' then 'Bundle' when unit='portion' then 'Portion' when unit='egg' then 'Egg' else 'Pack' end,
     target_unit,case when unit='kg' then 'actual_weight' else 'fixed_pack' end,price,case when unit='kg' then 1000 else 1 end,1,1);
   update public.fc_product_variants set active=false,replaced_by=new_variant where id=v.id;
   item_variant:=new_variant;
  end if;
  update public.fc_products set name=item_name,category_id=category,active=case when available then true else active end where id=item_product;
  if available then update public.fc_product_variants set active=true where id=item_variant; end if;
 else
  unit:=p_request->>'unit';
  if unit is null or unit not in ('kg','piece','bundle','portion','pack','egg') then raise exception 'Choose kg, piece, bundle, fixed amount or pack'; end if;
  insert into public.fc_products(name,category_id) values(item_name,category) returning id into item_product;
  insert into public.fc_product_variants(id,product_id,sku,name,unit_code,pricing_mode,price_paise,pricing_quantity,min_quantity,quantity_step)
  values(item_variant,item_product,'item-'||item_variant::text,case when unit='kg' then 'Loose' when unit='piece' then 'Piece' when unit='bundle' then 'Bundle' when unit='portion' then 'Portion' when unit='egg' then 'Egg' else 'Pack' end,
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

