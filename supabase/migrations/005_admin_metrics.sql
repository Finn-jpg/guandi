-- 只在 SQL Editor 由项目所有者执行。授权须另行核实 Auth UID，见 ADMIN.md。
begin;
create schema guandi_private;
revoke all on schema guandi_private from public, anon, authenticated;
create table guandi_private.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table guandi_private.admins enable row level security;
revoke all on guandi_private.admins from public, anon, authenticated;

-- 无入参，只允许固定粒度。撤权、账号禁用或退出后，未过期的 JWT 也不能继续查。
create function public.admin_metrics() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  snapshot timestamptz := statement_timestamp();
  today date := (snapshot at time zone 'Asia/Shanghai')::date;
  result jsonb;
begin
  if not exists (
    select 1 from guandi_private.admins a
    join auth.users u on u.id = a.user_id
    join auth.sessions s on s.user_id = a.user_id
    where a.user_id = auth.uid() and s.id::text = auth.jwt()->>'session_id'
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= snapshot)
      and (s.not_after is null or s.not_after > snapshot)
  ) then
    raise insufficient_privilege using message = 'Forbidden';
  end if;

  -- 与 003 同口径。按日期及整段分别去重，不能直接累加每日人数。
  with events as (
    select (created_at at time zone 'Asia/Shanghai')::date d, visitor_id,
      case when event_type = 'show' and event_name = 'welcome_start' then session_id end welcome,
      case when event_type = 'show' and event_name = 'result_thanks' then session_id end shown
    from public.events where created_at <= snapshot
  ), visitors as (
    select (first_seen_at at time zone 'Asia/Shanghai')::date d
    from public.users where first_seen_at <= snapshot
  ), draws as (
    select (created_at at time zone 'Asia/Shanghai')::date d, user_id
    from public.draw_records where created_at <= snapshot
  ), bounds as (
    select least((select min(d) from events), (select min(d) from visitors),
                 (select min(d) from draws)) first_day
  ), periods(k,lo,hi) as (
    values ('today',today,today), ('yesterday',today-1,today-1),
           ('week',today-7,today-1), ('month',today-30,today-1),
           ('all',(select first_day from bounds),today)
  ), e as (
    select p.k, nullif(count(distinct visitor_id),0) active, count(distinct welcome) visits,
           count(distinct shown) results
    from periods p join events on d between lo and hi group by p.k
    union all
    select d::text, nullif(count(distinct visitor_id),0), count(distinct welcome), count(distinct shown)
    from events group by d
  ), v as (
    select p.k, count(*) fresh from periods p join visitors on d between lo and hi group by p.k
    union all
    select d::text, count(*) from visitors group by d
  ), r as (
    select p.k, count(*) completed, nullif(count(distinct user_id),0) participants
    from periods p join draws on d between lo and hi group by p.k
    union all
    select d::text, count(*), nullif(count(distinct user_id),0) from draws group by d
  ), ranges as (
    select * from periods
    union all
    select (today-i)::text, today-i, today-i
    from generate_series(0, greatest(30, today-(select first_day from bounds))) i
  ), metrics as (
    select k, lo, hi, active, visits, results, completed, participants,
      -- 当日有事件但没有新建访客，沿用 analytics_daily 的零值。
      case when exists (select 1 from visitors) and active is not null
           then coalesce(fresh,0) else fresh end fresh
    from ranges left join e using(k) left join v using(k) left join r using(k)
  )
  select jsonb_build_object('at',snapshot,'rows',jsonb_agg(to_jsonb(m) order by hi, k))
    into result from metrics m;
  return result;
end;
$$;
revoke all on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to authenticated;
commit;
