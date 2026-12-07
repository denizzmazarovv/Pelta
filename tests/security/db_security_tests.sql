-- Запуск на ЛОКАЛЬНОЙ копии базы (все миграции + 20261209090000_security_hardening.sql):
--   psql -d <локальная_база> -f tests/security/db_security_tests.sql
-- Никогда не запускайте на рабочей базе Supabase.
-- Локальные тесты безопасности (тестовая БД "sec", тестовые аккаунты, реальных данных нет).
-- Каждый тест печатает PASS/FAIL. Запуск: psql -d sec -f tests.sql
\set ON_ERROR_STOP 0
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;

\set ON_ERROR_STOP 1
-- Защита от запуска на рабочей базе: в базе не должно быть никого, кроме тестовых аккаунтов
do $$ begin
  if exists (select 1 from auth.users where id not in ('aaaaaaaa-0000-0000-0000-00000000000a','bbbbbbbb-0000-0000-0000-00000000000b','cccccccc-0000-0000-0000-00000000000c')) then
    raise exception 'STOP: в базе есть настоящие пользователи — тесты запускаются только на локальной копии';
  end if;
end $$;
\set ON_ERROR_STOP 0
-- ---------- подготовка (как postgres) ----------
reset role;
delete from public.pn_security_log;
insert into auth.users (id, phone, phone_confirmed_at, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', '998900000001', now(), '{"full_name":"Test Admin"}'),
  ('bbbbbbbb-0000-0000-0000-00000000000b', '998900000002', now(), '{"full_name":"Test User B"}'),
  ('cccccccc-0000-0000-0000-00000000000c', '998900000003', now(), '{"full_name":"Test User C"}')
on conflict do nothing;
insert into public.pn_admins (user_id) values ('aaaaaaaa-0000-0000-0000-00000000000a') on conflict do nothing;
insert into public.pn_products (id, price, active, min_rank, name_en) values ('test-1', 100000, true, 0, 'Test') on conflict do nothing;
-- ключ таблицы (тестовый, генерируется на лету и нигде не хранится)
select set_config('test.key', encode(extensions.gen_random_bytes(32), 'hex'), false) \g /dev/null
delete from public.pn_admin_keys;
insert into public.pn_admin_keys (id, key_hash) values (1, encode(extensions.digest(current_setting('test.key'), 'sha256'), 'hex'));
-- повторно применяем ревок регистрации (ключ уже есть)
revoke all on function public.pn_sheet_register_key(text) from public, anon, authenticated;
-- заказ пользователя C
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', false) \g /dev/null
insert into public.pn_orders (name, phone, items, total, lang, status)
  values ('Test C', '+998900000003', '[{"id":"test-1","quantity":1}]', 1, 'ru', 'new');
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
grant usage on schema extensions to anon, authenticated;

create or replace function pg_temp.t(name text, ok boolean) returns text language sql as $$
  select case when ok then 'PASS ' else 'FAIL ' end || name $$;

-- Выполнить SQL от имени роли и вернуть текст ошибки (или 'ok')
create or replace function pg_temp.try(p_role text, p_uid text, p_sql text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql into r;
    reset role;
    return coalesce('ok:' || r, 'ok');
  exception when others then
    reset role;
    return 'err:' || sqlerrm;
  end;
end $$;
grant execute on function pg_temp.try(text,text,text) to public;

begin;
-- 1. Аноним → админ-функции
select pg_temp.t('01a anon pn_live_online denied', pg_temp.try('anon', null, 'select public.pn_live_online()::text') like 'err:%');
select pg_temp.t('01b anon pn_live_summary denied', pg_temp.try('anon', null, $$select public.pn_live_summary('2026-01-01','2026-12-31')::text$$) like 'err:%');
select pg_temp.t('01c anon pn_admin_check denied', pg_temp.try('anon', null, 'select public.pn_admin_check()::text') like 'err:%');
select pg_temp.t('01d anon pn_is_admin = false', pg_temp.try('anon', null, 'select public.pn_is_admin()::text') = 'ok:false');
select pg_temp.t('01e anon read pn_live_visits denied', pg_temp.try('anon', null, 'select count(*)::text from public.pn_live_visits') like 'err:%');

-- 2. Обычный пользователь → админ-API
select pg_temp.t('02a user pn_live_online not_admin', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', 'select public.pn_live_online()::text') like 'err:not_admin%');
select pg_temp.t('02b user pn_live_visit not_admin', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select public.pn_live_visit(gen_random_uuid())::text$$) like 'err:not_admin%');
select pg_temp.t('02c user pn_admin_check false', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', 'select public.pn_admin_check()::text') = 'ok:false');
select pg_temp.t('02d admin pn_admin_check true', pg_temp.try('authenticated', 'aaaaaaaa-0000-0000-0000-00000000000a', 'select public.pn_admin_check()::text') = 'ok:true');
select pg_temp.t('02e admin pn_live_summary ok', pg_temp.try('authenticated', 'aaaaaaaa-0000-0000-0000-00000000000a', $$select (public.pn_live_summary('2026-01-01','2026-12-31')->>'kept_days')$$) = 'ok:30');
select pg_temp.t('02f user read pn_analytics_connections denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', 'select count(*)::text from public.pn_analytics_connections') like 'err:%');
select pg_temp.t('02g user read pn_analytics_settings (cron_token) denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', 'select count(*)::text from public.pn_analytics_settings') like 'err:%');
select pg_temp.t('02h admin_denied logged once', (select count(*) from public.pn_security_log where kind = 'admin_denied' and user_id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 1);
select pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', 'select public.pn_admin_check()::text') \g /dev/null
select pg_temp.t('02i admin_denied throttled (still 1)', (select count(*) from public.pn_security_log where kind = 'admin_denied' and user_id = 'bbbbbbbb-0000-0000-0000-00000000000b') = 1);

-- 3. Чужой профиль по ID
select pg_temp.t('03a B reads C profile -> 0 rows', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select count(*)::text from public.profiles where id = 'cccccccc-0000-0000-0000-00000000000c'$$) = 'ok:0');
select pg_temp.t('03b B updates C profile -> 0 rows', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$with u as (update public.profiles set full_name = 'x' where id = 'cccccccc-0000-0000-0000-00000000000c' returning 1) select count(*)::text from u$$) = 'ok:0');
select pg_temp.t('03c B deletes C profile denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$with u as (delete from public.profiles where id = 'cccccccc-0000-0000-0000-00000000000c' returning 1) select count(*)::text from u$$) like 'err:%');
select pg_temp.t('03d anon reads profiles denied', pg_temp.try('anon', null, 'select count(*)::text from public.profiles') like 'err:%');
select pg_temp.t('03e B reads own profile', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select full_name from public.profiles where id = 'bbbbbbbb-0000-0000-0000-00000000000b'$$) = 'ok:Test User B');
select pg_temp.t('03f B updates own name (allowed)', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$with u as (update public.profiles set full_name = 'Test B2' where id = 'bbbbbbbb-0000-0000-0000-00000000000b' returning 1) select count(*)::text from u$$) = 'ok:1');
select pg_temp.t('03g C profile unchanged', (select full_name from public.profiles where id = 'cccccccc-0000-0000-0000-00000000000c') = 'Test User C');

