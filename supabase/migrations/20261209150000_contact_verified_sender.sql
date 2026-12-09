/*
  Pelta Nera — сообщения «Клиентского сервиса» от вошедших клиентов (09.12.2026).

  Раньше вошедший клиент мог вписать в форму любой номер и имя — менеджер звонил бы не тому человеку.
  Теперь, если сообщение отправил вошедший клиент, база сама ставит:
    - телефон — подтверждённый номер его аккаунта (из auth.users), а не из формы;
    - имя — из профиля (если в профиле имени нет — из формы).
  Сообщения гостей не меняются (их номер не подтверждён — так и помечается в таблице и Telegram).

  Данные не удаляются и не меняются: только новый триггер на будущие сообщения.
  Запустите целиком: SQL Editor → New query → вставить → Run. Можно запускать повторно.
*/
create or replace function public.pn_contact_verified_sender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_phone text;
  v_name text;
begin
  if uid is null then
    return new;
  end if;
  select case when u.phone_confirmed_at is not null and coalesce(u.phone, '') <> ''
              then '+' || regexp_replace(u.phone, '[^0-9]', '', 'g') end,
         nullif(btrim(p.full_name), '')
    into v_phone, v_name
    from auth.users u
    left join public.profiles p on p.id = u.id
   where u.id = uid;
  if v_phone is not null then
    new.phone := v_phone;
  end if;
  if v_name is not null and char_length(v_name) between 2 and 60 then
    new.name := v_name;
  end if;
  return new;
end;
$$;
revoke execute on function public.pn_contact_verified_sender() from public, anon, authenticated;

-- Имя триггера начинается с «contact_0»: триггеры BEFORE идут по алфавиту, этот должен сработать
-- раньше защиты от спама (contact_limit_spam), чтобы она считала уже настоящий номер.
drop trigger if exists contact_0_verified_sender on public.pn_contact_messages;
create trigger contact_0_verified_sender before insert on public.pn_contact_messages
  for each row execute function public.pn_contact_verified_sender();
