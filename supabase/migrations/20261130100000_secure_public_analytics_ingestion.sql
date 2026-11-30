-- Route public analytics writes through the rate-limited record-analytics Edge Function.
-- Keep read access for admins; public clients must not insert directly into analytics tables.

drop policy if exists "Visitors can record affiliate clicks" on public.affiliate_clicks;
drop policy if exists "Visitors can record site visits" on public.site_visits;

revoke insert on table public.affiliate_clicks, public.site_visits from public, anon, authenticated;
grant insert on table public.affiliate_clicks, public.site_visits to service_role;

alter table public.affiliate_clicks enable row level security;
alter table public.site_visits enable row level security;

comment on table public.follow_rate_limits is
  'Short-lived HMAC fingerprints used to rate-limit public follow and first-party analytics endpoints. No raw IP addresses or email addresses are stored.';

create or replace function public.consume_follow_rate_limit(
  p_fingerprint text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_request_count integer;
begin
  if p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid rate-limit fingerprint';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid rate limit';
  end if;

  if p_window_seconds is null or p_window_seconds < 60 or p_window_seconds > 86400 then
    raise exception 'Invalid rate-limit window';
  end if;

  insert into public.follow_rate_limits as existing (
    fingerprint, window_started_at, request_count, updated_at
  )
  values (p_fingerprint, v_now, 1, v_now)
  on conflict (fingerprint) do update
  set
    window_started_at = case
      when v_now >= existing.window_started_at + pg_catalog.make_interval(secs => p_window_seconds)
        then v_now
      else existing.window_started_at
    end,
    request_count = case
      when v_now >= existing.window_started_at + pg_catalog.make_interval(secs => p_window_seconds)
        then 1
      else existing.request_count + 1
    end,
    updated_at = v_now
  returning request_count into v_request_count;

  delete from public.follow_rate_limits
  where updated_at < v_now - interval '2 days';

  return v_request_count <= p_limit;
end;
$function$;

revoke all on function public.consume_follow_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_follow_rate_limit(text, integer, integer)
  to service_role;
