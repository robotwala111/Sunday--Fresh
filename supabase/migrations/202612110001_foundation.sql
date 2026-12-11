-- FreshClub isolated development schema. Never apply to the legacy database.
create table public.fc_units (
 code text primary key check (code ~ '^[a-z_]{1,24}$'), label text not null,
 is_weight boolean not null default false
);
insert into public.fc_units values ('gram','Grams',true),('piece','Pieces',false),('bunch','Bunches',false),('pack','Packs',false),('egg','Eggs',false);
create table public.fc_staff_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check(role in ('owner','staff')), active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_business_settings (
 id boolean primary key default true check(id), service_area text not null default 'SJR Parkway Homes' check(service_area='SJR Parkway Homes'),
 currency text not null default 'INR' check(currency='INR'), timezone text not null default 'Asia/Kolkata' check(timezone='Asia/Kolkata'),
 cancellation_minutes_before integer not null default 720 check(cancellation_minutes_before>=0),
 delivery_fee_paise bigint not null default 0 check(delivery_fee_paise=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
insert into public.fc_business_settings(id) values(true);
create table public.fc_categories (
 id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name)) between 1 and 80),
 slug text unique not null check(slug ~ '^[a-z0-9-]{1,100}$'), sort_order integer not null default 0, active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index fc_categories_name on public.fc_categories(lower(name));
