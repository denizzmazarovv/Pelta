/*
  Pelta Nera — аналитика: Google Таблица, история по дням, журнал синхронизаций,
  замеры «онлайн», ежедневный отчёт в Telegram (8.12.2026).
  Запустите целиком: SQL Editor → New query → вставить → Run. Можно запускать повторно.

  - pn_analytics_settings   — настройки (ID таблицы, периодичность, период отчёта, Telegram),
                              ключ для вызова функции по расписанию. Только для сервера.
  - pn_analytics_daily      — история по дням. Ключ: дата + источник + метрика + измерение,
                              поэтому повторная запись того же дня обновляет значение, а не дублирует.
  - pn_analytics_sync_log   — журнал синхронизаций (хранится 90 дней).
  - pn_live_samples         — сколько людей было на сайте: замер каждые 5 минут (хранится 14 дней).
                              Только число, без данных о посетителях.
  - Расписание (pg_cron):
      pn-live-sample     — каждые 5 минут замер «онлайн» (сама база, без внешних запросов);
      pn-analytics-tick  — каждые 5 минут вызывает функцию pn-analytics: она сама решает,
                           что пора обновить (онлайн и реальное время — каждые 5 мин, отчёты —
                           по выбранной периодичности, полная история — раз в сутки);
      pn-analytics-tg    — в 23:59 по Ташкенту (18:59 UTC) — отчёт за день в Telegram.
*/
create extension if not exists pg_net;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pgcrypto with schema extensions;

-- 1. Подключение Google Таблиц — третий вид подключения ------------------------------------
alter table public.pn_analytics_connections drop constraint if exists pn_analytics_connections_provider_check;
alter table public.pn_analytics_connections
  add constraint pn_analytics_connections_provider_check check (provider in ('google', 'yandex', 'sheets'));

-- 2. Настройки -----------------------------------------------------------------------------
create table if not exists public.pn_analytics_settings (
  id int primary key default 1 check (id = 1),
  sheet_id text,                                  -- ID созданной Google Таблицы
  sheet_url text,
  sheet_title text,
  sheet_gids jsonb,                               -- номера листов (для графиков и PDF)
  folder_id text,
  folder_name text,
  sync_minutes int not null default 60 check (sync_minutes in (0, 15, 30, 60, 180, 360, 1440)),
  report_days int not null default 28 check (report_days in (7, 14, 28, 30, 90)),
  live_to_sheet boolean not null default true,    -- онлайн и реальное время GA4 в таблицу каждые 5 минут
  tg_daily boolean not null default true,         -- отчёт за день в Telegram в 23:59
  cron_token text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  last_live_at timestamptz,
  last_reports_at timestamptz,
  last_full_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  fail_count int not null default 0,
  alert_sent boolean not null default false,
  last_tg_date date,
  updated_at timestamptz not null default now()
);
insert into public.pn_analytics_settings (id) values (1) on conflict (id) do nothing;
alter table public.pn_analytics_settings enable row level security;
revoke all on public.pn_analytics_settings from public, anon, authenticated;
grant select, insert, update, delete on public.pn_analytics_settings to service_role;

-- 3. История по дням ----------------------------------------------------------------------
create table if not exists public.pn_analytics_daily (
  day date not null,
  source text not null check (source in ('ga4', 'ym', 'own')),
  metric text not null,
  dimension text not null default '',
  value numeric not null,
  updated_at timestamptz not null default now(),
  primary key (day, source, metric, dimension)
);
alter table public.pn_analytics_daily enable row level security;
revoke all on public.pn_analytics_daily from public, anon, authenticated;
grant select, insert, update, delete on public.pn_analytics_daily to service_role;

-- 4. Журнал синхронизаций -------------------------------------------------------------------
create table if not exists public.pn_analytics_sync_log (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  kind text not null,          -- live / reports / full / create / telegram
  trigger text not null,       -- manual / cron
  ok boolean,
  message text,
  details jsonb
);
create index if not exists pn_analytics_sync_log_started on public.pn_analytics_sync_log (started_at desc);
alter table public.pn_analytics_sync_log enable row level security;
revoke all on public.pn_analytics_sync_log from public, anon, authenticated;
grant select, insert, update, delete on public.pn_analytics_sync_log to service_role;

-- 5. Замеры «онлайн» (только число) ---------------------------------------------------------
create table if not exists public.pn_live_samples (
  at timestamptz primary key default date_trunc('minute', now()),
  online int not null,          -- открытых визитов с живой вкладкой
  active int not null           -- из них с вкладкой на экране
);
alter table public.pn_live_samples enable row level security;
revoke all on public.pn_live_samples from public, anon, authenticated;
grant select, insert, update, delete on public.pn_live_samples to service_role;

create or replace function public.pn_live_sample()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.pn_live_samples (at, online, active)
  select date_trunc('minute', now()),
         count(distinct t.visit_id),
         count(distinct t.visit_id) filter (where not t.hidden)
    from public.pn_live_tabs t
   where public.pn_live_tab_alive(t.hidden, t.last_seen)
  on conflict (at) do update set online = excluded.online, active = excluded.active;
$$;
revoke execute on function public.pn_live_sample() from public, anon, authenticated;

