/*
  Pelta Nera — Principá (ch-07) sold out (12.12.2026).
  Товар остаётся в каталоге с пометкой Sold out (в коде сайта soldOut: true),
  а база перестаёт принимать на него заказы (pn_create_order берёт только active).
  Вернуть в продажу: active = true здесь и убрать soldOut в src/lib/products.ts.
  Данные не удаляются. Можно запускать повторно.
*/
update public.pn_products set active = false where id = 'ch-07' and active;

select id, price, active from public.pn_products where id = 'ch-07';
