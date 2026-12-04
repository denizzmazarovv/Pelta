/*
  Pelta Nera — товары без фото сняты с продажи (04.12.2026). Строки остаются: вернуть — active = true.
*/
update public.pn_products set active = false where id in ('ch-02', 'kc-01', 'bag-01', 'bag-02', 'belt-01', 'belt-02');
