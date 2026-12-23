-- Totals are calculated in the database. The API returns a limited number of rows per request, so counting rows in the app gave too low numbers
-- once there were many page views or Jarvis questions (and the monthly Jarvis budget would not have stopped in time).
create or replace function public.traffic_summary(p_org uuid, p_days integer, p_site uuid default null)
returns jsonb language sql stable set search_path to '' as $$
  with v as (
    select path, referrer_host, utm_source, device, city, visitor_hash, created_at,
           (created_at at time zone 'Europe/Copenhagen')::date as day
    from public.page_views
    where org_id = p_org and (p_site is null or site_id = p_site)
      and created_at >= now() - make_interval(days => 2 * least(greatest(p_days, 1), 90))
  ), cur as (select * from v where created_at >= now() - make_interval(days => least(greatest(p_days, 1), 90)))
  select jsonb_build_object(
    'views', (select count(*) from cur),
    'visitors', (select count(distinct (day, visitor_hash)) from cur),
    'previous_visitors', (select count(distinct (day, visitor_hash)) from v where created_at < now() - make_interval(days => least(greatest(p_days, 1), 90))),
    'today_visitors', (select count(distinct visitor_hash) from cur where day = (now() at time zone 'Europe/Copenhagen')::date),
    'days', coalesce((select jsonb_object_agg(day, jsonb_build_object('views', n, 'visitors', u)) from (select day, count(*) n, count(distinct visitor_hash) u from cur group by day) d), '{}'::jsonb),
    'paths', coalesce((select jsonb_agg(jsonb_build_object('label', p, 'value', n) order by n desc) from (select case when path like '/t/%' then '/t/… (tilbud)' else path end p, count(*) n from cur group by 1 order by 2 desc limit 8) x), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('host', referrer_host, 'utm', utm_source, 'value', n) order by n desc) from (select referrer_host, utm_source, count(*) n from cur group by 1, 2 order by 3 desc limit 40) x), '[]'::jsonb),
    'cities', coalesce((select jsonb_agg(jsonb_build_object('label', city, 'value', n) order by n desc) from (select city, count(*) n from cur where city is not null group by 1 order by 2 desc limit 8) x), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('label', device, 'value', n) order by n desc) from (select device, count(*) n from cur where device is not null group by 1 order by 2 desc limit 8) x), '[]'::jsonb)
  );
$$;
create or replace function public.ai_usage_summary(p_org uuid, p_since timestamptz, p_user uuid default null)
returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object(
    'cost', coalesce(sum(cost_usd), 0),
    'admin', count(*) filter (where area = 'admin'), 'employee', count(*) filter (where area = 'employee'), 'customer', count(*) filter (where area = 'customer'),
    'user_day', (select count(*) from public.ai_usage where org_id = p_org and user_id = p_user and created_at > now() - interval '1 day'))
  from public.ai_usage where org_id = p_org and created_at >= p_since;
$$;
revoke execute on function public.traffic_summary(uuid, integer, uuid), public.ai_usage_summary(uuid, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.traffic_summary(uuid, integer, uuid), public.ai_usage_summary(uuid, timestamptz, uuid) to service_role;
