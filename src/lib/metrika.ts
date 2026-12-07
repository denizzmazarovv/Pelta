/**
 * Яндекс Метрика — счётчик посещаемости, карта кликов, скроллинга, ссылок и Вебвизор.
 *
 * Номер счётчика — ниже (METRIKA_ID). Счётчик загружается только у посетителей, которые
 * нажали «Разрешить все» в окне cookies. Адреса Метрики автоматически добавляются в правила
 * безопасности (scripts/security.ts). Админка /admin в Метрику не отправляется.
 */
export const METRIKA_ID = '114925519';

type Ym = ((id: number, method: string, ...args: unknown[]) => void) & { a?: unknown[]; l?: number };

const isAdminPath = (p: string) => /^\/((ru|uz)\/)?admin(\/|$)/i.test(p);
let loaded = false;
let lastUrl = '';

export function loadMetrika(id = METRIKA_ID) {
  if (!/^\d+$/.test(id) || loaded) return;
  loaded = true;
  const w = window as unknown as { ym?: Ym };
  if (!w.ym) {
    const ym = function (...args: unknown[]) {
      (ym.a = ym.a || []).push(args);
    } as unknown as Ym;
    ym.l = Date.now();
    w.ym = ym;
  }
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://mc.yandex.ru/metrika/tag.js?id=${id}`;
  document.head.appendChild(s);
  // defer: true — просмотры отправляем сами при каждом переходе (сайт без перезагрузки страниц)
  w.ym!(Number(id), 'init', {
    defer: true,
    clickmap: true,
    trackLinks: true,
    accurateTrackBounce: true,
    webvisor: true,
  });
}

/** Просмотр страницы (вызывается при каждом переходе по сайту) */
export function metrikaHit(path: string, id = METRIKA_ID) {
  const w = window as unknown as { ym?: Ym };
  if (!loaded || !w.ym || !/^\d+$/.test(id) || isAdminPath(path)) return;
  const url = location.origin + path + location.search;
  if (url === lastUrl) return;
  const referer = lastUrl || document.referrer;
  lastUrl = url;
  // Заголовок страницы обновляется чуть позже перехода
  setTimeout(() => w.ym!(Number(id), 'hit', url, { title: document.title, referer }), 150);
}
