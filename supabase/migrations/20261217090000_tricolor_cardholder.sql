/*
  Pelta Nera — новый кардхолдер Tricolór (ch-10), 666 000 сум (17.12.2026).
  Название, описание и фото — в src/lib/products.ts; здесь цена, по которой база принимает заказы.
  Запустите целиком: SQL Editor → New query → вставить → Run. Можно запускать повторно.
  Без этой строки товар виден на сайте, но заказ на него база не примет.
*/
insert into public.pn_products (id, price) values
  ('ch-10', 666000)   -- Tricolór
on conflict (id) do update set price = excluded.price;

update public.pn_products set active = true where id = 'ch-10';

select id, price, active from public.pn_products where id = 'ch-10';
