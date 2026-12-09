/*
  Pelta Nera — новые названия и цены кардхолдеров (09.12.2026).
  Названия и описания — в src/lib/products.ts; здесь только цены, по которым база принимает заказы.
  Запустите целиком: SQL Editor → New query → вставить → Run. Можно запускать повторно.
  Данные не удаляются: меняется только поле price у восьми товаров.
*/
update public.pn_products as p
set price = v.price
from (values
  ('ch-01', 777000),  -- Denimé
  ('ch-09', 707000),  -- Venitagé
  ('ch-03', 666000),  -- Pinturá
  ('ch-06', 555000),  -- Accentó
  ('ch-04', 777777),  -- Tiffaniá
  ('ch-07', 888000),  -- Principá
  ('ch-08', 666000),  -- Atrevidó
  ('ch-05', 777000)   -- Indigo
) as v(id, price)
where p.id = v.id;

select id, price, active from public.pn_products where id like 'ch-%' order by id;