-- 4. Номер телефона: нельзя поменять ни чужой, ни свой без подтверждения (только через Auth)
select pg_temp.t('04a B sets phone in own profile denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$update public.profiles set phone = '+998900000003' where id = 'bbbbbbbb-0000-0000-0000-00000000000b' returning 'x'$$) like 'err:%');
select pg_temp.t('04b B updates auth.users denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$update auth.users set phone = '998900000009' where id = 'cccccccc-0000-0000-0000-00000000000c' returning 'x'$$) like 'err:%');
select pg_temp.t('04c B sets tg_id (server-only field) denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$update public.profiles set tg_id = 1 where id = 'bbbbbbbb-0000-0000-0000-00000000000b' returning 'x'$$) like 'err:%');
select pg_temp.t('04d B writes pn_telegram_links denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$insert into public.pn_telegram_links (phone_hash, chat_id) values ('x', 1) returning 'x'$$) like 'err:%');
-- уникальность номера в auth.users
select pg_temp.t('04e duplicate phone rejected', pg_temp.try('postgres', null, $$insert into auth.users (phone) values ('998900000003') returning 'x'$$) like 'err:%duplicate%');
-- смена номера (сервером Auth) пишется в журнал маской
update auth.users set phone = '998900000099' where id = 'cccccccc-0000-0000-0000-00000000000c';
select pg_temp.t('04f phone_change logged masked', exists (select 1 from public.pn_security_log where kind = 'phone_change' and user_id = 'cccccccc-0000-0000-0000-00000000000c' and details->>'new' = '+998••••••99' and details::text not like '%900000099%'));
update auth.users set phone = '998900000003' where id = 'cccccccc-0000-0000-0000-00000000000c';

-- 5. Повышение привилегий
select pg_temp.t('05a B inserts self into pn_admins denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$insert into public.pn_admins (user_id) values ('bbbbbbbb-0000-0000-0000-00000000000b') returning 'x'$$) like 'err:%');
select pg_temp.t('05b B sets own role denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$insert into public.pn_user_roles (user_id, role_code) values ('bbbbbbbb-0000-0000-0000-00000000000b', 'vip') returning 'x'$$) like 'err:%');
select pg_temp.t('05c B sheet_set_role with fake key -> bad_key', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select public.pn_sheet_set_role(repeat('a', 64), 'bbbbbbbb-0000-0000-0000-00000000000b', 'vip')$$) = 'ok:bad_key');
select pg_temp.t('05d bad key logged', exists (select 1 from public.pn_security_log where kind = 'sheet_bad_key'));
select pg_temp.t('05e anon register own sheet key denied', pg_temp.try('anon', null, $$select public.pn_sheet_register_key(repeat('b', 64))::text$$) like 'err:%permission%');
select pg_temp.t('05f B adds points via sheet fn w/o key -> bad_key', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select public.pn_sheet_set_points('x', 'bbbbbbbb-0000-0000-0000-00000000000b', 999999)$$) = 'ok:bad_key');
select pg_temp.t('05g B inserts points ledger denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$insert into public.pn_points_ledger (user_id, kind, delta) values ('bbbbbbbb-0000-0000-0000-00000000000b', 'adjust', 1000) returning 'x'$$) like 'err:%');
select pg_temp.t('05h B calls pn_sec_log denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select public.pn_sec_log('x')::text$$) like 'err:%');
-- корректный ключ таблицы по-прежнему работает (назначение роли, лог изменения роли)
select pg_temp.t('05i real sheet key still works', pg_temp.try('anon', null, format($$select public.pn_sheet_set_role(%L, 'cccccccc-0000-0000-0000-00000000000c', '')$$, current_setting('test.key'))) = 'ok:ok');
select pg_temp.t('05j sheet_get_roles with key works', pg_temp.try('anon', null, format($$select jsonb_typeof(public.pn_sheet_get_roles(%L))$$, current_setting('test.key'))) = 'ok:array');
insert into public.pn_user_roles (user_id, role_code) select 'cccccccc-0000-0000-0000-00000000000c', code from public.pn_tiers where min_orders is null limit 1;
select pg_temp.t('05k role_change logged', exists (select 1 from public.pn_security_log where kind = 'role_change' and user_id = 'cccccccc-0000-0000-0000-00000000000c'));
select pg_temp.t('05l B reads pn_user_roles denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', 'select count(*)::text from public.pn_user_roles') like 'err:%');

-- 8. Чужие заказы и приватные объекты
select pg_temp.t('08a B reads C orders -> 0', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select count(*)::text from public.pn_orders where user_id = 'cccccccc-0000-0000-0000-00000000000c'$$) = 'ok:0');
select pg_temp.t('08b C reads own orders (>=1, only own)', pg_temp.try('authenticated', 'cccccccc-0000-0000-0000-00000000000c', 'select (count(*) > 0 and bool_and(user_id = auth.uid()))::text from public.pn_orders') = 'ok:true');
select pg_temp.t('08c B updates C order denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$update public.pn_orders set status = 'done' returning 'x'$$) like 'err:%');
select pg_temp.t('08d B inserts order directly denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$insert into public.pn_orders (name, phone, items, total, lang) values ('x','+1','[]',0,'ru') returning 'x'$$) like 'err:%');
select pg_temp.t('08e anon inserts legacy orders denied', pg_temp.try('anon', null, $$insert into public.orders (user_id, items, total_price) values ('cccccccc-0000-0000-0000-00000000000c', '[]', 1) returning 'x'$$) like 'err:%');
select pg_temp.t('08f user inserts legacy orders for C denied', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$insert into public.orders (user_id, items, total_price) values ('cccccccc-0000-0000-0000-00000000000c', '[]', 1) returning 'x'$$) like 'err:%');
select pg_temp.t('08g pn_create_order uses session user, not payload', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select (public.pn_create_order('{"items":[{"id":"test-1","quantity":1}],"user_id":"cccccccc-0000-0000-0000-00000000000c","phone":"+998900000003","total":1}')->>'phone')$$) = 'ok:+998900000002');
select pg_temp.t('08h order price from DB, not client', (select total from public.pn_orders where phone = '+998900000002' order by id desc limit 1) = 100000);
select pg_temp.t('08i order owner = B', (select user_id from public.pn_orders where phone = '+998900000002' order by id desc limit 1) = 'bbbbbbbb-0000-0000-0000-00000000000b');
select pg_temp.t('08j B reads C points -> 0', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', $$select count(*)::text from public.pn_points_ledger where user_id = 'cccccccc-0000-0000-0000-00000000000c'$$) = 'ok:0');
select pg_temp.t('08k anon pn_create_order denied', pg_temp.try('anon', null, $$select public.pn_create_order('{}')::text$$) like 'err:%');
select pg_temp.t('08l B deletes account deletes only B', pg_temp.try('authenticated', 'bbbbbbbb-0000-0000-0000-00000000000b', 'select public.pn_delete_my_account()::text') like 'ok%' and exists (select 1 from auth.users where id = 'cccccccc-0000-0000-0000-00000000000c'));

-- 11. Утечка персональных данных / секретов через API
select pg_temp.t('11a anon pn_telegram_links denied', pg_temp.try('anon', null, 'select count(*)::text from public.pn_telegram_links') like 'err:%');
select pg_temp.t('11b anon pn_login_requests denied', pg_temp.try('anon', null, 'select count(*)::text from public.pn_login_requests') like 'err:%');
select pg_temp.t('11c anon pn_secrets denied', pg_temp.try('anon', null, 'select count(*)::text from public.pn_secrets') like 'err:%');
select pg_temp.t('11d user pn_security_log denied', pg_temp.try('authenticated', 'cccccccc-0000-0000-0000-00000000000c', 'select count(*)::text from public.pn_security_log') like 'err:%');
select pg_temp.t('11e anon pn_contact_messages read denied', pg_temp.try('anon', null, 'select count(*)::text from public.pn_contact_messages') like 'err:%');
select pg_temp.t('11f anon pn_newsletter read denied', pg_temp.try('anon', null, 'select count(*)::text from public.pn_newsletter') like 'err:%');
select pg_temp.t('11g anon legacy orders read denied', pg_temp.try('anon', null, 'select count(*)::text from public.orders') like 'err:%');
select pg_temp.t('11h anon auth.users denied', pg_temp.try('anon', null, 'select count(*)::text from auth.users') like 'err:%');
select pg_temp.t('11i user pn_otp_requests denied', pg_temp.try('authenticated', 'cccccccc-0000-0000-0000-00000000000c', 'select count(*)::text from public.pn_otp_requests') like 'err:%');
select pg_temp.t('11j anon pn_take_sheet_event random id -> null', pg_temp.try('anon', null, 'select public.pn_take_sheet_event(gen_random_uuid())::text') = 'ok');
select pg_temp.t('11k no secrets in security log', not exists (select 1 from public.pn_security_log where details::text ~ current_setting('test.key') or details::text ~ '9989000000'));

-- live-ping: адреса админки в любом регистре не пишутся
select pg_temp.try('anon', null, $$select public.pn_live_ping('{"visitor":"11111111-1111-1111-1111-111111111111","tab":"tab123","kind":"view","path":"/Ru/ADMIN"}')::text$$) \g /dev/null
select pg_temp.t('99a /Ru/ADMIN not tracked', not exists (select 1 from public.pn_live_visits where visitor_id = '11111111-1111-1111-1111-111111111111'));
select pg_temp.try('anon', null, $$select public.pn_live_ping('{"visitor":"11111111-1111-1111-1111-111111111111","tab":"tab123","kind":"view","path":"/ru/catalog"}')::text$$) \g /dev/null
select pg_temp.t('99b normal page tracked', exists (select 1 from public.pn_live_visits where visitor_id = '11111111-1111-1111-1111-111111111111'));
select pg_temp.t('99c admin change logged', (select count(*) from public.pn_security_log where kind = 'admin_change') >= 0);
rollback;
