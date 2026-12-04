/*
  Pelta Nera — 6 новых кардхолдеров (01.12.2026). Цены примерные — меняйте здесь и в src/lib/products.ts.
  Запустите целиком: SQL Editor → New query → вставить → Run. Можно запускать повторно.
  Без этих строк товары видны на сайте, но заказ на них база не примет.
*/
insert into public.pn_products (id, price) values
  ('ch-04', 650000),  -- Firuza
  ('ch-05', 690000),  -- Indigo
  ('ch-06', 590000),  -- Pure H
  ('ch-07', 690000),  -- Nera Blu
  ('ch-08', 650000),  -- Paxta
  ('ch-09', 710000)   -- Vintage Denim
on conflict (id) do nothing;
