/*
  Pelta Nera — журнал проверок сертификатов в Telegram-боте (11.12.2026).

  Бот (Edge Function send-sms-telegram) записывает каждую проверку номера:
    - лимит: не больше 10 проверок в час с одного чата и 300 в час на всех;
    - если один и тот же настоящий номер проверяют из разных чатов — бот предупреждает
      покупателя сверить модель и инициалы (признак скопированного номера).
  Telegram ID не хранится: только его хеш (chat_tag). Записи старше года бот удаляет сам.
  Читать и писать может только сервер (service role). Посмотреть: select * from pn_serial_checks order by at desc limit 100;

  Данные не удаляются и не меняются: только новая таблица. Запустите целиком в SQL Editor. Можно запускать повторно.
*/
create table if not exists public.pn_serial_checks (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  chat_tag text not null check (char_length(chat_tag) <= 64),
  serial text not null check (char_length(serial) <= 40),
  result text not null check (result in ('found', 'not_found', 'typo', 'invalid', 'rate', 'error'))
);
create index if not exists pn_serial_checks_chat_idx on public.pn_serial_checks (chat_tag, at desc);
create index if not exists pn_serial_checks_serial_idx on public.pn_serial_checks (serial, at desc);
create index if not exists pn_serial_checks_at_idx on public.pn_serial_checks (at desc);

alter table public.pn_serial_checks enable row level security;
revoke all on public.pn_serial_checks from public, anon, authenticated;

select count(*) as checks, has_table_privilege('anon', 'public.pn_serial_checks', 'select') as anon_can_read
  from public.pn_serial_checks;
