-- Аудит безопасности 09.12.2026: журнал событий безопасности, закрытие старой таблицы orders,
-- запрет повторной регистрации ключа таблицы, проверка доступа к админке с записью в журнал.
--
-- Миграция не удаляет и не меняет данные клиентов: только права, политики, функции и триггеры.
-- Повторный запуск безопасен (if exists / or replace / on conflict).

-- ---------------------------------------------------------------------------
-- 1. Журнал событий безопасности
--    Пишут только сервер (service_role) и функции базы. Клиенты (anon/authenticated) его не видят.
--    Коды, токены, пароли и номера телефонов сюда не попадают: номер только маской (+998••••••12),
--    IP только хешем с секретной солью.
-- ---------------------------------------------------------------------------
create table if not exists public.pn_security_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (char_length(kind) between 2 and 40),
  user_id uuid,
  ip_hash text,
  details jsonb not null default '{}'::jsonb
);
create index if not exists pn_security_log_at on public.pn_security_log (at desc);
create index if not exists pn_security_log_kind_at on public.pn_security_log (kind, at desc);
create index if not exists pn_security_log_user_at on public.pn_security_log (user_id, at desc) where user_id is not null;

alter table public.pn_security_log enable row level security;
revoke all on public.pn_security_log from public, anon, authenticated;
grant select, insert on public.pn_security_log to service_role;

-- Маска номера: видно только код страны и две последние цифры
create or replace function public.pn_mask_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select case when coalesce(p, '') = '' then null
              else '+' || left(regexp_replace(p, '[^0-9]', '', 'g'), 3) || '••••••' || right(regexp_replace(p, '[^0-9]', '', 'g'), 2) end
$$;
revoke all on function public.pn_mask_phone(text) from public, anon, authenticated;

