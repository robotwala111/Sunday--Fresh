-- Run in the Supabase SQL editor. Set your private owner code at the bottom.
create table if not exists public.sf_settings (
  id boolean primary key default true check(id),
  owner_hash bytea,
  week uuid not null default gen_random_uuid(),
  catalog jsonb not null default '{"products":[],"date":"","notes":""}'
);
insert into public.sf_settings(id) values(true) on conflict do nothing;
create table if not exists public.sf_orders (
  id uuid primary key,
  week uuid not null,
  customer text not null,
  flat text not null,
  notes text not null,
  items jsonb not null,
  created_at timestamptz not null default now(),
  cancelled boolean not null default false
);
alter table public.sf_settings enable row level security;
alter table public.sf_orders enable row level security;
revoke all on public.sf_settings, public.sf_orders from anon, authenticated;

create or replace function public.sf_catalog() returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object('week',s.week,'date',s.catalog->>'date','notes',s.catalog->>'notes',
    'products',coalesce((select jsonb_agg((p - 'stock') || jsonb_build_object('stock',case when p->>'stock' = '0' then 0 else null end))
      from jsonb_array_elements(s.catalog->'products') p),'[]'::jsonb))
  from public.sf_settings s where id;
$$;

create or replace function public.sf_place_order(p_id uuid, p_week uuid, p_customer text, p_flat text, p_notes text, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.sf_settings; item jsonb; product jsonb; result jsonb := '[]'; amount numeric; existing public.sf_orders;
begin
  select * into s from public.sf_settings where id for share;
  select * into existing from public.sf_orders where id=p_id;
  if found then
    if existing.week <> p_week or existing.customer <> p_customer or existing.flat <> p_flat then raise exception 'Order reference already used'; end if;
    return p_id;
  end if;
  if p_week is distinct from s.week then raise exception 'The weekly list has changed. Please refresh.'; end if;
  if p_customer is null or length(trim(p_customer)) not between 1 and 80 or p_flat is null or length(trim(p_flat)) not between 1 and 60
    or p_notes is null or length(p_notes)>500 then raise exception 'Please check delivery details'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Invalid basket'; end if;
  if jsonb_array_length(p_items)>100 or (jsonb_array_length(p_items)=0 and length(trim(p_notes))=0) then raise exception 'Basket is empty or too large'; end if;
  if (select count(*) from jsonb_array_elements(p_items)) <> (select count(distinct i->>'id') from jsonb_array_elements(p_items) i) then raise exception 'Duplicate basket item'; end if;
  for item in select * from jsonb_array_elements(p_items) loop
    product := null;
    select p into product from jsonb_array_elements(s.catalog->'products') p where p->>'id'=item->>'id';
    if product is null or product->>'stock'='0' then raise exception 'An item is unavailable. Please refresh.'; end if;
    amount := (item->>'amount')::numeric;
    if amount is null or amount <= 0 or amount > 10000 or amount::text in ('NaN','Infinity','-Infinity') or round(amount,3)<>amount
      or (coalesce(product->>'unit','')<>'' and trunc(amount)<>amount) then raise exception 'Invalid quantity'; end if;
    result := result || jsonb_build_array(jsonb_build_object('productId',product->>'id','name',product->>'name','unit',coalesce(product->>'unit',''),'amount',amount));
  end loop;
  insert into public.sf_orders(id,week,customer,flat,notes,items) values(p_id,s.week,p_customer,p_flat,p_notes,result)
    on conflict(id) do nothing;
  return p_id;
end; $$;

create or replace function public.sf_admin(p_code text, p_action text default 'load', p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.sf_settings; p jsonb;
begin
  select * into s from public.sf_settings where id for update;
  if s.owner_hash is null or p_code is null or sha256(convert_to(p_code,'UTF8')) <> s.owner_hash then raise exception 'Incorrect owner code'; end if;
  if p_action='save' then
    if jsonb_typeof(p_data->'products') is distinct from 'array' then raise exception 'Invalid catalog'; end if;
    if jsonb_array_length(p_data->'products')>100 or length(coalesce(p_data->>'notes',''))>500 or length(coalesce(p_data->>'date',''))>10 then raise exception 'Catalog too large'; end if;
    if (select count(*) from jsonb_array_elements(p_data->'products')) <> (select count(distinct x->>'id') from jsonb_array_elements(p_data->'products') x) then raise exception 'Duplicate product'; end if;
    for p in select * from jsonb_array_elements(p_data->'products') loop
      if coalesce(p->>'id','') !~ '^[a-zA-Z0-9-]{1,100}$' or length(trim(coalesce(p->>'name',''))) not between 1 and 80
        or coalesce(p->>'unit','') not in ('','piece','bunch','egg') then raise exception 'Invalid product'; end if;
      if p->>'stock' is not null and ((p->>'stock')::numeric<0 or (p->>'stock')::numeric>100000 or (p->>'stock')::numeric::text in ('NaN','Infinity','-Infinity')) then raise exception 'Invalid stock'; end if;
      if exists(select 1 from public.sf_orders o, jsonb_array_elements(o.items) i where o.week=s.week and not o.cancelled and i->>'productId'=p->>'id' and i->>'unit'<>coalesce(p->>'unit','')) then raise exception 'Cannot change units while orders exist'; end if;
    end loop;
    if exists(select 1 from public.sf_orders o, jsonb_array_elements(o.items) i where o.week=s.week and not o.cancelled
      and not exists(select 1 from jsonb_array_elements(p_data->'products') x where x->>'id'=i->>'productId')) then
      raise exception 'Cannot remove vegetables with active orders';
    end if;
    update public.sf_settings set catalog=p_data where id;
  elsif p_action='new_week' then
    update public.sf_settings set week=gen_random_uuid() where id;
  elsif p_action='cancel' then
    update public.sf_orders set cancelled=true where id=(p_data->>'id')::uuid and week=s.week;
  elsif p_action<>'load' then raise exception 'Invalid action';
  end if;
  select * into s from public.sf_settings where id;
  return jsonb_build_object('week',s.week,'catalog',s.catalog,'orders',coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at desc) from public.sf_orders o where o.week=s.week and not o.cancelled),'[]'::jsonb));
end; $$;
revoke all on function public.sf_catalog(), public.sf_place_order(uuid,uuid,text,text,text,jsonb), public.sf_admin(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.sf_catalog(), public.sf_place_order(uuid,uuid,text,text,text,jsonb), public.sf_admin(text,text,jsonb) to anon;

-- Replace ONLY the quoted value below with a random private code of 32+ characters.
-- Do not commit the changed code or put it in config.js. Run this statement privately.
-- update public.sf_settings set owner_hash=sha256(convert_to('YOUR-PRIVATE-OWNER-CODE','UTF8')) where id;
