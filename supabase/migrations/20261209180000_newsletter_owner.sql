/*
  Pelta Nera — подписка на новости: видно, подписан ли вошедший клиент (09.12.2026).

  - pn_newsletter.user_id: кто подписался (ставит база — auth.uid(), подставить чужой нельзя).
    Для гостей — пусто. Старые подписки не меняются.
  - pn_my_newsletter(): вошедший клиент узнаёт, подписан ли он (по своему аккаунту или по email профиля).
    Чужие email проверить нельзя.

  Данные не удаляются. Запустите целиком в SQL Editor. Можно запускать повторно.
*/
alter table public.pn_newsletter
  add column if not exists user_id uuid references auth.users(id) on delete set null;
create index if not exists pn_newsletter_user_idx on public.pn_newsletter (user_id) where user_id is not null;

-- force_own_user_id() уже есть (заказы, сообщения): new.user_id := auth.uid()
drop trigger if exists newsletter_own_user on public.pn_newsletter;
create trigger newsletter_own_user before insert on public.pn_newsletter
  for each row execute function public.force_own_user_id();

create or replace function public.pn_my_newsletter()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.pn_newsletter n
     where n.user_id = auth.uid()
        or lower(n.email) = (select lower(nullif(p.email, '')) from public.profiles p where p.id = auth.uid())
        or lower(n.email) = (select lower(nullif(u.email, '')) from auth.users u where u.id = auth.uid())
  );
$$;
revoke execute on function public.pn_my_newsletter() from public, anon;
grant execute on function public.pn_my_newsletter() to authenticated;
