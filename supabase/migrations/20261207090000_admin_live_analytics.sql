/*
  Pelta Nera — админ-панель (/admin), свой мониторинг посетителей онлайн и хранилище подключений
  Google Analytics 4 и Яндекс Метрики (07.12.2026).
  Запустите целиком: SQL Editor → New query → вставить → Run. Можно запускать повторно.

  1. pn_admins — кто видит /admin. Добавить админа (в SQL Editor, не в этот файл):
       insert into public.pn_admins (user_id) select id from auth.users where phone = '998XXXXXXXXX'
       on conflict do nothing;
  2. Мониторинг онлайн: сайт раз в 30 секунд сообщает «я здесь» (heartbeat) — только у посетителей,
     которые разрешили аналитику в окне cookies. Хранится анонимный ID браузера (случайный), страница,
     тип устройства, браузер, источник перехода (только домен). IP, номера и имена не хранятся.
     Записи старше 30 дней удаляются автоматически.
  3. Подключения GA4 и Метрики: токены OAuth хранятся зашифрованными, доступ — только у серверной
     функции pn-analytics (service_role). Сайт и браузер их не видят.
*/
create extension if not exists pg_cron with schema pg_catalog;

-- 1. АДМИНИСТРАТОРЫ ------------------------------------------------------------------------
create table if not exists public.pn_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.pn_admins enable row level security;
revoke all on public.pn_admins from public, anon, authenticated;

create or replace function public.pn_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.pn_admins a where a.user_id = auth.uid())
$$;
revoke execute on function public.pn_is_admin() from public;
grant execute on function public.pn_is_admin() to anon, authenticated, service_role;

-- 2. ПОСЕТИТЕЛИ ОНЛАЙН ----------------------------------------------------------------------
-- Визит: один на браузер (все вкладки вместе). Новый визит — после 30 минут тишины.
create table if not exists public.pn_live_visits (
  id uuid primary key default gen_random_uuid(),
  visitor_id uuid not null,
  started_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  last_active timestamptz not null default now(),
  pages int not null default 0,
  current_path text not null default '/',
  current_title text,
  device text,
  browser text,
  os text,
  referrer text,
  source text,
  lang text
);
create index if not exists pn_live_visits_visitor on public.pn_live_visits (visitor_id, last_seen desc);
create index if not exists pn_live_visits_seen on public.pn_live_visits (last_seen desc);
create index if not exists pn_live_visits_started on public.pn_live_visits (started_at);

-- Вкладки визита: по ним видно, открыт ли сайт сейчас (и сколько вкладок)
create table if not exists public.pn_live_tabs (
  visit_id uuid not null references public.pn_live_visits(id) on delete cascade,
  tab_id text not null,
  path text not null,
  hidden boolean not null default false,
  last_seen timestamptz not null default now(),
  primary key (visit_id, tab_id)
);

-- История переходов внутри визита
create table if not exists public.pn_live_views (
  id bigint generated always as identity primary key,
  visit_id uuid not null references public.pn_live_visits(id) on delete cascade,
  path text not null,
  title text,
  at timestamptz not null default now()
);
create index if not exists pn_live_views_visit on public.pn_live_views (visit_id, at);
create index if not exists pn_live_views_at on public.pn_live_views (at);

alter table public.pn_live_visits enable row level security;
alter table public.pn_live_tabs enable row level security;
alter table public.pn_live_views enable row level security;
revoke all on public.pn_live_visits, public.pn_live_tabs, public.pn_live_views from public, anon, authenticated;
-- Админ может читать визиты напрямую — это нужно для обновлений в реальном времени (Realtime, WebSocket)
grant select on public.pn_live_visits to authenticated;
drop policy if exists "live_visits_admin_read" on public.pn_live_visits;
create policy "live_visits_admin_read" on public.pn_live_visits for select to authenticated
  using (public.pn_is_admin());

