/*
  Pelta Nera — одна подписка на новости для вошедшего клиента (11.12.2026).

  Раньше подписка в футере (pn_newsletter) и галочка «Хочу получать новости» в профиле
  (profiles.marketing) жили отдельно: подписался в футере — в профиле галочки нет.
  Теперь:
  - вошедший клиент подписался в футере → в профиле ставится галочка (и в листе клиентов «Рассылка: да»);
  - уже подписанные раньше (по аккаунту или email) → галочка ставится один раз сейчас;
  - pn_my_newsletter() отвечает по галочке профиля: сняли её — футер снова предлагает подписку.

  Данные не удаляются. Гости не затрагиваются. Запустите целиком в SQL Editor. Можно запускать повторно.
*/

-- 1) Подписка из футера → галочка в профиле
create or replace function public.pn_newsletter_to_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is not null then
    update public.profiles set marketing = true
     where id = new.user_id and marketing is distinct from true;
  end if;
  return new;
exception when others then
  return new;  -- подписка важнее: ошибка здесь её не отменяет
end;
$$;
revoke execute on function public.pn_newsletter_to_profile() from public, anon, authenticated;

drop trigger if exists pn_newsletter_profile on public.pn_newsletter;
create trigger pn_newsletter_profile
  after insert on public.pn_newsletter
  for each row execute function public.pn_newsletter_to_profile();

-- 2) Уже подписанные — один раз
update public.profiles p
   set marketing = true
 where p.marketing is distinct from true
   and exists (
     select 1 from public.pn_newsletter n
      where n.user_id = p.id
         or (nullif(p.email, '') is not null and lower(n.email) = lower(p.email))
         or lower(n.email) = (select lower(nullif(u.email, '')) from auth.users u where u.id = p.id)
   );

-- 3) «Подписан ли я» — по галочке профиля
create or replace function public.pn_my_newsletter()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((select p.marketing from public.profiles p where p.id = auth.uid()), false);
$$;
revoke execute on function public.pn_my_newsletter() from public, anon;
grant execute on function public.pn_my_newsletter() to authenticated;
