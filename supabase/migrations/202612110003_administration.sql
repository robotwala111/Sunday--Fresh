-- Small, owner-only configuration API. Field allowlists prevent mass assignment.
create function public.fc_configure(p_entity text,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
 declare tbl text; allowed text[]; cols text; assignments text; result jsonb; begin
 perform public.fc_require_staff(true);
 case p_entity
 when 'category' then tbl:='fc_categories'; allowed:=array['id','name','slug','sort_order','active'];
 when 'product' then tbl:='fc_products'; allowed:=array['id','category_id','name','description','image_path','active'];
 when 'variant' then tbl:='fc_product_variants'; allowed:=array['id','product_id','sku','name','unit_code','pricing_mode','price_paise','pricing_quantity','pack_weight_grams','min_quantity','quantity_step','active'];
 when 'round' then tbl:='fc_delivery_rounds'; allowed:=array['id','delivery_date','opens_at','cutoff_at','cancellation_cutoff_at','delivery_starts_at','active','announcement'];
 when 'round_product' then tbl:='fc_round_products'; allowed:=array['id','round_id','variant_id','price_paise','inventory_mode','listed'];
 when 'unit' then tbl:='fc_units'; allowed:=array['code','label','is_weight'];
 when 'settings' then
  if p_data ? 'cancellation_minutes_before' then update public.fc_business_settings set cancellation_minutes_before=(p_data->>'cancellation_minutes_before')::integer where id; end if;
  return (select to_jsonb(s) from public.fc_business_settings s where id);
 else raise exception 'Unknown configuration entity'; end case;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) k where not k=any(allowed)) then raise exception 'Invalid configuration fields'; end if;
 -- Units/pricing semantics cannot change after any order has snapshotted that variant.
 if p_entity='variant' and p_data ? 'id' and exists(select 1 from public.fc_order_items where variant_id=(p_data->>'id')::uuid) and exists(select 1 from public.fc_product_variants v where v.id=(p_data->>'id')::uuid and ((p_data ? 'unit_code' and v.unit_code is distinct from p_data->>'unit_code') or (p_data ? 'pricing_mode' and v.pricing_mode is distinct from p_data->>'pricing_mode') or (p_data ? 'pricing_quantity' and v.pricing_quantity is distinct from (p_data->>'pricing_quantity')::integer))) then raise exception 'Create a new variant to change ordered units'; end if;
 if p_entity='round' and not p_data ? 'cancellation_cutoff_at' and p_data ? 'delivery_starts_at' then
  p_data:=p_data||jsonb_build_object('cancellation_cutoff_at',(p_data->>'delivery_starts_at')::timestamptz-make_interval(mins=>(select cancellation_minutes_before from public.fc_business_settings where id)));
 end if;
 select string_agg(format('%I',k),','),string_agg(format('%I=excluded.%I',k,k),',') filter(where k not in ('id','code')) into cols,assignments from jsonb_object_keys(p_data) k;
 if cols is null or assignments is null then raise exception 'No configuration fields'; end if;
 execute format('insert into public.%I as target (%s) select %s from jsonb_populate_record(null::public.%I,$1) on conflict (%I) do update set %s returning to_jsonb(target.*)',tbl,cols,cols,tbl,case when p_entity='unit' then 'code' else 'id' end,assignments) into result using p_data;
 return result;
 end;
$$;
create function public.fc_manage_staff(p_user_id uuid,p_role text,p_active boolean default true) returns void language plpgsql security definer set search_path='' as $$
 begin
 perform public.fc_require_staff(true);
 -- Serialize role changes so two owners cannot deactivate one another concurrently.
 perform pg_advisory_xact_lock(73192844);
 if p_user_id=auth.uid() and (p_role<>'owner' or not p_active) then raise exception 'Cannot remove your own owner access'; end if;
 insert into public.fc_staff_profiles(user_id,role,active) values(p_user_id,p_role,p_active) on conflict(user_id) do update set role=excluded.role,active=excluded.active;
 end;
$$;
create function public.fc_record_expense(p_category text,p_description text,p_amount bigint,p_date date) returns uuid language plpgsql security definer set search_path='' as $$
 declare result uuid; begin perform public.fc_require_staff();
 if coalesce(length(trim(p_category)),0) not between 1 and 80 or coalesce(length(trim(p_description)),0) not between 1 and 500 then raise exception 'Invalid expense'; end if;
 insert into public.fc_business_expenses(category,description,amount_paise,spent_on,created_by) values(p_category,p_description,p_amount,p_date,auth.uid()) returning id into result;
 return result; end;
$$;
revoke all on function public.fc_configure(text,jsonb), public.fc_manage_staff(uuid,text,boolean),public.fc_record_expense(text,text,bigint,date) from public,anon,authenticated;
grant execute on function public.fc_configure(text,jsonb), public.fc_manage_staff(uuid,text,boolean),public.fc_record_expense(text,text,bigint,date) to authenticated;