-- Сколько секунд без сигнала вкладка ещё считается открытой (фоновые вкладки браузер будит реже)
create or replace function public.pn_live_tab_alive(p_hidden boolean, p_seen timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_seen > now() - case when p_hidden then interval '150 seconds' else interval '75 seconds' end
$$;

/*
  Сигнал с сайта. p = { visitor, tab, kind, path, title, hidden, active, ref, src, device, browser, os, lang }
  kind: view — открыта страница; focus — вернулись во вкладку; beat — «я здесь»; leave — вкладка закрыта.
*/
create or replace function public.pn_live_ping(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_visitor uuid;
  v_tab text := left(coalesce(p->>'tab', ''), 40);
  v_kind text := coalesce(p->>'kind', 'beat');
  v_path text := left(coalesce(p->>'path', '/'), 300);
  v_title text := nullif(left(coalesce(p->>'title', ''), 200), '');
  v_hidden boolean := coalesce((p->>'hidden')::boolean, false);
  v_active boolean := coalesce((p->>'active')::boolean, false);
  v_visit public.pn_live_visits;
  v_tab_seen timestamptz;
begin
  begin
    v_visitor := (p->>'visitor')::uuid;
  exception when others then
    return;
  end;
  if v_visitor is null or v_tab !~ '^[A-Za-z0-9_-]{6,40}$' or v_kind not in ('view', 'focus', 'beat', 'leave')
     or left(v_path, 1) <> '/' or v_path like '/admin%' or v_path ~ '/(ru|uz)/admin' then
    return;
  end if;

  select * into v_visit from public.pn_live_visits
   where visitor_id = v_visitor and last_seen > now() - interval '30 minutes'
   order by last_seen desc limit 1;

  if v_kind = 'leave' then
    if found then
      delete from public.pn_live_tabs where visit_id = v_visit.id and tab_id = v_tab;
      update public.pn_live_visits set last_seen = now() where id = v_visit.id;
    end if;
    return;
  end if;

  if not found then
    -- Защита от накрутки: не больше 120 новых визитов в минуту на весь сайт
    if (select count(*) from public.pn_live_visits where started_at > now() - interval '1 minute') > 120 then
      return;
    end if;
    insert into public.pn_live_visits (visitor_id, current_path, current_title, device, browser, os, referrer, source, lang)
    values (
      v_visitor, v_path, v_title,
      nullif(left(coalesce(p->>'device', ''), 10), ''),
      nullif(left(coalesce(p->>'browser', ''), 30), ''),
      nullif(left(coalesce(p->>'os', ''), 30), ''),
      nullif(left(coalesce(p->>'ref', ''), 100), ''),
      nullif(left(coalesce(p->>'src', ''), 60), ''),
      nullif(left(coalesce(p->>'lang', ''), 5), '')
    )
    returning * into v_visit;
  end if;

  -- Защита от лишней нагрузки: «я здесь» чаще раза в 10 секунд с одной вкладки не записываем
  select last_seen into v_tab_seen from public.pn_live_tabs where visit_id = v_visit.id and tab_id = v_tab;
  if v_kind = 'beat' and v_tab_seen is not null and v_tab_seen > now() - interval '10 seconds' then
    return;
  end if;

  if v_tab_seen is null and (select count(*) from public.pn_live_tabs where visit_id = v_visit.id) >= 20 then
    return;
  end if;

  insert into public.pn_live_tabs (visit_id, tab_id, path, hidden, last_seen)
  values (v_visit.id, v_tab, v_path, v_hidden, now())
  on conflict (visit_id, tab_id) do update set path = excluded.path, hidden = excluded.hidden, last_seen = now();

  if v_kind = 'view' then
    if v_visit.pages < 500 then
      insert into public.pn_live_views (visit_id, path, title) values (v_visit.id, v_path, v_title);
    end if;
    update public.pn_live_visits
       set pages = pages + 1, current_path = v_path, current_title = v_title,
           last_seen = now(), last_active = now()
     where id = v_visit.id;
  elsif v_kind = 'focus' then
    update public.pn_live_visits
       set current_path = v_path, current_title = coalesce(v_title, current_title),
           last_seen = now(), last_active = now()
     where id = v_visit.id;
  else
    update public.pn_live_visits
       set last_seen = now(), last_active = case when v_active then now() else last_active end
     where id = v_visit.id;
  end if;
end;
$$;
revoke execute on function public.pn_live_ping(jsonb) from public;
grant execute on function public.pn_live_ping(jsonb) to anon, authenticated;

-- Для админки: кто сейчас на сайте + сводка за сегодня (только админ)
create or replace function public.pn_live_online()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_online jsonb;
  v_today jsonb;
  v_day timestamptz := date_trunc('day', now() at time zone 'Asia/Tashkent') at time zone 'Asia/Tashkent';
begin
  if not public.pn_is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(x order by x->>'last_seen' desc), '[]'::jsonb) into v_online
  from (
    select jsonb_build_object(
      'id', v.id,
      'visitor', left(v.visitor_id::text, 8),
      'started_at', v.started_at,
      'last_seen', v.last_seen,
      'last_active', v.last_active,
      'pages', v.pages,
      'path', v.current_path,
      'title', v.current_title,
      'device', v.device,
      'browser', v.browser,
      'os', v.os,
      'referrer', v.referrer,
      'source', v.source,
      'lang', v.lang,
      'tabs', t.tabs,
      'visible', t.visible
    ) as x
    from public.pn_live_visits v
    join lateral (
      select count(*) as tabs, bool_or(not tb.hidden) as visible
        from public.pn_live_tabs tb
       where tb.visit_id = v.id and public.pn_live_tab_alive(tb.hidden, tb.last_seen)
    ) t on t.tabs > 0
    where v.last_seen > now() - interval '3 minutes'
  ) s;

  select jsonb_build_object(
    'visits', (select count(*) from public.pn_live_visits where started_at >= v_day),
    'visitors', (select count(distinct visitor_id) from public.pn_live_visits where started_at >= v_day),
    'views', (select count(*) from public.pn_live_views where at >= v_day)
  ) into v_today;

  return jsonb_build_object('now', now(), 'online', v_online, 'today', v_today);
end;
$$;
revoke execute on function public.pn_live_online() from public, anon;
grant execute on function public.pn_live_online() to authenticated;

-- Карточка посетителя: визит + история переходов (только админ)
create or replace function public.pn_live_visit(p_visit uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.pn_live_visits;
begin
  if not public.pn_is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  select * into v from public.pn_live_visits where id = p_visit;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', v.id,
    'visitor', v.visitor_id,
    'started_at', v.started_at,
    'last_seen', v.last_seen,
    'last_active', v.last_active,
    'pages', v.pages,
    'path', v.current_path,
    'title', v.current_title,
    'device', v.device,
    'browser', v.browser,
    'os', v.os,
    'referrer', v.referrer,
    'source', v.source,
    'lang', v.lang,
    'first_visit', (select min(started_at) from public.pn_live_visits where visitor_id = v.visitor_id),
    'visits_total', (select count(*) from public.pn_live_visits where visitor_id = v.visitor_id),
    'tabs', (select coalesce(jsonb_agg(jsonb_build_object('path', t.path, 'hidden', t.hidden, 'last_seen', t.last_seen)), '[]'::jsonb)
               from public.pn_live_tabs t where t.visit_id = v.id and public.pn_live_tab_alive(t.hidden, t.last_seen)),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('path', w.path, 'title', w.title, 'at', w.at) order by w.at), '[]'::jsonb)
                  from public.pn_live_views w where w.visit_id = v.id)
  );