create or replace function public.pn_sec_log(p_kind text, p_user uuid default null, p_details jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ip text := public.pn_client_ip();
  v_hash text;
begin
  -- Защита от переполнения журнала: не больше 5000 записей в час
  if (select count(*) from public.pn_security_log where at > now() - interval '1 hour') >= 5000 then
    return;
  end if;
  if v_ip is not null then
    v_hash := left(encode(extensions.digest(v_ip || ':' || coalesce((select s.value from public.pn_secrets s where s.name = 'rate_salt'), ''), 'sha256'), 'hex'), 16);
  end if;
  insert into public.pn_security_log (kind, user_id, ip_hash, details)
  values (left(coalesce(p_kind, 'unknown'), 40), p_user, v_hash,
          case when octet_length(coalesce(p_details, '{}'::jsonb)::text) > 2000 then '{"truncated":true}'::jsonb
               else coalesce(p_details, '{}'::jsonb) end);
exception when others then
  -- журнал не должен ломать основную операцию
  null;
end;
$$;
revoke all on function public.pn_sec_log(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.pn_sec_log(text, uuid, jsonb) to service_role;

-- Хранить журнал 180 дней
create or replace function public.pn_security_log_cleanup()
returns void language sql security definer set search_path = '' as $$
  delete from public.pn_security_log where at < now() - interval '180 days';
$$;
revoke all on function public.pn_security_log_cleanup() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'pn-security-log-cleanup') then
    perform cron.unschedule('pn-security-log-cleanup');
  end if;
  perform cron.schedule('pn-security-log-cleanup', '17 3 * * *', 'select public.pn_security_log_cleanup()');
end $$;

-- ---------------------------------------------------------------------------
-- 2. Аудит критичных изменений: роли, админы, номер телефона, ручная правка баллов
-- ---------------------------------------------------------------------------
create or replace function public.pn_sec_on_role()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.pn_sec_log('role_change', coalesce(new.user_id, old.user_id),
    jsonb_build_object('op', lower(tg_op), 'old', case when tg_op <> 'INSERT' then old.role_code end,
                       'new', case when tg_op <> 'DELETE' then new.role_code end,
                       'db_role', current_user));
  return null;
end;
$$;
revoke all on function public.pn_sec_on_role() from public, anon, authenticated;
drop trigger if exists pn_sec_role_change on public.pn_user_roles;
create trigger pn_sec_role_change after insert or update or delete on public.pn_user_roles
  for each row execute function public.pn_sec_on_role();

create or replace function public.pn_sec_on_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.pn_sec_log('admin_change', coalesce(new.user_id, old.user_id),
    jsonb_build_object('op', lower(tg_op), 'db_role', current_user));
  return null;
end;
$$;
revoke all on function public.pn_sec_on_admin() from public, anon, authenticated;
drop trigger if exists pn_sec_admin_change on public.pn_admins;
create trigger pn_sec_admin_change after insert or update or delete on public.pn_admins
  for each row execute function public.pn_sec_on_admin();

create or replace function public.pn_sec_on_phone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(old.phone, '') is distinct from coalesce(new.phone, '') and coalesce(old.phone, '') <> '' then
    perform public.pn_sec_log('phone_change', new.id,
      jsonb_build_object('old', public.pn_mask_phone(old.phone), 'new', public.pn_mask_phone(new.phone),
                         'confirmed', new.phone_confirmed_at is not null));
  end if;
  return null;
end;
$$;
revoke all on function public.pn_sec_on_phone() from public, anon, authenticated;
drop trigger if exists pn_sec_phone_change on auth.users;
create trigger pn_sec_phone_change after update of phone on auth.users
  for each row execute function public.pn_sec_on_phone();

create or replace function public.pn_sec_on_points()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'adjust' then
    perform public.pn_sec_log('points_adjust', new.user_id, jsonb_build_object('delta', new.delta, 'db_role', current_user));
  end if;
  return null;
end;
$$;
revoke all on function public.pn_sec_on_points() from public, anon, authenticated;
drop trigger if exists pn_sec_points_adjust on public.pn_points_ledger;
create trigger pn_sec_points_adjust after insert on public.pn_points_ledger
  for each row execute function public.pn_sec_on_points();

-- ---------------------------------------------------------------------------
-- 3. Ключ Google-таблицы (админ-действия из листов): неверный ключ пишется в журнал,
--    повторная регистрация ключа извне закрыта (ключ уже зарегистрирован).
-- ---------------------------------------------------------------------------
create or replace function public.pn_sheet_key_ok(p_key text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ok boolean;
begin
  v_ok := coalesce(char_length(p_key) between 40 and 200
    and exists (select 1 from public.pn_admin_keys k
                 where k.key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')), false);
  if not v_ok then
    perform public.pn_sec_log('sheet_bad_key', null, jsonb_build_object('len', coalesce(char_length(p_key), 0)));
  end if;
  return v_ok;
end;
$$;
revoke all on function public.pn_sheet_key_ok(text) from public, anon, authenticated;
-- Вызывает pn_sheet_key_ok (теперь с записью в журнал), поэтому не может быть STABLE
alter function public.pn_sheet_get_roles(text) volatile;

-- Регистрация ключа была открыта всем (первый, кто успеет). Ключ уже зарегистрирован:
-- закрываем функцию для клиентов. Смена ключа — только владельцем в SQL Editor (см. SECURITY.md).
create or replace function public.pn_sheet_register_key(p_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_hash !~ '^[0-9a-f]{64}$' then return false; end if;
  insert into public.pn_admin_keys (id, key_hash) values (1, p_hash) on conflict (id) do nothing;
  if not found then
    perform public.pn_sec_log('sheet_register_key_denied', null, '{}'::jsonb);
  end if;
  return found;
end;
$$;
do $$
begin
  if exists (select 1 from public.pn_admin_keys) then
    revoke all on function public.pn_sheet_register_key(text) from public, anon, authenticated;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Старая таблица public.orders (с июля не используется; заказы теперь в pn_orders через pn_create_order).
--    Была политика «Anyone can insert orders» WITH CHECK (true): любой мог записать заказ
--    от имени любого user_id. Закрываем запись для клиентов. Данные не трогаем.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.orders') is not null then
    execute 'drop policy if exists "Anyone can insert orders (guest checkout)" on public.orders';
    execute 'drop policy if exists "Users can insert own orders" on public.orders';
    execute 'revoke insert, update, delete, truncate, references, trigger on public.orders from anon, authenticated';
    execute 'revoke all on public.orders from anon';
    execute 'alter table public.orders enable row level security';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Вход в админку: проверка на сервере + запись отказов в журнал
--    (pn_is_admin используется в политиках RLS и должна оставаться STABLE без записи,
--    поэтому для страницы админки отдельная функция.)
-- ---------------------------------------------------------------------------
create or replace function public.pn_admin_check()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ok boolean;
begin
  if v_uid is null then
    return false;
  end if;
  v_ok := exists (select 1 from public.pn_admins a where a.user_id = v_uid);
  if not v_ok and not exists (
       select 1 from public.pn_security_log l
        where l.kind = 'admin_denied' and l.user_id = v_uid and l.at > now() - interval '10 minutes') then
    perform public.pn_sec_log('admin_denied', v_uid, jsonb_build_object('via', 'admin_page'));
  end if;
  return v_ok;
end;
$$;
revoke all on function public.pn_admin_check() from public, anon;
grant execute on function public.pn_admin_check() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Живая аналитика: адреса админки не считаются в любом регистре (/ADMIN, /Ru/Admin)
-- ---------------------------------------------------------------------------
do $$
declare
  v_src text;
begin
  select pg_get_functiondef('public.pn_live_ping(jsonb)'::regprocedure) into v_src;
  if position($q$v_path like '/admin%' or v_path ~ '/(ru|uz)/admin'$q$ in v_src) > 0 then
    v_src := replace(v_src, $q$v_path like '/admin%' or v_path ~ '/(ru|uz)/admin'$q$,
                     $q$v_path ~* '^/((ru|uz)/)?admin(/|$)'$q$);
    execute v_src;
  end if;
end $$;
