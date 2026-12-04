/*
  Pelta Nera — варианты изделий (04.12.2026): Pure H без росписи — 555 000 сум (Paint H с росписью — 666 000).
  Запустите целиком: SQL Editor → New query → вставить → Run. Можно запускать повторно.
*/
update public.pn_products set price = 555000 where id = 'ch-06';
update public.pn_products set active = true where id in ('ch-04', 'ch-05', 'ch-06', 'ch-07', 'ch-08', 'ch-09');