end;
$$;
revoke execute on function public.pn_live_visit(uuid) from public, anon;
grant execute on function public.pn_live_visit(uuid) to authenticated;

-- Сводка своей системы за период — для сравнения с GA4 и Метрикой (только админ)
create or replace function public.pn_live_summary(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Tashkent';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Tashkent';
begin
  if not public.pn_is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'visits', (select count(*) from public.pn_live_visits where started_at >= v_from and started_at < v_to),
    'visitors', (select count(distinct visitor_id) from public.pn_live_visits where started_at >= v_from and started_at < v_to),
    'views', (select count(*) from public.pn_live_views where at >= v_from and at < v_to),
    'kept_days', 30
  );
end;
$$;
revoke execute on function public.pn_live_summary(date, date) from public, anon;
grant execute on function public.pn_live_summary(date, date) to authenticated;

-- Обновления для админки по WebSocket (Supabase Realtime)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pn_live_visits') then
    execute 'alter publication supabase_realtime add table public.pn_live_visits';
  end if;
end $$;

-- 3. ПОДКЛЮЧЕНИЯ GA4 И МЕТРИКИ (только серверная функция) ------------------------------------
create table if not exists public.pn_analytics_connections (
  provider text primary key check (provider in ('google', 'yandex')),
  resource_id text,              -- GA4 Property ID или номер счётчика Метрики
  account text,                  -- e-mail / логин подключённого аккаунта
  tokens_enc text,               -- токены OAuth, зашифрованы (AES-GCM)
  token_expires_at timestamptz,
  connected_at timestamptz,
  connected_by uuid,
  checked_at timestamptz,
  check_ok boolean,
  check_message text,
  updated_at timestamptz not null default now()
);
alter table public.pn_analytics_connections enable row level security;
revoke all on public.pn_analytics_connections from public, anon, authenticated;
grant select, insert, update, delete on public.pn_analytics_connections to service_role;

create table if not exists public.pn_analytics_cache (
  key text primary key,
  data jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table public.pn_analytics_cache enable row level security;
revoke all on public.pn_analytics_cache from public, anon, authenticated;
grant select, insert, update, delete on public.pn_analytics_cache to service_role;
grant select on public.pn_admins to service_role;

-- 4. АВТООЧИСТКА ------------------------------------------------------------------------------
create or replace function public.pn_live_cleanup()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.pn_live_tabs where last_seen < now() - interval '1 hour';
  delete from public.pn_live_visits where last_seen < now() - interval '30 days';
  delete from public.pn_analytics_cache where fetched_at < now() - interval '2 days';
$$;
revoke execute on function public.pn_live_cleanup() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'pn-live-cleanup';
select cron.schedule('pn-live-cleanup', '*/10 * * * *', 'select public.pn_live_cleanup()');
