import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config';

/**
 * Свой мониторинг «Пользователи онлайн» (раздел в /admin).
 *
 * Работает только у посетителей, которые нажали «Разрешить все» в окне cookies.
 * Браузер раз в 30 секунд сообщает базе «я здесь» (heartbeat): анонимный ID браузера
 * (случайный, хранится в localStorage — общий для всех вкладок, поэтому посетитель не
 * дублируется), ID вкладки (только в памяти), текущую страницу, тип устройства, браузер,
 * источник перехода (только домен). IP, имена и номера не отправляются.
 *
 * - Открыта страница — сигнал view (в историю переходов).
 * - Вкладка скрыта — сигналы реже (раз в 60 секунд), база считает её «фоновой».
 * - Вкладку закрыли — сигнал leave (fetch keepalive), посетитель сразу пропадает из списка.
 * - Пропал интернет или браузер «уснул» — сигналы перестают приходить, и через 75–150 секунд
 *   база сама перестаёт считать его онлайн.
 */

const BEAT_VISIBLE_MS = 30_000;
const BEAT_HIDDEN_MS = 60_000;
const ACTIVE_WINDOW_MS = 60_000;
const VID_KEY = 'pn_vid';

type Kind = 'view' | 'focus' | 'beat' | 'leave';

/** Админку не считаем */
const isAdminPath = (p: string) => /^\/((ru|uz)\/)?admin(\/|$)/i.test(p);

let running = false;
let visitor = '';
const tab = randomId();
let path = '/';
let lastInteraction = Date.now();
let lastBeat = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let firstView = true;

function randomId(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
}

function visitorId(): string {
  try {
    let v = localStorage.getItem(VID_KEY);
    if (!v || !/^[0-9a-f-]{36}$/i.test(v)) {
      v = crypto.randomUUID();
      localStorage.setItem(VID_KEY, v);
    }
    return v;
  } catch {
    return crypto.randomUUID();
  }
}

function device(): string {
  const ua = navigator.userAgent;
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) return 'mobile';
  return 'desktop';
}

function browser(): string {
  const ua = navigator.userAgent;
  if (/Telegram/i.test(ua) || (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData)
    return 'Telegram';
  if (/YaBrowser/i.test(ua)) return 'Yandex';
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung';
  if (/Firefox|FxiOS/i.test(ua)) return 'Firefox';
  if (/Chrome|CriOS/i.test(ua)) return 'Chrome';
  if (/Safari/i.test(ua)) return 'Safari';
  return 'Другой';
}

function os(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return '';
}

/** Откуда пришли: только домен чужого сайта (без полного адреса) */
function referrerHost(): string {
  try {
    if (!document.referrer) return '';
    const u = new URL(document.referrer);
    return u.host === location.host ? '' : u.host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function utmSource(): string {
  try {
    return (new URLSearchParams(location.search).get('utm_source') || '').slice(0, 60);
  } catch {
    return '';
  }
}

function send(kind: Kind) {
  if (!running || !SUPABASE_URL || !SUPABASE_ANON_KEY) return;
  if (kind !== 'leave' && isAdminPath(path)) return;
  const p: Record<string, unknown> = {
    visitor,
    tab,
    kind,
    path,
    title: document.title.slice(0, 200),
    hidden: document.visibilityState === 'hidden',
    active: Date.now() - lastInteraction < ACTIVE_WINDOW_MS && document.visibilityState === 'visible',
  };
  if (kind === 'view' && firstView) {
    Object.assign(p, {
      device: device(),
      browser: browser(),
      os: os(),
      ref: referrerHost(),
      src: utmSource(),
      lang: (document.documentElement.lang || '').slice(0, 5),
    });
    firstView = false;
  }
  lastBeat = Date.now();
  fetch(`${SUPABASE_URL}/rest/v1/rpc/pn_live_ping`, {
    method: 'POST',
    keepalive: kind === 'leave',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({ p }),
  }).catch(() => {
    /* нет сети — следующий сигнал попробует снова */
  });
}

function tick() {
  const interval = document.visibilityState === 'hidden' ? BEAT_HIDDEN_MS : BEAT_VISIBLE_MS;
  if (Date.now() - lastBeat >= interval - 1000) send('beat');
}

const onInteract = () => {
  lastInteraction = Date.now();
};
const onVisibility = () => {
  if (document.visibilityState === 'visible') {
    lastInteraction = Date.now();
    send('focus');
  } else send('beat');
};
const onPageHide = () => send('leave');
const onOnline = () => send('focus');

/** Включить (после согласия) */
export function startLiveTracker(currentPath: string) {
  if (running || typeof window === 'undefined' || !('crypto' in window)) return;
  running = true;
  visitor = visitorId();
  path = currentPath;
  ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((e) =>
    window.addEventListener(e, onInteract, { passive: true, capture: true })
  );
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('online', onOnline);
  timer = setInterval(tick, 10_000);
  setTimeout(() => send('view'), 150);
}

/** Новая страница внутри сайта */
export function liveTrackView(newPath: string) {
  if (!running || newPath === path) return;
  const wasAdmin = isAdminPath(path);
  path = newPath;
  if (isAdminPath(newPath)) {
    if (!wasAdmin) {
      path = '/';
      send('leave');
      path = newPath;
    }
    return;
  }
  // Заголовок страницы обновляется чуть позже перехода
  setTimeout(() => send('view'), 150);
}

/** Выключить (посетитель отозвал согласие) */
export function stopLiveTracker() {
  if (!running) return;
  send('leave');
  running = false;
  if (timer) clearInterval(timer);
  timer = null;
  ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((e) =>
    window.removeEventListener(e, onInteract, { capture: true })
  );
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('pagehide', onPageHide);
  window.removeEventListener('online', onOnline);
}