-- 6. Свой мониторинг: сводки для отчётов (только для сервера) ----------------------------------
-- По дням (Ташкент): визиты, посетители, просмотры, средняя длительность визита (с)
create or replace function public.pn_live_daily(p_from date, p_to date)
returns table (day date, visits bigint, visitors bigint, views bigint, avg_duration numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with v as (
    select (started_at at time zone 'Asia/Tashkent')::date as d, visitor_id,
           extract(epoch from (last_active - started_at)) as dur
      from public.pn_live_visits
     where started_at >= p_from::timestamp at time zone 'Asia/Tashkent'
       and started_at < (p_to + 1)::timestamp at time zone 'Asia/Tashkent'
  ), pv as (
    select (at at time zone 'Asia/Tashkent')::date as d, count(*) as n
      from public.pn_live_views
     where at >= p_from::timestamp at time zone 'Asia/Tashkent'
       and at < (p_to + 1)::timestamp at time zone 'Asia/Tashkent'
     group by 1
  )
  select g.d::date, coalesce(count(v.visitor_id), 0), coalesce(count(distinct v.visitor_id), 0),
         coalesce(max(pv.n), 0), coalesce(round(avg(v.dur)::numeric, 1), 0)
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join v on v.d = g.d::date
    left join pv on pv.d = g.d::date
   group by g.d
   order by g.d
$$;
revoke execute on function public.pn_live_daily(date, date) from public, anon, authenticated;
grant execute on function public.pn_live_daily(date, date) to service_role;

-- Сводка за период: визиты по часам, устройства, источники, страницы (без данных о людях)
create or replace function public.pn_live_breakdown(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with v as (
    select * from public.pn_live_visits
     where started_at >= p_from::timestamp at time zone 'Asia/Tashkent'
       and started_at < (p_to + 1)::timestamp at time zone 'Asia/Tashkent'
  )
  select jsonb_build_object(
    'visits', (select count(*) from v),
    'visitors', (select count(distinct visitor_id) from v),
    'views', (select count(*) from public.pn_live_views w join v on v.id = w.visit_id),
    'avg_duration', (select coalesce(round(avg(extract(epoch from (last_active - started_at)))::numeric, 1), 0) from v),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('name', h, 'value', n) order by h), '[]')
                from (select extract(hour from started_at at time zone 'Asia/Tashkent')::int as h, count(*) as n
                        from v group by 1) x),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(device, 'unknown'), 'value', n) order by n desc), '[]')
                  from (select device, count(*) as n from v group by 1) x),
    'sources', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(source, 'direct'), 'value', n) order by n desc), '[]')
                  from (select source, count(*) as n from v group by 1) x),
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('name', path, 'value', n) order by n desc), '[]')
                from (select w.path, count(*) as n from public.pn_live_views w join v on v.id = w.visit_id
                       group by 1 order by 2 desc limit 50) x)
  )
$$;
revoke execute on function public.pn_live_breakdown(date, date) from public, anon, authenticated;
grant execute on function public.pn_live_breakdown(date, date) to service_role;

-- Сейчас на сайте: число и страницы (без данных о людях)
create or replace function public.pn_live_now()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with alive as (
    select distinct t.visit_id from public.pn_live_tabs t
     where public.pn_live_tab_alive(t.hidden, t.last_seen)
  )
  select jsonb_build_object(
    'online', (select count(*) from alive),
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('name', current_path, 'value', n) order by n desc), '[]')
                from (select v.current_path, count(*) as n from public.pn_live_visits v join alive a on a.visit_id = v.id
                       group by 1) x),
    'samples', (select coalesce(jsonb_agg(jsonb_build_object('at', at, 'online', online, 'active', active) order by at), '[]')
                  from public.pn_live_samples where at > now() - interval '48 hours')
  )
$$;
revoke execute on function public.pn_live_now() from public, anon, authenticated;
grant execute on function public.pn_live_now() to service_role;

-- 7. Очистка: журнал 90 дней, замеры 14 дней ------------------------------------------------
create or replace function public.pn_live_cleanup()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.pn_live_tabs where last_seen < now() - interval '1 hour';
  delete from public.pn_live_visits where last_seen < now() - interval '30 days';
  delete from public.pn_analytics_cache where fetched_at < now() - interval '2 days';
  delete from public.pn_live_samples where at < now() - interval '14 days';
  delete from public.pn_analytics_sync_log where started_at < now() - interval '90 days';
$$;

-- Функция читает ключ бота для отчётов (таблица из миграции 20261126090000_new_user_telegram_alerts.sql)
do $$
begin
  if to_regclass('public.pn_tg_alerts_config') is not null then
    execute 'grant select on public.pn_tg_alerts_config to service_role';
  end if;
end $$;

-- 8. Вызов функции pn-analytics по расписанию ------------------------------------------------
create or replace function public.pn_analytics_call(p_task text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  select cron_token into v_token from public.pn_analytics_settings where id = 1;
  return net.http_post(
    url := 'https://misuvgnzuustjptkvsvx.supabase.co/functions/v1/pn-analytics/cron',
    body := jsonb_build_object('task', p_task),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-pn-cron', v_token),
    timeout_milliseconds := 120000
  );
end;
$$;
revoke execute on function public.pn_analytics_call(text) from public, anon, authenticated;

do $$
begin
  perform cron.unschedule(jobname) from cron.job
   where jobname in ('pn-live-sample', 'pn-analytics-tick', 'pn-analytics-tg');
end $$;
select cron.schedule('pn-live-sample', '*/5 * * * *', 'select public.pn_live_sample()');
select cron.schedule('pn-analytics-tick', '2-57/5 * * * *', $$select public.pn_analytics_call('tick')$$);
select cron.schedule('pn-analytics-tg', '59 18 * * *', $$select public.pn_analytics_call('telegram')$$);

-- Проверка: должно быть 3 задачи и 1 строка настроек
select (select count(*) from cron.job where jobname like 'pn-analytics-%' or jobname = 'pn-live-sample') as cron_jobs,
       (select count(*) from public.pn_analytics_settings) as settings;
