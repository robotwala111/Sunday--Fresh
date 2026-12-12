-- Maintain a rolling four-week delivery calendar when the catalogue is loaded.
-- Existing dates and staff availability choices are never overwritten.
create function public.fc_ensure_weekend_rounds() returns void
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
    true, 'Saturday and Sunday doorstep delivery at SJR Parkway Homes. Order by 7 PM the previous day.'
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

alter function public.fc_catalogue() rename to fc_catalogue_snapshot;
revoke all on function public.fc_catalogue_snapshot() from public,anon,authenticated;
create function public.fc_catalogue() returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin
  perform public.fc_ensure_weekend_rounds();
  return public.fc_catalogue_snapshot();
end;
$$;
revoke all on function public.fc_catalogue() from public;
grant execute on function public.fc_catalogue() to anon,authenticated,service_role;
select public.fc_ensure_weekend_rounds();
