-- Proxy addresses can vary and forwarded headers are not an authentication boundary.
-- Enforce independent capability-token and project-wide budgets as well as advisory IP limits.
create function public.fc_enforce_guest_rate(p_ip_hash text,p_token_hash text,p_action text)
returns void language plpgsql security definer set search_path='' as $$
declare n integer; maximum integer; global_key text;
begin
 if p_ip_hash is null or p_token_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' or p_token_hash !~ '^[0-9a-f]{64}$'
 or p_action is null or p_action not in ('checkout','track','cancel') then raise exception 'Invalid rate-limit request'; end if;
 -- Lock in the same order on every request: project, IP, then capability token.
 maximum:=case when p_action='checkout' then 120 else 300 end;
 global_key:=encode(sha256(convert_to('freshclub-global-rate-v1','UTF8')),'hex');
 insert into public.fc_rate_limits values(global_key,p_action,date_trunc('minute',now()),1)
 on conflict(key_hash,action,window_start) do update set count=public.fc_rate_limits.count+1 returning count into n;
 if n>maximum then raise exception 'Rate limit exceeded' using errcode='P0429'; end if;
 perform public.fc_rate_limit(p_ip_hash,p_action);
 perform public.fc_rate_limit(p_token_hash,p_action);
end;
$$;
revoke all on function public.fc_enforce_guest_rate(text,text,text) from public,anon,authenticated;
grant execute on function public.fc_enforce_guest_rate(text,text,text) to service_role;
