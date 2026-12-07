/**
 * Google Analytics 4.
 *
 * ID потока (G-XXXXXXXXXX) — ниже. Счётчик загружается только у посетителей, которые нажали
 * «Разрешить все» в окне cookies. Адреса Google автоматически добавляются в правила безопасности
 * (scripts/security.ts). Просмотры страниц отправляем сами при каждом переходе по сайту;
 * поэтому в GA4 → Потоки данных → Расширенная статистика выключен пункт «Изменения страницы
 * на основе событий в истории браузера» (иначе просмотры считались бы дважды). Админка не считается.
 */
export const GA4_ID = 'G-Z79ED9N79L';
/** Числовой идентификатор ресурса GA4 (для API в админке; подставляется в «Подключения») */
export const GA4_PROPERTY_ID = '567760103';

type Gtag = (...args: unknown[]) => void;

const isAdminPath = (p: string) => /^\/((ru|uz)\/)?admin(\/|$)/i.test(p);
let lastPath = '';

export function loadGa4(id = GA4_ID) {
  if (!/^G-[A-Z0-9]+$/.test(id)) return;
  const w = window as unknown as { dataLayer?: unknown[]; gtag?: Gtag };
  if (w.gtag) return;
  w.dataLayer = w.dataLayer || [];
  w.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments);
  };
  w.gtag('js', new Date());
  w.gtag('config', id, { send_page_view: false });
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(s);
}

/** Просмотр страницы в GA4 (вызывается при каждом переходе по сайту) */
export function gaPageView(path: string, id = GA4_ID) {
  const w = window as unknown as { gtag?: Gtag };
  if (!w.gtag || !/^G-[A-Z0-9]+$/.test(id) || isAdminPath(path) || path === lastPath) return;
  lastPath = path;
  // Заголовок страницы обновляется чуть позже перехода
  setTimeout(
    () =>
      w.gtag!('event', 'page_view', {
        page_location: location.origin + path + location.search,
        page_path: path,
        page_title: document.title,
      }),
    150
  );
}