create table public.fc_products (
 id uuid primary key default gen_random_uuid(), category_id uuid references public.fc_categories(id),
 name text not null check(length(trim(name)) between 1 and 100), description text not null default '' check(length(description)<=2000),
 image_path text, legacy_id text unique, active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_product_variants (
 id uuid primary key default gen_random_uuid(), product_id uuid not null references public.fc_products(id),
 sku text not null unique, name text not null, unit_code text not null references public.fc_units(code),
 pricing_mode text not null check(pricing_mode in ('fixed_pack','actual_weight')),
 price_paise bigint check(price_paise between 0 and 100000000), pricing_quantity integer not null default 1 check(pricing_quantity>0),
 pack_weight_grams integer check(pack_weight_grams>0), min_quantity integer not null default 1 check(min_quantity>0),
 quantity_step integer not null default 1 check(quantity_step>0), active boolean not null default true,
 check ((pricing_mode='actual_weight' and unit_code='gram') or (pricing_mode='fixed_pack' and unit_code<>'gram' and pricing_quantity=1)),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_delivery_rounds (
 id uuid primary key default gen_random_uuid(), delivery_date date not null unique check(extract(dow from delivery_date)=6),
 opens_at timestamptz not null, cutoff_at timestamptz not null, cancellation_cutoff_at timestamptz not null,
 delivery_starts_at timestamptz not null, active boolean not null default false, announcement text not null default '' check(length(announcement)<=500),
 check(opens_at<cutoff_at and cutoff_at<=delivery_starts_at and cancellation_cutoff_at<=delivery_starts_at),
 check((delivery_starts_at at time zone 'Asia/Kolkata')::date=delivery_date),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index fc_one_active_round on public.fc_delivery_rounds(active) where active;
create table public.fc_round_products (
 id uuid primary key default gen_random_uuid(), round_id uuid not null references public.fc_delivery_rounds(id),
 variant_id uuid not null references public.fc_product_variants(id), price_paise bigint not null check(price_paise between 0 and 100000000),
 inventory_mode text not null check(inventory_mode in ('preorder','available_stock')),
 listed boolean not null default true, unique(round_id,variant_id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_customers (
 id uuid primary key default gen_random_uuid(), name text not null, phone text not null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_addresses (
 id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.fc_customers(id),
 service_area text not null check(service_area='SJR Parkway Homes'), address text not null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_orders (
 id uuid primary key default gen_random_uuid(), reference text not null unique,
 round_id uuid references public.fc_delivery_rounds(id), customer_id uuid references public.fc_customers(id),
 idempotency_key uuid not null unique, request_hash text not null, tracking_token_hash text,
 source text not null check(source in ('online','walk_in','legacy')),
 status text not null default 'received' check(status in ('received','confirmed','packed','delivered','cancelled')),
 customer_snapshot jsonb not null, delivery_snapshot jsonb not null, notes text not null default '',
 estimated_total_paise bigint not null default 0 check(estimated_total_paise>=0),
 historical_snapshot jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_order_items (
 id uuid primary key default gen_random_uuid(), order_id uuid not null references public.fc_orders(id),
 round_product_id uuid references public.fc_round_products(id), variant_id uuid references public.fc_product_variants(id),
 product_name text not null, variant_name text not null, unit_code text not null,
 pricing_mode text not null check(pricing_mode in ('fixed_pack','actual_weight')),
 unit_price_paise bigint not null check(unit_price_paise>=0), pricing_quantity integer not null check(pricing_quantity>0),
 requested_quantity integer not null check(requested_quantity>0), confirmed_quantity integer check(confirmed_quantity>=0),
 fulfilled_quantity integer check(fulfilled_quantity>=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(order_id,round_product_id)
);
create table public.fc_inventory_balances (
 variant_id uuid primary key references public.fc_product_variants(id), on_hand integer not null default 0 check(on_hand>=0),
 reserved integer not null default 0 check(reserved>=0), updated_at timestamptz not null default now()
);
create table public.fc_inventory_reservations (
 id uuid primary key default gen_random_uuid(), order_item_id uuid not null unique references public.fc_order_items(id),
 variant_id uuid not null references public.fc_product_variants(id), quantity integer not null check(quantity>0),
 status text not null default 'active' check(status in ('active','released','consumed')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_purchases (
 id uuid primary key default gen_random_uuid(), supplier text not null, reference text unique,
 total_paise bigint not null check(total_paise>=0), received_at timestamptz not null default now(),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_purchase_items (
 id uuid primary key default gen_random_uuid(), purchase_id uuid not null references public.fc_purchases(id),
 variant_id uuid not null references public.fc_product_variants(id), quantity integer not null check(quantity>0),
 cost_paise bigint not null check(cost_paise>=0)
);
create table public.fc_inventory_movements (
 id uuid primary key default gen_random_uuid(), variant_id uuid not null references public.fc_product_variants(id),
 kind text not null check(kind in ('purchase','sale','wastage','adjustment','reservation','release')),
 quantity_delta integer not null, reserved_delta integer not null default 0,
 order_id uuid references public.fc_orders(id), purchase_id uuid references public.fc_purchases(id),
 reason text not null, actor_id uuid references auth.users(id), created_at timestamptz not null default now()
);
create table public.fc_invoices (
 id uuid primary key default gen_random_uuid(), order_id uuid not null unique references public.fc_orders(id),
 reference text not null unique, total_paise bigint not null check(total_paise>=0), issued_at timestamptz not null default now()
);
create table public.fc_invoice_items (
 id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.fc_invoices(id),
 order_item_id uuid not null unique references public.fc_order_items(id), name text not null,
 quantity integer not null check(quantity>=0), unit_code text not null,
 unit_price_paise bigint not null check(unit_price_paise>=0), pricing_quantity integer not null check(pricing_quantity>0),
 total_paise bigint not null check(total_paise>=0)
);
create table public.fc_payments (
 id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.fc_invoices(id),
 idempotency_key uuid not null unique, method text not null check(method in ('upi','cash')),
 amount_paise bigint not null check(amount_paise>0), reference text,
 recorded_by uuid not null references auth.users(id), paid_at timestamptz not null default now(),
 check(method<>'upi' or length(trim(reference)) between 1 and 100)
);
create unique index fc_upi_reference on public.fc_payments(reference) where method='upi';
create table public.fc_business_expenses (
 id uuid primary key default gen_random_uuid(), category text not null, description text not null,
 amount_paise bigint not null check(amount_paise>0), spent_on date not null,
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.fc_audit_events (
 id bigint generated always as identity primary key, actor_id uuid references auth.users(id),
 action text not null, entity_id text, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.fc_rate_limits (
 key_hash text not null, action text not null, window_start timestamptz not null, count integer not null check(count>0),
 primary key(key_hash,action,window_start)
);
create index fc_products_category on public.fc_products(category_id);
create index fc_variants_product on public.fc_product_variants(product_id);
create index fc_round_products_variant on public.fc_round_products(variant_id);
create index fc_orders_round_status on public.fc_orders(round_id,status,created_at desc);
create index fc_orders_customer on public.fc_orders(customer_id);
create index fc_items_variant on public.fc_order_items(variant_id);
create index fc_active_reservations on public.fc_inventory_reservations(variant_id) where status='active';
create index fc_movements_variant_time on public.fc_inventory_movements(variant_id,created_at desc);
create index fc_purchase_items_purchase on public.fc_purchase_items(purchase_id);
create index fc_payments_invoice on public.fc_payments(invoice_id);
create index fc_audit_time on public.fc_audit_events(created_at desc);

create function public.fc_touch_updated() returns trigger language plpgsql set search_path='' as $$ begin new.updated_at=now(); return new; end $$;
create function public.fc_staff_role() returns text language sql stable security definer set search_path='' as $$
 select role from public.fc_staff_profiles where user_id=auth.uid() and active;
$$;
create function public.fc_require_staff(p_owner boolean default false) returns void language plpgsql security definer set search_path='' as $$
 begin if public.fc_staff_role() is null or (p_owner and public.fc_staff_role()<>'owner') then raise exception 'Staff authorization required' using errcode='42501'; end if; end;
$$;
-- All tables private by default; only RPCs expose public information.
do $$ declare t text; begin
 for t in select tablename from pg_tables where schemaname='public' and tablename like 'fc_%' loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon, authenticated',t);
  if t<>'fc_rate_limits' then
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy staff_read on public.%I for select to authenticated using (public.fc_staff_role() is not null)',t);
  end if;
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name='updated_at') then
   execute format('create trigger touch_updated before update on public.%I for each row execute function public.fc_touch_updated()',t);
  end if;
 end loop;
end $$;
-- Staff cannot grant themselves roles or modify financial/inventory records directly.
create function public.fc_audit_row() returns trigger language plpgsql security definer set search_path='' as $$
 begin insert into public.fc_audit_events(actor_id,action,entity_id,details)
 values(auth.uid(),tg_table_name||'.'||lower(tg_op),coalesce(to_jsonb(new)->>'id',to_jsonb(old)->>'id',to_jsonb(new)->>'user_id'),
 jsonb_build_object('before',case when tg_op<>'INSERT' then to_jsonb(old) end,'after',case when tg_op<>'DELETE' then to_jsonb(new) end));
 return coalesce(new,old); end;
$$;
do $$ declare t text; begin
 foreach t in array array['fc_staff_profiles','fc_business_settings','fc_categories','fc_products','fc_product_variants','fc_delivery_rounds','fc_round_products','fc_orders','fc_order_items','fc_inventory_balances','fc_inventory_reservations','fc_purchases','fc_purchase_items','fc_inventory_movements','fc_invoices','fc_invoice_items','fc_payments','fc_business_expenses'] loop
 execute format('create trigger audit_changes after insert or update or delete on public.%I for each row execute function public.fc_audit_row()',t);
 end loop;
end $$;
