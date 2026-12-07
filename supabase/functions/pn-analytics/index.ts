/**
 * Pelta Nera — аналитика для админки (/admin): Google Analytics 4, Яндекс Метрика, Google Таблица,
 * ежедневный отчёт в Telegram.
 *
 * Сайт → POST { action, ... } с токеном входа администратора (проверяется: вход + таблица pn_admins).
 *   status                         — подключения и настройки, без токенов
 *   oauth_start { provider }       — адрес входа Google / Яндекса (OAuth 2.0); provider: google | yandex | sheets
 *   set_resource { provider, id }  — GA4 Property ID / номер счётчика Метрики
 *   check { provider }             — проверить доступ к API
 *   disconnect { provider }        — отозвать и удалить токены
 *   ga_report { from, to }         — GA4 Data API: период и предыдущий период такой же длины
 *   ga_realtime                    — GA4 Realtime API: активные за 5 и 30 минут, страницы, события, устройства, страны
 *   ym_report { from, to }         — API отчётов Метрики: период и предыдущий период, цели
 *   sheets_settings { ... }        — периодичность, период отчёта, Telegram
 *   sheets_create { folder_name? } — создать Google Таблицу (если её ещё нет)
 *   sheets_sync { kind }           — обновить таблицу сейчас: live | reports | full
 *   sheets_unlink                  — забыть таблицу (сам файл остаётся в Google Диске)
 *   sheets_log                     — журнал синхронизаций
 *   tg_test                        — отправить отчёт за сегодня в Telegram сейчас
 * Google / Яндекс → GET /pn-analytics/oauth/google|yandex?code&state — возврат после входа.
 * Расписание (pg_cron) → POST /pn-analytics/cron { task: tick | telegram } с заголовком x-pn-cron.
 *
 * Квоты: отчёты кэшируются (10 минут, реальное время — 45 секунд); GA4 возвращает остаток квоты,
 * при малом остатке автоматическое обновление пропускает GA4. Повторы при 429/5xx — до 3 раз.
 *
 * Секреты (Edge Functions → Secrets): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, YANDEX_CLIENT_ID,
 * YANDEX_CLIENT_SECRET; необязательно ANALYTICS_SECRET (иначе ключ шифрования — SUPABASE_SERVICE_ROLE_KEY),
 * SITE_URL. Функция развёрнута с выключенной проверкой JWT (verify_jwt = false): возврат из OAuth и
 * вызовы по расписанию приходят без токена Supabase; все запросы функция проверяет сама.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

type Provider = 'google' | 'yandex' | 'sheets';
type Row = { name: string; value: number };
type Tokens = { access_token: string; refresh_token?: string; expires_at: number };
type Json = Record<string, unknown>;

const env = (k: string) => Deno.env.get(k) ?? '';
const SITE = () => (env('SITE_URL') || 'https://peltanera.com').replace(/\/+$/, '');
const BASE = () => `${env('SUPABASE_URL').replace(/\/+$/, '')}/functions/v1/pn-analytics`;
/** Google Analytics и Google Таблицы используют одно OAuth-приложение и один адрес возврата */
const cred = (p: Provider): 'google' | 'yandex' => (p === 'yandex' ? 'yandex' : 'google');
const redirectUri = (p: Provider) => `${BASE()}/oauth/${cred(p)}`;
const db = () => createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const TZ = 'Asia/Tashkent';

const ALLOWED_ORIGINS = [/^https:\/\/peltanera\.com$/, /^https:\/\/www\.peltanera\.com$/, /^http:\/\/localhost:\d+$/];
function cors(origin: string | null) {
  const ok = origin && ALLOWED_ORIGINS.some((r) => r.test(origin));
  return {
    'Access-Control-Allow-Origin': ok ? origin! : 'https://peltanera.com',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch с повторами при 429 и 5xx (до 3 попыток: через 1 и 3 секунды) */
async function fetchRetry(url: string | URL, init: RequestInit = {}): Promise<Response> {
  let last: Response | null = null;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, init);
      if (res.status !== 429 && res.status < 500) return res;
      last = res;
    } catch (e) {
      if (i === 2) throw e;
    }
    await sleep(i === 0 ? 1000 : 3000);
  }
  return last!;
}

// ---------- даты (Ташкент) ----------
const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** Сегодняшняя дата в Ташкенте, YYYY-MM-DD */
const todayTz = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const hourTz = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(new Date()));
const ruDate = (s: string) => `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
/** Админка не входит в отчёты о страницах (в любом регистре) */
const isAdminPath = (p: string) => /^\/((ru|uz)\/)?admin(\/|\?|$)/i.test(p || '');

type Period = { from: string; to: string; prevFrom: string; prevTo: string; days: number };

/** Период и предыдущий период такой же длины. Принимает { from, to } или { range: today|7d|28d|90d } */
function period(body: Json): Period {
  const today = todayTz();
  let from: string;
  let to: string;
  if (isDate(body.from) && isDate(body.to)) {
    from = body.from;
    to = body.to;
  } else {
    const n = { today: 1, '7d': 7, '28d': 28, '30d': 30, '90d': 90 }[String(body.range || '7d')] ?? 7;
    to = today;
    from = addDays(today, -(n - 1));
  }
  if (from > to) [from, to] = [to, from];
  if (to > today) to = today;
  if (from < '2020-01-01') from = '2020-01-01';
  const days = daysBetween(from, to) + 1;
  if (days > 400) throw new HttpError(400, 'Период не может быть длиннее 400 дней');
  return { from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), days };
}

// ---------- шифрование и подпись ----------
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function keys() {
  // Свой ключ ANALYTICS_SECRET (если задан) или служебный ключ проекта — он и так есть только на сервере
  const secret = env('ANALYTICS_SECRET') || env('SUPABASE_SERVICE_ROLE_KEY');
  if (secret.length < 32) throw new HttpError(500, 'На сервере нет ключа шифрования (ANALYTICS_SECRET)');
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('pn-analytics-enc:' + secret)));
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const hmac = await crypto.subtle.importKey('raw', enc.encode('pn-analytics-state:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return { aes, hmac };
}

async function encrypt(data: unknown): Promise<string> {
  const { aes } = await keys();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, enc.encode(JSON.stringify(data))));
  return `${b64u(iv)}.${b64u(ct)}`;
}

async function decrypt<T>(s: string): Promise<T> {
  const { aes } = await keys();
  const [iv, ct] = s.split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, aes, unb64u(ct));
  return JSON.parse(dec.decode(pt));
}

async function signState(payload: Json): Promise<string> {
  const { hmac } = await keys();
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmac, enc.encode(body)));
  return `${body}.${b64u(sig)}`;
}

async function readState(state: string): Promise<{ p: Provider; u: string; r: string; e: number; f?: string }> {
  const { hmac } = await keys();
  const [body, sig] = (state || '').split('.');
  if (!body || !sig || !(await crypto.subtle.verify('HMAC', hmac, unb64u(sig), enc.encode(body)))) throw new Error('неверная подпись');
  const st = JSON.parse(dec.decode(unb64u(body)));
  if (Date.now() > st.e) throw new Error('ссылка устарела, попробуйте ещё раз');
  return st;
}

/** Сравнение строк за постоянное время (ключ вызова по расписанию) */
function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

// ---------- провайдеры ----------
const CONFIG = {
  google: {
    id: () => env('GOOGLE_CLIENT_ID').trim(),
    secret: () => env('GOOGLE_CLIENT_SECRET').trim(),
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
  },
  yandex: {
    id: () => env('YANDEX_CLIENT_ID').trim(),
    secret: () => env('YANDEX_CLIENT_SECRET').trim(),
    authUrl: 'https://oauth.yandex.uz/authorize',
    tokenUrl: 'https://oauth.yandex.ru/token',
  },
} as const;
/** Минимальные разрешения: GA — только чтение; Таблицы — только файлы, созданные этим приложением */
const SCOPE: Record<Provider, string> = {
  google: 'openid email https://www.googleapis.com/auth/analytics.readonly',
  sheets: 'openid email https://www.googleapis.com/auth/drive.file',
  yandex: '',
};
const TITLE: Record<Provider, string> = { google: 'Google Analytics 4', yandex: 'Яндекс Метрика', sheets: 'Google Таблицы' };

const configured = (p: Provider) => !!CONFIG[cred(p)].id() && !!CONFIG[cred(p)].secret();

async function tokenRequest(p: Provider, params: Record<string, string>): Promise<Tokens & { id_token?: string }> {
  const c = CONFIG[cred(p)];
  const res = await fetchRetry(c.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: c.id(), client_secret: c.secret() }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(j.error_description || j.error || `ошибка ${res.status}`);
  return {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (Number(j.expires_in) || 3600) * 1000,
    id_token: j.id_token,
  };
}

type ConnRow = {
  provider: Provider;
  resource_id: string | null;
  account: string | null;
  tokens_enc: string | null;
  token_expires_at: string | null;
  connected_at: string | null;
  connected_by: string | null;
  checked_at: string | null;
  check_ok: boolean | null;
  check_message: string | null;
};

async function getConn(p: Provider): Promise<ConnRow | null> {
  const { data } = await db().from('pn_analytics_connections').select('*').eq('provider', p).maybeSingle();
  return data as ConnRow | null;
}

async function saveConn(p: Provider, patch: Partial<ConnRow>) {
  const { error } = await db()
    .from('pn_analytics_connections')
    .upsert({ provider: p, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'provider' });
  if (error) throw new HttpError(500, error.message);
}

const publicConn = (c: ConnRow | null) => ({
  connected: !!c?.tokens_enc,
  account: c?.account ?? null,
  resource_id: c?.resource_id ?? null,
  connected_at: c?.connected_at ?? null,
  checked_at: c?.checked_at ?? null,
  check_ok: c?.check_ok ?? null,
  check_message: c?.check_message ?? null,
});

const NOT_CONNECTED: Record<Provider, string> = {
  google: 'Google Analytics не подключён',
  yandex: 'Яндекс Метрика не подключена',
  sheets: 'Google Таблицы не подключены',
};

/** Действующий токен доступа (обновляется сам, когда истекает) */
async function accessToken(p: Provider): Promise<{ token: string; conn: ConnRow }> {
  const conn = await getConn(p);
  if (!conn?.tokens_enc) throw new HttpError(409, NOT_CONNECTED[p]);
  let t: Tokens;
  try {
    t = await decrypt<Tokens>(conn.tokens_enc);
  } catch {
    throw new HttpError(409, 'Ключ шифрования на сервере изменился — переподключите аккаунт');
  }
  if (t.expires_at - Date.now() < 60_000) {
    if (!t.refresh_token) throw new HttpError(409, `${TITLE[p]}: срок доступа истёк — переподключите аккаунт`);
    try {
      const n = await tokenRequest(p, { grant_type: 'refresh_token', refresh_token: t.refresh_token });
      t = { access_token: n.access_token, refresh_token: n.refresh_token || t.refresh_token, expires_at: n.expires_at };
      await saveConn(p, { tokens_enc: await encrypt(t), token_expires_at: new Date(t.expires_at).toISOString() });
    } catch (e) {
      await saveConn(p, { check_ok: false, check_message: `Не удалось обновить доступ: ${(e as Error).message}`, checked_at: new Date().toISOString() });
      throw new HttpError(409, `${TITLE[p]}: доступ отозван или истёк — переподключите аккаунт`);
    }
  }
  return { token: t.access_token, conn };
}

// ---------- кэш ----------
async function cached<T extends object>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T & { cached: boolean; fetched_at: string }> {
  const { data } = await db().from('pn_analytics_cache').select('data, fetched_at').eq('key', key).maybeSingle();
  if (data && Date.now() - new Date(data.fetched_at).getTime() < ttlMs) return { ...(data.data as T), cached: true, fetched_at: data.fetched_at };
  const fresh = await load();
  const fetched_at = new Date().toISOString();
  await db().from('pn_analytics_cache').upsert({ key, data: fresh, fetched_at });
  return { ...fresh, cached: false, fetched_at };
}

async function clearCache(prefix: string) {
  await db().from('pn_analytics_cache').delete().like('key', `${prefix}%`);
}

// ---------- Google Analytics 4 ----------
let gaQuotaLeft: number | null = null;

async function ga(path: string, body: unknown) {
  const { token, conn } = await accessToken('google');
  if (!conn.resource_id) throw new HttpError(409, 'Укажите GA4 Property ID');
  const res = await fetchRetry(`https://analyticsdata.googleapis.com/v1beta/properties/${conn.resource_id}:${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = j?.error?.message || `ошибка ${res.status}`;
    if (res.status === 429) throw new HttpError(429, 'Квота Google Analytics API исчерпана — попробуйте через час');
    if (res.status === 403) throw new HttpError(403, `Нет доступа к ресурсу GA4 ${conn.resource_id}: ${m}`);
    throw new HttpError(502, `Google Analytics: ${m}`);
  }
  // Остаток квоты (токенов в час) — чтобы автообновление не исчерпало её
  const reports = (j.reports ?? [j]) as { propertyQuota?: { tokensPerHour?: { remaining?: number } } }[];
  for (const r of reports) {
    const left = r.propertyQuota?.tokensPerHour?.remaining;
    if (typeof left === 'number') gaQuotaLeft = gaQuotaLeft == null ? left : Math.min(gaQuotaLeft, left);
  }
  return j;
}

type GaResp = { rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[] };
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const gaRows = (r: GaResp, metric = 0): Row[] =>
  (r.rows ?? []).map((x) => ({ name: x.dimensionValues?.[0]?.value ?? '', value: num(x.metricValues[metric]?.value) }));
const gaDate = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

const TOTAL_METRICS = [
  'activeUsers',
  'totalUsers',
  'newUsers',
  'sessions',
  'screenPageViews',
  'engagementRate',
  'userEngagementDuration',
  'keyEvents',
  'sessionKeyEventRate',
  'eventCount',
] as const;
type GaTotals = {
  activeUsers: number;
  totalUsers: number;
  newUsers: number;
  returningUsers: number;
  sessions: number;
  screenPageViews: number;
  engagementRate: number;
  avgEngagementTime: number;
  keyEvents: number;
  sessionKeyEventRate: number;
  eventCount: number;
};

function gaReq(p: Period, dims: string[], metrics: string[], limit = 10, extra: Json = {}) {
  return {
    dateRanges: [{ startDate: p.from, endDate: p.to }],
    dimensions: dims.map((name) => ({ name })),
    metrics: metrics.map((name) => ({ name })),
    orderBys: [{ metric: { metricName: metrics[0] }, desc: true }],
    limit: String(limit),
    returnPropertyQuota: true,
    ...extra,
  };
}

/** Полный отчёт GA4 за период + итоги предыдущего периода */
async function gaFull(p: Period) {
  const cur = { startDate: p.from, endDate: p.to, name: 'cur' };
  const prev = { startDate: p.prevFrom, endDate: p.prevTo, name: 'prev' };
  const byDate = { orderBys: [{ dimension: { dimensionName: 'date' } }] };
  const [a, b, c] = await Promise.all([
    ga('batchRunReports', {
      requests: [
        { dateRanges: [cur, prev], metrics: TOTAL_METRICS.map((name) => ({ name })), returnPropertyQuota: true },
        gaReq(p, ['sessionDefaultChannelGroup'], ['sessions', 'activeUsers', 'keyEvents'], 25),
        gaReq(p, ['sessionSource'], ['sessions'], 15),
        gaReq(p, ['country'], ['activeUsers', 'sessions'], 25),
        gaReq(p, ['city'], ['activeUsers', 'sessions'], 25),
      ],
    }),
    ga('batchRunReports', {
      requests: [
        gaReq(p, ['deviceCategory'], ['activeUsers', 'sessions']),
        gaReq(p, ['pagePath', 'pageTitle'], ['screenPageViews', 'activeUsers', 'userEngagementDuration', 'keyEvents'], 60),
        gaReq(p, ['landingPagePlusQueryString'], ['sessions', 'keyEvents'], 25),
        gaReq(p, ['eventName'], ['eventCount'], 20),
        gaReq(p, ['eventName'], ['keyEvents'], 20, {
          metricFilter: { filter: { fieldName: 'keyEvents', numericFilter: { operation: 'GREATER_THAN', value: { int64Value: '0' } } } },
        }),
      ],
    }),
    ga('batchRunReports', {
      requests: [
        gaReq(p, ['date'], ['activeUsers', 'newUsers', 'sessions', 'screenPageViews', 'engagementRate', 'userEngagementDuration', 'keyEvents', 'sessionKeyEventRate'], 1000, byDate),
        gaReq(p, ['date', 'newVsReturning'], ['activeUsers'], 2000, byDate),
        gaReq(p, ['hour'], ['activeUsers', 'sessions'], 24, { orderBys: [{ dimension: { dimensionName: 'hour' } }] }),
        gaReq(p, ['date', 'sessionDefaultChannelGroup'], ['sessions'], 10000, byDate),
        { dateRanges: [cur, prev], dimensions: [{ name: 'newVsReturning' }], metrics: [{ name: 'activeUsers' }], returnPropertyQuota: true },
      ],
    }),
  ]);
  const [tot, channels, sources, countries, cities] = a.reports as GaResp[];
  const [devices, pages, landing, events, keyEvents] = b.reports as GaResp[];
  const [daily, nvr, hours, dailyCh, nvrTot] = c.reports as GaResp[];

  const totalsOf = (range: string): GaTotals => {
    const row = (tot.rows ?? []).find((r) => r.dimensionValues?.[0]?.value === range) ?? (tot.rows ?? [])[range === 'cur' ? 0 : 1];
    const m = (i: number) => num(row?.metricValues[i]?.value);
    const active = m(0);
    return {
      activeUsers: active,
      totalUsers: m(1),
      newUsers: m(2),
      returningUsers: 0,
      sessions: m(3),
      screenPageViews: m(4),
      engagementRate: m(5),
      avgEngagementTime: active ? m(6) / active : 0,
      keyEvents: m(7),
      sessionKeyEventRate: m(8),
      eventCount: m(9),
    };
  };
  const totals = { cur: totalsOf('cur'), prev: totalsOf('prev') };

  // Возвращающиеся по дням (GA4 newVsReturning)
  const ret = new Map<string, number>();
  const newBy = new Map<string, number>();
  for (const r of nvr.rows ?? []) {
    const d = gaDate(r.dimensionValues?.[0]?.value ?? '');
    const kind = r.dimensionValues?.[1]?.value;
    const v = num(r.metricValues[0]?.value);
    if (kind === 'returning') ret.set(d, (ret.get(d) ?? 0) + v);
    if (kind === 'new') newBy.set(d, (newBy.get(d) ?? 0) + v);
  }
  for (const r of nvrTot.rows ?? []) {
    if (r.dimensionValues?.[0]?.value !== 'returning') continue;
    const range = r.dimensionValues?.[1]?.value === 'prev' ? 'prev' : 'cur';
    totals[range].returningUsers = num(r.metricValues[0]?.value);
  }

  // Страницы: один путь — одна строка (заголовок — самый частый)
  const pageMap = new Map<string, { name: string; title: string; value: number; users: number; engagement: number; keyEvents: number }>();
  for (const r of pages.rows ?? []) {
    const path = r.dimensionValues?.[0]?.value ?? '';
    if (isAdminPath(path)) continue;
    const title = r.dimensionValues?.[1]?.value ?? '';
    const m = (i: number) => num(r.metricValues[i]?.value);
    const e = pageMap.get(path);
    if (e) {
      e.value += m(0);
      e.users += m(1);
      e.engagement += m(2);
      e.keyEvents += m(3);
    } else pageMap.set(path, { name: path, title, value: m(0), users: m(1), engagement: m(2), keyEvents: m(3) });
  }

  return {
    period: p,
    totals,
    channels: (channels.rows ?? []).map((r) => ({
      name: r.dimensionValues?.[0]?.value ?? '',
      value: num(r.metricValues[0]?.value),
      users: num(r.metricValues[1]?.value),
      keyEvents: num(r.metricValues[2]?.value),
    })),
    sources: gaRows(sources),
    countries: (countries.rows ?? []).map((r) => ({ name: r.dimensionValues?.[0]?.value ?? '', value: num(r.metricValues[0]?.value), sessions: num(r.metricValues[1]?.value) })),
    cities: (cities.rows ?? []).map((r) => ({ name: r.dimensionValues?.[0]?.value ?? '', value: num(r.metricValues[0]?.value), sessions: num(r.metricValues[1]?.value) })),
    devices: (devices.rows ?? []).map((r) => ({ name: r.dimensionValues?.[0]?.value ?? '', value: num(r.metricValues[0]?.value), sessions: num(r.metricValues[1]?.value) })),
    pages: [...pageMap.values()]
      .map((x) => ({ ...x, engagement: x.users ? x.engagement / x.users : 0 }))
      .sort((x, y) => y.value - x.value)
      .slice(0, 50),
    landing: (landing.rows ?? []).map((r) => ({ name: r.dimensionValues?.[0]?.value ?? '', value: num(r.metricValues[0]?.value), keyEvents: num(r.metricValues[1]?.value) })).filter((r) => !isAdminPath(r.name)),
    events: gaRows(events),
    keyEvents: gaRows(keyEvents),
    daily: (daily.rows ?? []).map((r) => {
      const d = gaDate(r.dimensionValues?.[0]?.value ?? '');
      const m = (i: number) => num(r.metricValues[i]?.value);
      return {
        date: d,
        users: m(0),
        newUsers: newBy.get(d) ?? m(1),
        returning: ret.get(d) ?? 0,
        sessions: m(2),
        views: m(3),
        engagementRate: m(4),
        avgEngagement: m(0) ? m(5) / m(0) : 0,
        keyEvents: m(6),
        convRate: m(7),
      };
    }),
    hours: (hours.rows ?? []).map((r) => ({ name: String(Number(r.dimensionValues?.[0]?.value ?? 0)), value: num(r.metricValues[0]?.value) })),
    dailyChannels: (dailyCh.rows ?? []).map((r) => ({
      date: gaDate(r.dimensionValues?.[0]?.value ?? ''),
      channel: r.dimensionValues?.[1]?.value ?? '',
      sessions: num(r.metricValues[0]?.value),
    })),
    quota_left: gaQuotaLeft,
  };
}
type GaFull = Awaited<ReturnType<typeof gaFull>>;

async function gaRealtime() {
  const rt = (body: Json) => ga('runRealtimeReport', { ...body, returnPropertyQuota: true }) as Promise<GaResp>;
  const top = (dim: string, metric: string) =>
    rt({ dimensions: [{ name: dim }], metrics: [{ name: metric }], orderBys: [{ metric: { metricName: metric }, desc: true }], limit: '10' });
  const [m5, m30, pages, events, devices, countries] = await Promise.all([
    rt({ metrics: [{ name: 'activeUsers' }], minuteRanges: [{ startMinutesAgo: 4, endMinutesAgo: 0 }] }),
    rt({ metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }] }),
    top('unifiedScreenName', 'screenPageViews'),
    top('eventName', 'eventCount'),
    top('deviceCategory', 'activeUsers'),
    top('country', 'activeUsers'),
  ]);
  const v = (r: GaResp, i = 0) => num(r.rows?.[0]?.metricValues[i]?.value);
  return {
    users5: v(m5),
    users30: v(m30),
    views30: v(m30, 1),
    pages: gaRows(pages),
    events: gaRows(events),
    devices: gaRows(devices),
    countries: gaRows(countries),
  };
}
type GaRt = Awaited<ReturnType<typeof gaRealtime>>;

// ---------- Яндекс Метрика ----------
async function ym(path: string, params: Record<string, string> = {}) {
  const { token, conn } = await accessToken('yandex');
  if (!conn.resource_id) throw new HttpError(409, 'Укажите номер счётчика Метрики');
  const url = new URL(`https://api-metrika.yandex.net${path.replace('{id}', conn.resource_id)}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (path.startsWith('/stat/')) url.searchParams.set('ids', conn.resource_id);
  const res = await fetchRetry(url, { headers: { Authorization: `OAuth ${token}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = j?.message || j?.errors?.[0]?.message || `ошибка ${res.status}`;
    if (res.status === 429) throw new HttpError(429, 'Квота API Метрики исчерпана — попробуйте позже');
    if (res.status === 403) throw new HttpError(403, `Нет доступа к счётчику ${conn.resource_id}: ${m}`);
    throw new HttpError(502, `Яндекс Метрика: ${m}`);
  }
  return j;
}

type YmDim = { name: string; id?: string | number };
type YmResp = { data?: { dimensions: YmDim[]; metrics: number[] }[]; totals?: number[] };
const YM_TOTALS = [
  'ym:s:visits',
  'ym:s:users',
  'ym:s:pageviews',
  'ym:s:newUsers',
  'ym:s:bounceRate',
  'ym:s:avgVisitDurationSeconds',
  'ym:s:sumGoalReachesAny',
  'ym:s:anyGoalConversionRate',
];
type YmTotals = {
  visits: number;
  users: number;
  pageviews: number;
  newUsers: number;
  returningUsers: number;
  bounceRate: number;
  avgDuration: number;
  goalReaches: number;
  conversionRate: number;
};
const ymTotalsOf = (t: number[] = []): YmTotals => ({
  visits: num(t[0]),
  users: num(t[1]),
  pageviews: num(t[2]),
  newUsers: num(t[3]),
  returningUsers: Math.max(0, num(t[1]) - num(t[3])),
  bounceRate: num(t[4]),
  avgDuration: num(t[5]),
  goalReaches: num(t[6]),
  conversionRate: num(t[7]),
});

/** Полный отчёт Метрики за период + итоги предыдущего периода + цели */
async function ymFull(p: Period, pagesLimit = 60) {
  const base = (from: string, to: string) => ({ date1: from, date2: to, accuracy: 'full' });
  const q = (params: Record<string, string>) => ym('/stat/v1/data', params) as Promise<YmResp>;
  const top = (dim: string, metrics: string, limit = 25, extra: Record<string, string> = {}) =>
    q({ ...base(p.from, p.to), dimensions: dim, metrics, sort: `-${metrics.split(',')[0]}`, limit: String(limit), ...extra });

  const [cur, prev, daily, sources, dailySrc, pages, devices, countries, cities, hours, goalsList] = await Promise.all([
    q({ ...base(p.from, p.to), metrics: YM_TOTALS.join(',') }),
    q({ ...base(p.prevFrom, p.prevTo), metrics: YM_TOTALS.join(',') }),
    q({ ...base(p.from, p.to), dimensions: 'ym:s:date', metrics: YM_TOTALS.join(','), sort: 'ym:s:date', limit: '1000' }),
    top('ym:s:lastTrafficSource', 'ym:s:visits,ym:s:users,ym:s:sumGoalReachesAny', 30),
    q({ ...base(p.from, p.to), dimensions: 'ym:s:date,ym:s:lastTrafficSource', metrics: 'ym:s:visits', sort: 'ym:s:date', limit: '10000' }),
    top('ym:pv:URLPath', 'ym:pv:pageviews,ym:pv:users', pagesLimit),
    top('ym:s:deviceCategory', 'ym:s:visits,ym:s:users', 10),
    top('ym:s:regionCountry', 'ym:s:visits,ym:s:users', 25, { lang: 'en' }),
    top('ym:s:regionCity', 'ym:s:visits,ym:s:users', 25, { lang: 'en' }),
    q({ ...base(p.from, p.to), dimensions: 'ym:s:hour', metrics: 'ym:s:visits', sort: 'ym:s:hour', limit: '24' }),
    ym('/management/v1/counter/{id}/goals').catch(() => ({ goals: [] })),
  ]);

  // Цели: достижения и конверсия по каждой (до 10 целей)
  const goalDefs = ((goalsList as { goals?: { id: number; name: string }[] }).goals ?? []).slice(0, 10);
  let goals: { name: string; value: number; conversion: number }[] = [];
  if (goalDefs.length) {
    const metrics = goalDefs.flatMap((g) => [`ym:s:goal${g.id}reaches`, `ym:s:goal${g.id}conversionRate`]);
    const gr = await q({ ...base(p.from, p.to), metrics: metrics.join(',') }).catch(() => null);
    goals = goalDefs.map((g, i) => ({ name: g.name, value: num(gr?.totals?.[i * 2]), conversion: num(gr?.totals?.[i * 2 + 1]) }));
  }

  const dimRows = (r: YmResp) =>
    (r.data ?? []).map((x) => ({
      name: x.dimensions?.[0]?.name ?? '',
      id: String(x.dimensions?.[0]?.id ?? ''),
      value: num(x.metrics?.[0]),
      users: num(x.metrics?.[1]),
      goals: num(x.metrics?.[2]),
    }));

  return {
    period: p,
    totals: { cur: ymTotalsOf(cur.totals), prev: ymTotalsOf(prev.totals) },
    daily: (daily.data ?? []).map((x) => ({ date: x.dimensions[0].name, ...ymTotalsOf(x.metrics) })),
    sources: dimRows(sources),
    dailySources: (dailySrc.data ?? []).map((x) => ({
      date: x.dimensions[0].name,
      id: String(x.dimensions[1]?.id ?? ''),
      name: x.dimensions[1]?.name ?? '',
      visits: num(x.metrics[0]),
    })),
    pages: dimRows(pages).filter((r) => !isAdminPath(r.name)),
    devices: dimRows(devices),
    countries: dimRows(countries),
    cities: dimRows(cities),
    hours: (hours.data ?? []).map((x) => ({ name: String(parseInt(String(x.dimensions[0]?.id ?? x.dimensions[0]?.name ?? '0'), 10) || 0), value: num(x.metrics[0]) })),
    goals,
  };
}
type YmFull = Awaited<ReturnType<typeof ymFull>>;

// ---------- свой мониторинг ----------
type OwnDay = { day: string; visits: number; visitors: number; views: number; avg_duration: number };
type OwnBreak = {
  visits: number;
  visitors: number;
  views: number;
  avg_duration: number;
  hours: Row[];
  devices: Row[];
  sources: Row[];
  pages: Row[];
};
async function ownFull(p: Period) {
  const sb = db();
  const [daily, cur, prev, now] = await Promise.all([
    sb.rpc('pn_live_daily', { p_from: p.from, p_to: p.to }),
    sb.rpc('pn_live_breakdown', { p_from: p.from, p_to: p.to }),
    sb.rpc('pn_live_breakdown', { p_from: p.prevFrom, p_to: p.prevTo }),
    sb.rpc('pn_live_now'),
  ]);
  const err = daily.error || cur.error || prev.error || now.error;
  if (err) throw new Error(`Свой мониторинг: ${err.message}`);
  return {
    daily: ((daily.data ?? []) as OwnDay[]).map((d) => ({ ...d, visits: num(d.visits), visitors: num(d.visitors), views: num(d.views), avg_duration: num(d.avg_duration) })),
    cur: cur.data as OwnBreak,
    prev: prev.data as OwnBreak,
    now: now.data as { online: number; pages: Row[]; samples: { at: string; online: number; active: number }[] },
  };
}
type OwnFull = Awaited<ReturnType<typeof ownFull>>;

// ---------- категории источников и устройств ----------
const CHANNELS = ['Organic Search', 'Direct', 'Referral', 'Social', 'Paid Search', 'Display', 'Email', 'Other', 'Unassigned'] as const;
type Channel = (typeof CHANNELS)[number];
const CHANNEL_RU: Record<Channel, string> = {
  'Organic Search': 'Organic Search — поиск',
  Direct: 'Direct — прямые заходы',
  Referral: 'Referral — переходы с сайтов',
  Social: 'Social — соцсети и мессенджеры',
  'Paid Search': 'Paid Search — реклама в поиске',
  Display: 'Display — медийная реклама',
  Email: 'Email — рассылки',
  Other: 'Other — другие',
  Unassigned: 'Не определён',
};
function gaChannel(c: string): Channel {
  switch (c) {
    case 'Organic Search':
    case 'Direct':
    case 'Referral':
    case 'Paid Search':
    case 'Display':
    case 'Email':
      return c;
    case 'Organic Social':
    case 'Paid Social':
      return 'Social';
    case 'Unassigned':
    case '(not set)':
    case '':
      return 'Unassigned';
    default:
      return 'Other';
  }
}
/** Метрика: «Рекламная система» не делится на поиск и медийную — относим к Paid Search (см. примечание в таблице) */
function ymChannel(id: string): Channel {
  switch (id) {
    case 'organic':
      return 'Organic Search';
    case 'direct':
      return 'Direct';
    case 'referral':
      return 'Referral';
    case 'social':
    case 'messenger':
      return 'Social';
    case 'ad':
      return 'Paid Search';
    case 'email':
      return 'Email';
    case 'undefined':
    case '':
      return 'Unassigned';
    default:
      return 'Other';
  }
}
/** Свой мониторинг: источник — utm_source или домен, с которого пришли */
function ownChannel(src: string): Channel {
  const s = (src || '').toLowerCase();
  if (!s || s === 'direct') return 'Direct';
  if (/(^|\.)(google|yandex|bing|duckduckgo|yahoo|ecosia|baidu|go\.mail)\./.test(s) || /^(google|yandex|bing)$/.test(s)) return 'Organic Search';
  if (/instagram|facebook|fb\.|t\.me|telegram|vk\.com|^vk$|tiktok|twitter|x\.com|youtube|ok\.ru|whatsapp|threads|pinterest|linkedin/.test(s)) return 'Social';
  if (/mail|newsletter|email/.test(s)) return 'Email';
  return 'Referral';
}
const DEVICE_RU: Record<string, string> = { desktop: 'Компьютеры', mobile: 'Смартфоны', tablet: 'Планшеты', tv: 'ТВ', other: 'Другое' };
const gaDevice = (d: string) => (d === 'smart tv' ? 'tv' : DEVICE_RU[d] ? d : 'other');
const ymDevice = (id: string) => ({ '1': 'desktop', '2': 'mobile', '3': 'tablet', '4': 'tv' })[id] ?? 'other';
const ownDevice = (d: string) => (DEVICE_RU[d] ? d : 'other');

// ---------- Google Таблица: структура ----------
type SheetKey = 'dash' | 'total' | 'ym' | 'ga' | 'live' | 'src' | 'pages' | 'conv' | 'dev' | 'geo' | 'hist' | 'log';
const SHEETS: { key: SheetKey; title: string; rows: number; cols: number; frozen: number }[] = [
  { key: 'dash', title: 'Dashboard', rows: 60, cols: 12, frozen: 0 },
  { key: 'total', title: 'Общая статистика', rows: 420, cols: 26, frozen: 1 },
  { key: 'ym', title: 'Яндекс Метрика', rows: 420, cols: 16, frozen: 1 },
  { key: 'ga', title: 'Google Analytics', rows: 420, cols: 26, frozen: 1 },
  { key: 'live', title: 'Онлайн-пользователи', rows: 620, cols: 26, frozen: 1 },
  { key: 'src', title: 'Источники трафика', rows: 60, cols: 20, frozen: 1 },
  { key: 'pages', title: 'Популярные страницы', rows: 110, cols: 16, frozen: 1 },
  { key: 'conv', title: 'Конверсии', rows: 420, cols: 22, frozen: 1 },
  { key: 'dev', title: 'Устройства', rows: 40, cols: 20, frozen: 1 },
  { key: 'geo', title: 'География', rows: 60, cols: 12, frozen: 1 },
  { key: 'hist', title: 'Динамика по дням', rows: 20100, cols: 6, frozen: 1 },
  { key: 'log', title: 'История обновлений', rows: 2000, cols: 6, frozen: 1 },
];

type Fmt = 'date' | 'datetime' | 'int' | 'pct' | 'dur' | 'text' | 'dec' | 'delta';
type Table = { key: string; sheet: SheetKey; row: number; col: number; headers: string[]; fmts: Fmt[]; max: number; filter?: boolean; widths?: number[] };

/** Все таблицы листов: где стоят, какие столбцы, сколько строк максимум */
const TABLES: Table[] = [
  // Dashboard — сводка KPI (строки фиксированы)
  { key: 'kpi', sheet: 'dash', row: 3, col: 0, headers: ['Показатель', 'GA4', 'пред. период', 'Δ', 'Яндекс Метрика', 'пред. период', 'Δ', 'Свой мониторинг', 'пред. период', 'Δ', 'Как считается'], fmts: ['text', 'int', 'int', 'delta', 'int', 'int', 'delta', 'int', 'int', 'delta', 'text'], max: 10, widths: [210, 92, 92, 70, 110, 92, 70, 120, 92, 70, 300] },
  // Общая статистика — по дням за период
  { key: 'total', sheet: 'total', row: 0, col: 0, headers: ['Дата', 'GA4: пользователи', 'GA4: новые', 'GA4: сеансы', 'GA4: просмотры', 'Метрика: посетители', 'Метрика: новые', 'Метрика: визиты', 'Метрика: просмотры', 'Свой: посетители', 'Свой: визиты', 'Свой: просмотры'], fmts: ['date', 'int', 'int', 'int', 'int', 'int', 'int', 'int', 'int', 'int', 'int', 'int'], max: 400, filter: true, widths: [100, 110, 90, 90, 100, 120, 100, 110, 120, 110, 90, 100] },
  // Яндекс Метрика
  { key: 'ym_daily', sheet: 'ym', row: 0, col: 0, headers: ['Дата', 'Посетители', 'Новые', 'Визиты', 'Просмотры', 'Отказы', 'Ср. время визита', 'Достижения целей', 'Конверсия'], fmts: ['date', 'int', 'int', 'int', 'int', 'pct', 'dur', 'int', 'pct'], max: 400, filter: true, widths: [100, 100, 80, 80, 100, 80, 110, 120, 90] },
  { key: 'ym_sum', sheet: 'ym', row: 0, col: 10, headers: ['Показатель (Метрика)', 'Период', 'Пред. период', 'Изменение'], fmts: ['text', 'int', 'int', 'delta'], max: 9, widths: [230, 100, 110, 100] },
  // Google Analytics
  { key: 'ga_daily', sheet: 'ga', row: 0, col: 0, headers: ['Дата', 'Активные пользователи', 'Новые', 'Возвращающиеся', 'Сеансы', 'Просмотры', 'Вовлечённость', 'Ср. время вовлечения', 'Ключевые события', 'Конверсия сеансов'], fmts: ['date', 'int', 'int', 'int', 'int', 'int', 'pct', 'dur', 'int', 'pct'], max: 400, filter: true, widths: [100, 130, 80, 120, 80, 90, 110, 130, 120, 120] },
  { key: 'ga_sum', sheet: 'ga', row: 0, col: 11, headers: ['Показатель (GA4)', 'Период', 'Пред. период', 'Изменение'], fmts: ['text', 'int', 'int', 'delta'], max: 10, widths: [230, 100, 110, 100] },
  { key: 'ga_rt', sheet: 'ga', row: 12, col: 11, headers: ['Реальное время GA4', 'Значение'], fmts: ['text', 'int'], max: 4 },
  { key: 'ga_rt_pages', sheet: 'ga', row: 18, col: 11, headers: ['Экраны сейчас (GA4, 30 мин)', 'Просмотры'], fmts: ['text', 'int'], max: 10 },
  // Онлайн
  { key: 'live_now', sheet: 'live', row: 0, col: 0, headers: ['Сейчас (свой мониторинг)', 'Значение'], fmts: ['text', 'int'], max: 3, widths: [260, 110] },
  { key: 'live_pages', sheet: 'live', row: 5, col: 0, headers: ['Страница', 'Посетителей сейчас'], fmts: ['text', 'int'], max: 30 },
  { key: 'live_samples', sheet: 'live', row: 0, col: 3, headers: ['Время', 'Онлайн', 'Вкладка на экране'], fmts: ['datetime', 'int', 'int'], max: 600, widths: [140, 80, 130] },
  { key: 'live_hours', sheet: 'live', row: 0, col: 7, headers: ['Час (Ташкент)', 'GA4: пользователи', 'Метрика: визиты', 'Свой: визиты'], fmts: ['int', 'int', 'int', 'int'], max: 24, widths: [110, 120, 120, 100] },
  // Источники трафика
  { key: 'src', sheet: 'src', row: 0, col: 0, headers: ['Канал', 'GA4: сеансы', 'GA4: пользователи', 'GA4: ключевые события', 'Метрика: визиты', 'Метрика: посетители', 'Метрика: цели', 'Свой: визиты'], fmts: ['text', 'int', 'int', 'int', 'int', 'int', 'int', 'int'], max: 9, widths: [260, 100, 120, 150, 120, 140, 110, 100] },
  { key: 'src_ga', sheet: 'src', row: 14, col: 0, headers: ['Источник (GA4)', 'Сеансы'], fmts: ['text', 'int'], max: 15 },
  { key: 'src_ym', sheet: 'src', row: 14, col: 3, headers: ['Источник (Метрика)', 'Визиты'], fmts: ['text', 'int'], max: 30 },
  { key: 'src_own', sheet: 'src', row: 14, col: 6, headers: ['Источник (свой мониторинг)', 'Визиты'], fmts: ['text', 'int'], max: 20 },
  // Популярные страницы
  { key: 'pages', sheet: 'pages', row: 0, col: 0, headers: ['Страница', 'Название', 'GA4: просмотры', 'GA4: пользователи', 'GA4: ср. время вовлечения', 'GA4: ключевые события', 'Метрика: просмотры', 'Метрика: посетители', 'Свой: просмотры'], fmts: ['text', 'text', 'int', 'int', 'dur', 'int', 'int', 'int', 'int'], max: 100, filter: true, widths: [260, 300, 110, 120, 170, 150, 130, 140, 120] },
  { key: 'landing', sheet: 'pages', row: 0, col: 10, headers: ['Страница входа (GA4)', 'Сеансы', 'Ключевые события'], fmts: ['text', 'int', 'int'], max: 25, widths: [280, 90, 130] },
  // Конверсии
  { key: 'conv', sheet: 'conv', row: 0, col: 0, headers: ['Дата', 'GA4: ключевые события', 'Метрика: достижения целей', 'GA4: конверсия сеансов', 'Метрика: конверсия'], fmts: ['date', 'int', 'int', 'pct', 'pct'], max: 400, filter: true, widths: [100, 160, 180, 160, 140] },
  { key: 'conv_ga', sheet: 'conv', row: 0, col: 6, headers: ['Ключевое событие (GA4)', 'Количество'], fmts: ['text', 'int'], max: 20, widths: [200, 100] },
  { key: 'conv_ym', sheet: 'conv', row: 0, col: 9, headers: ['Цель (Метрика)', 'Достижения', 'Конверсия'], fmts: ['text', 'int', 'pct'], max: 10, widths: [220, 100, 100] },
  // Устройства
  { key: 'dev', sheet: 'dev', row: 0, col: 0, headers: ['Устройство', 'GA4: пользователи', 'GA4: сеансы', 'Метрика: визиты', 'Метрика: посетители', 'Свой: визиты'], fmts: ['text', 'int', 'int', 'int', 'int', 'int'], max: 5, widths: [150, 130, 100, 120, 140, 100] },
  // География (названия на английском — так их отдают оба сервиса)
  { key: 'geo', sheet: 'geo', row: 0, col: 0, headers: ['Страна', 'GA4: пользователи', 'GA4: сеансы', 'Метрика: визиты', 'Метрика: посетители'], fmts: ['text', 'int', 'int', 'int', 'int'], max: 50, filter: true, widths: [180, 130, 100, 120, 140] },
  { key: 'geo_city', sheet: 'geo', row: 0, col: 6, headers: ['Город', 'GA4: пользователи', 'Метрика: визиты'], fmts: ['text', 'int', 'int'], max: 50, widths: [180, 130, 120] },
  // История
  { key: 'hist', sheet: 'hist', row: 0, col: 0, headers: ['Ключ', 'Дата', 'Источник', 'Метрика', 'Измерение', 'Значение'], fmts: ['text', 'date', 'text', 'text', 'text', 'dec'], max: 20000, filter: true, widths: [330, 100, 140, 200, 200, 100] },
  { key: 'log', sheet: 'log', row: 0, col: 0, headers: ['Время', 'Тип', 'Запуск', 'Результат', 'Длительность, с', 'Сообщение'], fmts: ['datetime', 'text', 'text', 'text', 'dec', 'text'], max: 1990, filter: true, widths: [140, 110, 100, 100, 120, 700] },
];
const T = (key: string) => TABLES.find((t) => t.key === key)!;

/** Показатели Dashboard: строки фиксированы, формат — по строке */
const KPI: { label: string; fmt: Fmt; note: string }[] = [
  { label: 'Посетители', fmt: 'int', note: 'GA4: активные пользователи · Метрика: посетители · свой: уникальные браузеры' },
  { label: 'Уникальные пользователи', fmt: 'int', note: 'GA4: всего пользователей (totalUsers). В Метрике это строка «Посетители»' },
  { label: 'Просмотры страниц', fmt: 'int', note: 'Сопоставимо во всех трёх системах' },
  { label: 'Сессии / визиты', fmt: 'int', note: 'Сеанс GA4 и визит Метрики завершаются после 30 мин бездействия' },
  { label: 'Новые посетители', fmt: 'int', note: 'Первый визит за всё время работы счётчика' },
  { label: 'Возвращающиеся посетители', fmt: 'int', note: 'GA4: newVsReturning · Метрика: посетители − новые (расчёт)' },
  { label: 'Конверсии', fmt: 'int', note: 'GA4: ключевые события · Метрика: достижения любой цели' },
  { label: 'Процент конверсии', fmt: 'pct', note: 'GA4: доля сеансов с ключевым событием · Метрика: конверсия в любую цель' },
  { label: 'Среднее время взаимодействия', fmt: 'dur', note: 'GA4: время вовлечения на пользователя · Метрика и свой: средняя длительность визита' },
  { label: 'Пользователи онлайн', fmt: 'int', note: 'GA4: активные за 5 минут · свой: открыт сайт прямо сейчас · в Метрике нет такого API' },
];
const YM_SUM: { label: string; fmt: Fmt }[] = [
  { label: 'Посетители', fmt: 'int' },
  { label: 'Новые посетители', fmt: 'int' },
  { label: 'Возвращающиеся (посетители − новые)', fmt: 'int' },
  { label: 'Визиты', fmt: 'int' },
  { label: 'Просмотры', fmt: 'int' },
  { label: 'Отказы', fmt: 'pct' },
  { label: 'Ср. время визита', fmt: 'dur' },
  { label: 'Достижения целей', fmt: 'int' },
  { label: 'Конверсия в цели', fmt: 'pct' },
];
const GA_SUM: { label: string; fmt: Fmt }[] = [
  { label: 'Активные пользователи', fmt: 'int' },
  { label: 'Всего пользователей', fmt: 'int' },
  { label: 'Новые пользователи', fmt: 'int' },
  { label: 'Возвращающиеся', fmt: 'int' },
  { label: 'Сеансы', fmt: 'int' },
  { label: 'Просмотры', fmt: 'int' },
  { label: 'Вовлечённость (engagement rate)', fmt: 'pct' },
  { label: 'Ср. время вовлечения', fmt: 'dur' },
  { label: 'Ключевые события', fmt: 'int' },
  { label: 'Конверсия сеансов', fmt: 'pct' },
];

// Цвета: тёмно-синий сайта, бордовый, серые; GA4 — синий, Метрика — красный, свой — тёмно-синий
const rgb = (hex: string) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
const C = {
  ink: rgb('#1A2540'),
  burgundy: rgb('#56172A'),
  paper: rgb('#F3F3F0'),
  band: rgb('#F4F5F8'),
  white: rgb('#FFFFFF'),
  mute: rgb('#535A6B'),
  line: rgb('#D2D3D2'),
  up: rgb('#1E7B45'),
  upBg: rgb('#E4F3EA'),
  down: rgb('#A1202B'),
  downBg: rgb('#F8E4E7'),
  ga: rgb('#4285F4'),
  ym: rgb('#FC3F1D'),
  own: rgb('#1A2540'),
  ga2: rgb('#A8C7FA'),
};

const NUMFMT: Record<Fmt, { type: string; pattern: string } | null> = {
  date: { type: 'DATE', pattern: 'dd.mm.yyyy' },
  datetime: { type: 'DATE_TIME', pattern: 'dd.mm.yyyy hh:mm' },
  int: { type: 'NUMBER', pattern: '#,##0' },
  pct: { type: 'PERCENT', pattern: '0.0%' },
  dur: { type: 'TIME', pattern: '[m]:ss' },
  dec: { type: 'NUMBER', pattern: '#,##0.##' },
  delta: { type: 'PERCENT', pattern: '+0.0%;-0.0%;0.0%' },
  text: null,
};

// Значения ячеек: даты — серийные числа таблицы (дни с 30.12.1899), время — доля суток
const serialDate = (d: string) => (Date.parse(`${d}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000;
/** Момент времени → серийное число в часовом поясе Ташкента (UTC+5, без перехода на летнее время) */
const serialTime = (iso: string | number | Date) => (new Date(iso).getTime() + 5 * 3600000 - Date.UTC(1899, 11, 30)) / 86400000;
const durVal = (sec: number) => (sec > 0 ? sec / 86400 : 0);
const deltaVal = (cur: number | null, prev: number | null) => (cur == null || prev == null || prev === 0 ? '' : cur / prev - 1);
type Cell = string | number;

const colA1 = (n: number) => {
  let s = '';
  for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const q = (title: string) => `'${title.replace(/'/g, "''")}'`;
const sheetTitle = (k: SheetKey) => SHEETS.find((s) => s.key === k)!.title;
/** Диапазон A1 тела таблицы (без заголовка) */
const bodyA1 = (t: Table, rows = t.max) => `${q(sheetTitle(t.sheet))}!${colA1(t.col)}${t.row + 2}:${colA1(t.col + t.headers.length - 1)}${t.row + 1 + rows}`;
const headA1 = (t: Table) => `${q(sheetTitle(t.sheet))}!${colA1(t.col)}${t.row + 1}:${colA1(t.col + t.headers.length - 1)}${t.row + 1}`;
const cellA1 = (k: SheetKey, col: number, row: number) => `${q(sheetTitle(k))}!${colA1(col)}${row + 1}`;

type Ids = { sheets: Record<SheetKey, number>; bands: Record<string, number> };

// ---------- Google API для таблиц ----------
async function gapi<T = Json>(method: string, url: string, body?: unknown): Promise<T> {
  const { token } = await accessToken('sheets');
  const res = await fetchRetry(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = j?.error?.message || `ошибка ${res.status}`;
    if (res.status === 404) throw new HttpError(404, 'Google Таблица не найдена или нет доступа к ней — создайте новую');
    if (res.status === 403) throw new HttpError(403, `Google Таблицы: нет доступа (${m}). Проверьте, что Google Sheets API и Google Drive API включены в проекте Google Cloud`);
    if (res.status === 429) throw new HttpError(429, 'Квота Google Sheets API исчерпана — повтор позже');
    throw new HttpError(502, `Google Таблицы: ${m}`);
  }
  return j as T;
}
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

type Settings = {
  sheet_id: string | null;
  sheet_url: string | null;
  sheet_title: string | null;
  sheet_gids: Ids | null;
  folder_id: string | null;
  folder_name: string | null;
  sync_minutes: number;
  report_days: number;
  live_to_sheet: boolean;
  tg_daily: boolean;
  cron_token: string;
  last_live_at: string | null;
  last_reports_at: string | null;
  last_full_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  fail_count: number;
  alert_sent: boolean;
  last_tg_date: string | null;
};
async function getSettings(): Promise<Settings> {
  const { data, error } = await db().from('pn_analytics_settings').select('*').eq('id', 1).maybeSingle();
  if (error) throw new HttpError(500, `Настройки аналитики: ${error.message} (выполните миграцию 20261208090000_analytics_sheets.sql)`);
  if (!data) throw new HttpError(500, 'Нет строки настроек — выполните миграцию 20261208090000_analytics_sheets.sql');
  return data as Settings;
}
async function saveSettings(patch: Partial<Settings>) {
  const { error } = await db().from('pn_analytics_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
  if (error) throw new HttpError(500, error.message);
}
const publicSettings = (s: Settings) => ({
  sheet_id: s.sheet_id,
  sheet_url: s.sheet_url,
  sheet_title: s.sheet_title,
  folder_name: s.folder_name,
  sync_minutes: s.sync_minutes,
  report_days: s.report_days,
  live_to_sheet: s.live_to_sheet,
  tg_daily: s.tg_daily,
  last_live_at: s.last_live_at,
  last_reports_at: s.last_reports_at,
  last_full_at: s.last_full_at,
  last_ok_at: s.last_ok_at,
  last_error: s.last_error,
  fail_count: s.fail_count,
  last_tg_date: s.last_tg_date,
});

// ---------- создание таблицы ----------
function gridRange(ids: Ids, t: Table, rows = t.max, colFrom = 0, colTo = t.headers.length, withHeader = true) {
  return {
    sheetId: ids.sheets[t.sheet],
    startRowIndex: withHeader ? t.row : t.row + 1,
    endRowIndex: t.row + 1 + rows,
    startColumnIndex: t.col + colFrom,
    endColumnIndex: t.col + colTo,
  };
}

/** Запросы оформления: заголовки, форматы чисел, ширина столбцов, полосы, фильтры, цвета Δ */
function formatRequests(ids: Ids): Json[] {
  const req: Json[] = [];
  for (const t of TABLES) {
    const sid = ids.sheets[t.sheet];
    // Заголовок таблицы
    req.push({
      repeatCell: {
        range: { sheetId: sid, startRowIndex: t.row, endRowIndex: t.row + 1, startColumnIndex: t.col, endColumnIndex: t.col + t.headers.length },
        cell: {
          userEnteredFormat: {
            backgroundColor: C.ink,
            textFormat: { foregroundColor: C.white, bold: true, fontSize: 10 },
            verticalAlignment: 'MIDDLE',
            wrapStrategy: 'WRAP',
            padding: { top: 4, bottom: 4, left: 6, right: 6 },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment,wrapStrategy,padding)',
      },
    });
    // Форматы чисел по столбцам
    t.fmts.forEach((f, i) => {
      const nf = NUMFMT[f];
      if (!nf) return;
      req.push({
        repeatCell: {
          range: { sheetId: sid, startRowIndex: t.row + 1, endRowIndex: t.row + 1 + t.max, startColumnIndex: t.col + i, endColumnIndex: t.col + i + 1 },
          cell: { userEnteredFormat: { numberFormat: nf, horizontalAlignment: 'RIGHT' } },
          fields: 'userEnteredFormat(numberFormat,horizontalAlignment)',
        },
      });
    });
    // Ширина столбцов
    (t.widths ?? []).forEach((w, i) =>
      req.push({
        updateDimensionProperties: {
          range: { sheetId: sid, dimension: 'COLUMNS', startIndex: t.col + i, endIndex: t.col + i + 1 },
          properties: { pixelSize: w },
          fields: 'pixelSize',
        },
      })
    );
    // Чередование строк (диапазон потом подгоняется под данные)
    req.push({
      addBanding: {
        bandedRange: {
          range: gridRange(ids, t, t.max <= 30 ? t.max : 1),
          rowProperties: { headerColor: C.ink, firstBandColor: C.white, secondBandColor: C.band },
        },
      },
    });
    // Цвета роста и падения
    const deltaCols = t.fmts.map((f, i) => (f === 'delta' ? i : -1)).filter((i) => i >= 0);
    for (const i of deltaCols) {
      const range = { sheetId: sid, startRowIndex: t.row + 1, endRowIndex: t.row + 1 + t.max, startColumnIndex: t.col + i, endColumnIndex: t.col + i + 1 };
      req.push({
        addConditionalFormatRule: {
          rule: { ranges: [range], booleanRule: { condition: { type: 'NUMBER_GREATER', values: [{ userEnteredValue: '0' }] }, format: { textFormat: { foregroundColor: C.up, bold: true }, backgroundColor: C.upBg } } },
          index: 0,
        },
      });
      req.push({
        addConditionalFormatRule: {
          rule: { ranges: [range], booleanRule: { condition: { type: 'NUMBER_LESS', values: [{ userEnteredValue: '0' }] }, format: { textFormat: { foregroundColor: C.down, bold: true }, backgroundColor: C.downBg } } },
          index: 0,
        },
      });
    }
  }
  // Форматы по строкам у сводок (числа, проценты, время)
  const rowFormats = (t: Table, list: { fmt: Fmt }[], cols: number[]) =>
    list.forEach((k, r) => {
      const nf = NUMFMT[k.fmt];
      if (!nf) return;
      for (const c of cols)
        req.push({
          repeatCell: {
            range: { sheetId: ids.sheets[t.sheet], startRowIndex: t.row + 1 + r, endRowIndex: t.row + 2 + r, startColumnIndex: t.col + c, endColumnIndex: t.col + c + 1 },
            cell: { userEnteredFormat: { numberFormat: nf } },
            fields: 'userEnteredFormat.numberFormat',
          },
        });
    });
  rowFormats(T('kpi'), KPI, [1, 2, 4, 5, 7, 8]);
  rowFormats(T('ym_sum'), YM_SUM, [1, 2]);
  rowFormats(T('ga_sum'), GA_SUM, [1, 2]);
  // Реальное время: строка «Обновлено» — дата и время
  const rt = T('ga_rt');
  req.push({
    repeatCell: {
      range: { sheetId: ids.sheets.ga, startRowIndex: rt.row + 4, endRowIndex: rt.row + 5, startColumnIndex: rt.col + 1, endColumnIndex: rt.col + 2 },
      cell: { userEnteredFormat: { numberFormat: NUMFMT.datetime } },
      fields: 'userEnteredFormat.numberFormat',
    },
  });
  const ln = T('live_now');
  req.push({
    repeatCell: {
      range: { sheetId: ids.sheets.live, startRowIndex: ln.row + 3, endRowIndex: ln.row + 4, startColumnIndex: ln.col + 1, endColumnIndex: ln.col + 2 },
      cell: { userEnteredFormat: { numberFormat: NUMFMT.datetime } },
      fields: 'userEnteredFormat.numberFormat',
    },
  });

  // Dashboard: заголовок, подзаголовок, крупная первая колонка KPI, высота строк
  const d = ids.sheets.dash;
  req.push(
    { mergeCells: { range: { sheetId: d, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 11 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: d, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 11 }, mergeType: 'MERGE_ALL' } },
    { mergeCells: { range: { sheetId: d, startRowIndex: 14, endRowIndex: 15, startColumnIndex: 0, endColumnIndex: 11 }, mergeType: 'MERGE_ALL' } },
    {
      repeatCell: {
        range: { sheetId: d, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 11 },
        cell: { userEnteredFormat: { textFormat: { foregroundColor: C.ink, bold: true, fontSize: 18 }, verticalAlignment: 'MIDDLE' } },
        fields: 'userEnteredFormat(textFormat,verticalAlignment)',
      },
    },
    {
      repeatCell: {
        range: { sheetId: d, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 11 },
        cell: { userEnteredFormat: { textFormat: { foregroundColor: C.mute, fontSize: 10 }, verticalAlignment: 'MIDDLE', wrapStrategy: 'WRAP' } },
        fields: 'userEnteredFormat(textFormat,verticalAlignment,wrapStrategy)',
      },
    },
    {
      repeatCell: {
        range: { sheetId: d, startRowIndex: 14, endRowIndex: 15, startColumnIndex: 0, endColumnIndex: 11 },
        cell: { userEnteredFormat: { textFormat: { foregroundColor: C.mute, italic: true, fontSize: 9 }, wrapStrategy: 'WRAP' } },
        fields: 'userEnteredFormat(textFormat,wrapStrategy)',
      },
    },
    {
      repeatCell: {
        range: { sheetId: d, startRowIndex: 4, endRowIndex: 14, startColumnIndex: 0, endColumnIndex: 1 },
        cell: { userEnteredFormat: { textFormat: { foregroundColor: C.ink, bold: true }, verticalAlignment: 'MIDDLE' } },
        fields: 'userEnteredFormat(textFormat,verticalAlignment)',
      },
    },
    {
      repeatCell: {
        range: { sheetId: d, startRowIndex: 4, endRowIndex: 14, startColumnIndex: 1, endColumnIndex: 10 },
        cell: { userEnteredFormat: { textFormat: { fontSize: 11 }, horizontalAlignment: 'RIGHT', verticalAlignment: 'MIDDLE' } },
        fields: 'userEnteredFormat(textFormat,horizontalAlignment,verticalAlignment)',
      },
    },
    {
      repeatCell: {
        range: { sheetId: d, startRowIndex: 4, endRowIndex: 14, startColumnIndex: 10, endColumnIndex: 11 },
        cell: { userEnteredFormat: { textFormat: { foregroundColor: C.mute, fontSize: 9 }, wrapStrategy: 'WRAP', verticalAlignment: 'MIDDLE' } },
        fields: 'userEnteredFormat(textFormat,wrapStrategy,verticalAlignment)',
      },
    },
    { updateDimensionProperties: { range: { sheetId: d, dimension: 'ROWS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 40 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: d, dimension: 'ROWS', startIndex: 4, endIndex: 14 }, properties: { pixelSize: 36 }, fields: 'pixelSize' } },
    // Колонки GA4 / Метрика / свой — цветная полоса в заголовке
    ...[
      [1, C.ga],
      [4, C.ym],
      [7, C.own],
    ].map(([c, color]) => ({
      updateBorders: {
        range: { sheetId: d, startRowIndex: 3, endRowIndex: 4, startColumnIndex: c as number, endColumnIndex: (c as number) + 3 },
        bottom: { style: 'SOLID_THICK', colorStyle: { rgbColor: color } },
      },
    }))
  );
  // Фильтры (сортировка) у больших таблиц
  for (const t of TABLES.filter((x) => x.filter)) req.push({ setBasicFilter: { filter: { range: gridRange(ids, t, 1) } } });
  return req;
}

type Series = { col: number; color?: { red: number; green: number; blue: number } };
function chart(ids: Ids, opts: {
  title: string;
  type: 'LINE' | 'COLUMN' | 'BAR' | 'PIE' | 'AREA';
  table: Table;
  domain: number;
  series: Series[];
  rows: number;
  at: { sheet: SheetKey; row: number; col: number };
  w?: number;
  h?: number;
  stacked?: boolean;
}): Json {
  const src = (c: number, withHeader: boolean) => ({ sourceRange: { sources: [gridRange(ids, opts.table, opts.rows, c, c + 1, withHeader)] } });
  const spec: Json = { title: opts.title, titleTextFormat: { foregroundColor: C.ink, bold: true, fontSize: 12 }, fontName: 'Roboto' };
  if (opts.type === 'PIE') {
    spec.pieChart = { legendPosition: 'RIGHT_LEGEND', domain: src(opts.domain, false), series: src(opts.series[0].col, false), pieHole: 0.45 };
  } else {
    const horizontal = opts.type === 'BAR';
    spec.basicChart = {
      chartType: opts.type,
      legendPosition: opts.series.length > 1 ? 'BOTTOM_LEGEND' : 'NO_LEGEND',
      headerCount: 1,
      ...(opts.stacked ? { stackedType: 'STACKED' } : {}),
      axis: [{ position: 'BOTTOM_AXIS' }, { position: 'LEFT_AXIS' }],
      domains: [{ domain: src(opts.domain, true) }],
      series: opts.series.map((s) => ({
        series: src(s.col, true),
        targetAxis: horizontal ? 'BOTTOM_AXIS' : 'LEFT_AXIS',
        ...(s.color ? { colorStyle: { rgbColor: s.color } } : {}),
        ...(opts.type === 'LINE' ? { lineStyle: { width: 2 } } : {}),
      })),
      ...(opts.type === 'LINE' ? { lineSmoothing: true } : {}),
    };
  }
  return {
    addChart: {
      chart: {
        spec,
        position: {
          overlayPosition: {
            anchorCell: { sheetId: ids.sheets[opts.at.sheet], rowIndex: opts.at.row, columnIndex: opts.at.col },
            widthPixels: opts.w ?? 620,
            heightPixels: opts.h ?? 300,
          },
        },
      },
    },
  };
}

function chartRequests(ids: Ids): Json[] {
  const tot = T('total');
  return [
    // Dashboard: 4 главных графика
    chart(ids, { title: 'Посещаемость по дням: сеансы / визиты', type: 'LINE', table: tot, domain: 0, series: [{ col: 3, color: C.ga }, { col: 7, color: C.ym }, { col: 10, color: C.own }], rows: 400, at: { sheet: 'dash', row: 16, col: 0 }, w: 640 }),
    chart(ids, { title: 'Пользователи: GA4 и Яндекс Метрика', type: 'LINE', table: tot, domain: 0, series: [{ col: 1, color: C.ga }, { col: 5, color: C.ym }], rows: 400, at: { sheet: 'dash', row: 16, col: 5 }, w: 640 }),
    chart(ids, { title: 'Источники трафика (GA4, сеансы)', type: 'PIE', table: T('src'), domain: 0, series: [{ col: 1 }], rows: 9, at: { sheet: 'dash', row: 33, col: 0 }, w: 640 }),
    chart(ids, { title: 'Популярные страницы — топ 10 (GA4, просмотры)', type: 'BAR', table: T('pages'), domain: 0, series: [{ col: 2, color: C.ga }], rows: 10, at: { sheet: 'dash', row: 33, col: 5 }, w: 640 }),
    // Остальные — на своих листах
    chart(ids, { title: 'Просмотры страниц по дням', type: 'LINE', table: tot, domain: 0, series: [{ col: 4, color: C.ga }, { col: 8, color: C.ym }, { col: 11, color: C.own }], rows: 400, at: { sheet: 'total', row: 1, col: 13 }, w: 720 }),
    chart(ids, { title: 'Новые и возвращающиеся пользователи (GA4)', type: 'COLUMN', table: T('ga_daily'), domain: 0, series: [{ col: 2, color: C.ga }, { col: 3, color: C.ga2 }], rows: 400, at: { sheet: 'ga', row: 31, col: 11 }, w: 640, stacked: true }),
    chart(ids, { title: 'Источники трафика (Метрика, визиты)', type: 'PIE', table: T('src'), domain: 0, series: [{ col: 4 }], rows: 9, at: { sheet: 'src', row: 1, col: 9 }, w: 560 }),
    chart(ids, { title: 'Устройства (GA4, пользователи)', type: 'PIE', table: T('dev'), domain: 0, series: [{ col: 1 }], rows: 5, at: { sheet: 'dev', row: 1, col: 7 }, w: 480 }),
    chart(ids, { title: 'Устройства (Метрика, визиты)', type: 'PIE', table: T('dev'), domain: 0, series: [{ col: 3 }], rows: 5, at: { sheet: 'dev', row: 18, col: 7 }, w: 480 }),
    chart(ids, { title: 'Конверсии по дням', type: 'LINE', table: T('conv'), domain: 0, series: [{ col: 1, color: C.ga }, { col: 2, color: C.ym }], rows: 400, at: { sheet: 'conv', row: 1, col: 13 }, w: 640 }),
    chart(ids, { title: 'Активность по часам (Ташкент)', type: 'COLUMN', table: T('live_hours'), domain: 0, series: [{ col: 1, color: C.ga }, { col: 2, color: C.ym }, { col: 3, color: C.own }], rows: 24, at: { sheet: 'live', row: 27, col: 7 }, w: 720 }),
    chart(ids, { title: 'Пользователи онлайн за 48 часов (свой мониторинг)', type: 'LINE', table: T('live_samples'), domain: 0, series: [{ col: 1, color: C.own }, { col: 2, color: C.burgundy }], rows: 600, at: { sheet: 'live', row: 1, col: 12 }, w: 720 }),
  ];
}

/** Неизменяемые подписи: заголовки таблиц, названия показателей, каналов, устройств, примечания */
function staticValues(): { range: string; values: Cell[][] }[] {
  const out: { range: string; values: Cell[][] }[] = TABLES.map((t) => ({ range: headA1(t), values: [t.headers] }));
  out.push({ range: cellA1('dash', 0, 0), values: [['Pelta Nera — аналитика сайта']] });
  out.push({ range: cellA1('dash', 0, 1), values: [['Данные ещё не загружены']] });
  out.push({ range: `${cellA1('dash', 0, 4)}:${colA1(0)}14`, values: KPI.map((k) => [k.label]) });
  out.push({ range: `${cellA1('dash', 10, 4)}:${colA1(10)}14`, values: KPI.map((k) => [k.note]) });
  out.push({
    range: cellA1('dash', 0, 14),
    values: [[
      'Показатели GA4, Яндекс Метрики и своего мониторинга не складываются: у систем разные методики, блокировщики и задержки (GA4 — до 24–48 ч). Δ — изменение к предыдущему периоду такой же длины. Все системы учитывают только посетителей, разрешивших аналитику.',
    ]],
  });
  out.push({ range: `${cellA1('ym', 10, 1)}:${colA1(10)}${1 + YM_SUM.length}`, values: YM_SUM.map((k) => [k.label]) });
  out.push({ range: `${cellA1('ga', 11, 1)}:${colA1(11)}${1 + GA_SUM.length}`, values: GA_SUM.map((k) => [k.label]) });
  const rt = T('ga_rt');
  out.push({ range: `${cellA1('ga', rt.col, rt.row + 1)}:${colA1(rt.col)}${rt.row + 5}`, values: [['Активные пользователи за 5 минут'], ['Активные пользователи за 30 минут'], ['Просмотры за 30 минут'], ['Обновлено']] });
  const ln = T('live_now');
  out.push({ range: `${cellA1('live', ln.col, ln.row + 1)}:${colA1(ln.col)}${ln.row + 4}`, values: [['Открыт сайт прямо сейчас'], ['Вкладка сайта на экране'], ['Обновлено']] });
  out.push({ range: `${cellA1('src', 0, 1)}:A10`, values: CHANNELS.map((c) => [CHANNEL_RU[c]]) });
  out.push({
    range: cellA1('src', 0, 11),
    values: [[
      'Метрика не делит рекламу на поиск и медийную — её «Рекламные системы» показаны в строке Paid Search. Неопределённый источник — в строке «Не определён», значения не придумываются.',
    ]],
  });
  out.push({ range: `${cellA1('dev', 0, 1)}:A6`, values: ['desktop', 'mobile', 'tablet', 'tv', 'other'].map((d) => [DEVICE_RU[d]]) });
  return out;
}

/** Создать таблицу «Website Analytics Dashboard»: листы, оформление, графики, подписи */
async function createSpreadsheet(folderName: string | null) {
  const created = await gapi<{ spreadsheetId: string; spreadsheetUrl: string; sheets: { properties: { sheetId: number; title: string } }[] }>(
    'POST',
    SHEETS_API,
    {
      properties: {
        title: 'Website Analytics Dashboard',
        locale: 'ru_RU',
        timeZone: TZ,
        defaultFormat: { textFormat: { fontFamily: 'Roboto', fontSize: 10, foregroundColor: C.ink }, verticalAlignment: 'MIDDLE' },
      },
      sheets: SHEETS.map((s, i) => ({
        properties: {
          title: s.title,
          index: i,
          tabColorStyle: { rgbColor: s.key === 'dash' ? C.burgundy : s.key === 'hist' || s.key === 'log' ? C.mute : C.ink },
          gridProperties: { rowCount: s.rows, columnCount: s.cols, frozenRowCount: s.frozen, hideGridlines: s.key === 'dash' },
        },
      })),
    }
  );
  const ids: Ids = { sheets: {} as Record<SheetKey, number>, bands: {} };
  for (const s of created.sheets) {
    const k = SHEETS.find((x) => x.title === s.properties.title)?.key;
    if (k) ids.sheets[k] = s.properties.sheetId;
  }
  const id = created.spreadsheetId;
  try {
    const res = await gapi<{ replies: { addBanding?: { bandedRange: { bandedRangeId: number } } }[] }>('POST', `${SHEETS_API}/${id}:batchUpdate`, {
      requests: [...formatRequests(ids), ...chartRequests(ids)],
    });
    // Номера полос чередования — чтобы потом подгонять их под число строк
    let bi = 0;
    const bandOrder = TABLES.map((t) => t.key);
    res.replies.forEach((r) => {
      if (r.addBanding) ids.bands[bandOrder[bi++]] = r.addBanding.bandedRange.bandedRangeId;
    });
    await gapi('POST', `${SHEETS_API}/${id}/values:batchUpdate`, { valueInputOption: 'RAW', data: staticValues() });
  } catch (e) {
    // Не оставлять недоделанную таблицу на Диске
    await gapi('DELETE', `https://www.googleapis.com/drive/v3/files/${id}`).catch(() => {});
    throw e;
  }

  // Папка на Google Диске (создаётся приложением — разрешение drive.file даёт доступ только к ней и к таблице).
  // Если переместить не удалось — таблица остаётся в корне «Мой диск», это не ошибка.
  let folderId: string | null = null;
  let folderNote = '';
  if (folderName) {
    try {
      const f = await gapi<{ id: string }>('POST', 'https://www.googleapis.com/drive/v3/files?fields=id', {
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      });
      folderId = f.id;
      const meta = await gapi<{ parents?: string[] }>('GET', `https://www.googleapis.com/drive/v3/files/${id}?fields=parents`);
      const remove = (meta.parents ?? []).join(',');
      await gapi('PATCH', `https://www.googleapis.com/drive/v3/files/${id}?addParents=${folderId}${remove ? `&removeParents=${remove}` : ''}&fields=id`, {});
    } catch (e) {
      folderNote = `; папка не создана (${(e as Error).message}) — таблица в корне «Мой диск»`;
      folderId = null;
    }
  }
  await saveSettings({
    sheet_id: id,
    sheet_url: created.spreadsheetUrl,
    sheet_title: 'Website Analytics Dashboard',
    sheet_gids: ids,
    folder_id: folderId,
    folder_name: folderId ? folderName : null,
    last_live_at: null,
    last_reports_at: null,
    last_full_at: null,
  });
  return { id, url: created.spreadsheetUrl, note: folderNote };
}

// ---------- сбор данных для таблицы ----------
async function collect(p: Period, opts: { skipGa?: boolean } = {}) {
  const [gConn, yConn] = await Promise.all([getConn('google'), getConn('yandex')]);
  const errors: string[] = [];
  const notes: string[] = [];
  const gaOn = !!gConn?.tokens_enc && !!gConn.resource_id;
  const ymOn = !!yConn?.tokens_enc && !!yConn.resource_id;
  if (!gaOn) notes.push('GA4 не подключён');
  if (!ymOn) notes.push('Метрика не подключена');
  if (gaOn && opts.skipGa) notes.push('GA4 пропущен: мало квоты API');
  const [g, y, o] = await Promise.all([
    gaOn && !opts.skipGa ? gaFull(p).catch((e) => (errors.push(`GA4: ${e.message}`), null)) : Promise.resolve(null),
    ymOn ? ymFull(p).catch((e) => (errors.push(`Метрика: ${e.message}`), null)) : Promise.resolve(null),
    ownFull(p).catch((e) => (errors.push(e.message), null)),
  ]);
  return { p, g, y, o, errors, notes, gaOn, ymOn };
}
type Collected = Awaited<ReturnType<typeof collect>>;

const SRC_RU: Record<string, string> = { ga4: 'GA4', ym: 'Яндекс Метрика', own: 'Свой мониторинг' };
const METRIC_RU: Record<string, string> = {
  users: 'Пользователи / посетители',
  new_users: 'Новые',
  returning_users: 'Возвращающиеся',
  sessions: 'Сеансы / визиты',
  views: 'Просмотры',
  engagement_rate: 'Вовлечённость',
  avg_engagement_sec: 'Ср. время вовлечения, с',
  key_events: 'Ключевые события',
  session_conv_rate: 'Конверсия сеансов',
  bounce_rate: 'Отказы, %',
  avg_visit_sec: 'Ср. время визита, с',
  goal_reaches: 'Достижения целей',
  conversion_rate: 'Конверсия в цели, %',
};

/** История по дням → pn_analytics_daily (ключ: день + источник + метрика + измерение, без дублей) */
async function upsertHistory(c: Collected) {
  const rows: { day: string; source: string; metric: string; dimension: string; value: number; updated_at: string }[] = [];
  const at = new Date().toISOString();
  const add = (day: string, source: string, metric: string, value: number, dimension = '') => {
    if (isDate(day) && Number.isFinite(value)) rows.push({ day, source, metric, dimension, value: Math.round(value * 10000) / 10000, updated_at: at });
  };
  for (const d of c.g?.daily ?? []) {
    add(d.date, 'ga4', 'users', d.users);
    add(d.date, 'ga4', 'new_users', d.newUsers);
    add(d.date, 'ga4', 'returning_users', d.returning);
    add(d.date, 'ga4', 'sessions', d.sessions);
    add(d.date, 'ga4', 'views', d.views);
    add(d.date, 'ga4', 'engagement_rate', d.engagementRate);
    add(d.date, 'ga4', 'avg_engagement_sec', d.avgEngagement);
    add(d.date, 'ga4', 'key_events', d.keyEvents);
    add(d.date, 'ga4', 'session_conv_rate', d.convRate);
  }
  for (const d of c.g?.dailyChannels ?? []) add(d.date, 'ga4', 'sessions', d.sessions, `channel:${d.channel}`);
  for (const d of c.y?.daily ?? []) {
    add(d.date, 'ym', 'users', d.users);
    add(d.date, 'ym', 'new_users', d.newUsers);
    add(d.date, 'ym', 'sessions', d.visits);
    add(d.date, 'ym', 'views', d.pageviews);
    add(d.date, 'ym', 'bounce_rate', d.bounceRate);
    add(d.date, 'ym', 'avg_visit_sec', d.avgDuration);
    add(d.date, 'ym', 'goal_reaches', d.goalReaches);
    add(d.date, 'ym', 'conversion_rate', d.conversionRate);
  }
  for (const d of c.y?.dailySources ?? []) add(d.date, 'ym', 'sessions', d.visits, `source:${d.name}`);
  // Свой мониторинг хранит визиты 30 дней — старше не перезаписываем нулями
  const ownSince = addDays(todayTz(), -28);
  for (const d of c.o?.daily ?? []) {
    if (d.day < ownSince) continue;
    add(d.day, 'own', 'users', d.visitors);
    add(d.day, 'own', 'sessions', d.visits);
    add(d.day, 'own', 'views', d.views);
    add(d.day, 'own', 'avg_visit_sec', d.avg_duration);
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db().from('pn_analytics_daily').upsert(rows.slice(i, i + 500), { onConflict: 'day,source,metric,dimension' });
    if (error) throw new Error(`История: ${error.message}`);
  }
  return rows.length;
}

// ---------- запись в таблицу ----------
type Write = { range: string; values: Cell[][] };
const blank = (on: boolean, v: number | null | undefined, f: (x: number) => Cell = (x) => x): Cell => (on && v != null && Number.isFinite(v) ? f(v) : '');
const pct100 = (x: number) => x / 100;

class SheetWriter {
  writes: Write[] = [];
  clears: string[] = [];
  bandUpdates: Json[] = [];
  constructor(public ids: Ids) {}
  /** Таблица целиком: очистить тело и записать строки, подогнать полосы и фильтр */
  table(t: Table, rows: Cell[][]) {
    const n = Math.min(rows.length, t.max);
    this.clears.push(bodyA1(t));
    if (n) this.writes.push({ range: bodyA1(t, n), values: rows.slice(0, n) });
    const band = this.ids.bands[t.key];
    if (band != null)
      this.bandUpdates.push({ updateBanding: { bandedRange: { bandedRangeId: band, range: gridRange(this.ids, t, Math.max(n, 1)) }, fields: 'range' } });
    if (t.filter) this.bandUpdates.push({ setBasicFilter: { filter: { range: gridRange(this.ids, t, Math.max(n, 1)) } } });
  }
  cell(range: string, values: Cell[][]) {
    this.writes.push({ range, values });
  }
  async flush(sheetId: string) {
    if (this.clears.length) await gapi('POST', `${SHEETS_API}/${sheetId}/values:batchClear`, { ranges: this.clears });
    if (this.writes.length) await gapi('POST', `${SHEETS_API}/${sheetId}/values:batchUpdate`, { valueInputOption: 'RAW', data: this.writes });
    if (this.bandUpdates.length) await gapi('POST', `${SHEETS_API}/${sheetId}:batchUpdate`, { requests: this.bandUpdates });
  }
}

const nowStamp = () =>
  new Intl.DateTimeFormat('ru-RU', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date());

/** Листы с данными за период: Dashboard, общая статистика, GA4, Метрика, источники, страницы, конверсии, устройства, география */
function writeReports(w: SheetWriter, c: Collected, rt: GaRt | null) {
  const { p, g, y, o } = c;
  const gaOk = !!g;
  const ymOk = !!y;
  const ownOk = !!o;

  // Dashboard: подзаголовок и KPI
  const extra = [...c.notes, ...c.errors.map((e) => `ошибка — ${e}`)];
  w.cell(cellA1('dash', 0, 1), [[
    `Период: ${ruDate(p.from)} – ${ruDate(p.to)} (${p.days} дн.) · сравнение с ${ruDate(p.prevFrom)} – ${ruDate(p.prevTo)} · обновлено ${nowStamp()} (Ташкент)${extra.length ? ' · ' + extra.join(' · ') : ''}`,
  ]]);
  const gc = g?.totals.cur;
  const gp = g?.totals.prev;
  const yc = y?.totals.cur;
  const yp = y?.totals.prev;
  const oc = o?.cur;
  const op = o?.prev;
  type K = [number | null | undefined, number | null | undefined];
  const kpi = (ga: K, ym: K, own: K, f: (x: number) => Cell = (x) => x): Cell[] => [
    blank(gaOk, ga[0], f),
    blank(gaOk, ga[1], f),
    gaOk ? deltaVal(ga[0] ?? null, ga[1] ?? null) : '',
    blank(ymOk, ym[0], f),
    blank(ymOk, ym[1], f),
    ymOk ? deltaVal(ym[0] ?? null, ym[1] ?? null) : '',
    blank(ownOk, own[0], f),
    blank(ownOk, own[1], f),
    ownOk ? deltaVal(own[0] ?? null, own[1] ?? null) : '',
  ];
  const none: K = [null, null];
  const kpiRows: Cell[][] = [
    kpi([gc?.activeUsers, gp?.activeUsers], [yc?.users, yp?.users], [oc?.visitors, op?.visitors]),
    kpi([gc?.totalUsers, gp?.totalUsers], none, none),
    kpi([gc?.screenPageViews, gp?.screenPageViews], [yc?.pageviews, yp?.pageviews], [oc?.views, op?.views]),
    kpi([gc?.sessions, gp?.sessions], [yc?.visits, yp?.visits], [oc?.visits, op?.visits]),
    kpi([gc?.newUsers, gp?.newUsers], [yc?.newUsers, yp?.newUsers], none),
    kpi([gc?.returningUsers, gp?.returningUsers], [yc?.returningUsers, yp?.returningUsers], none),
    kpi([gc?.keyEvents, gp?.keyEvents], [yc?.goalReaches, yp?.goalReaches], none),
    kpi([gc?.sessionKeyEventRate, gp?.sessionKeyEventRate], [yc ? pct100(yc.conversionRate) : null, yp ? pct100(yp.conversionRate) : null], none),
    kpi([gc?.avgEngagementTime, gp?.avgEngagementTime], [yc?.avgDuration, yp?.avgDuration], [oc?.avg_duration, op?.avg_duration], durVal),
    [blank(!!rt, rt?.users5), '', '', '', '', '', blank(ownOk, o?.now.online), '', ''],
  ];
  w.cell(`${cellA1('dash', 1, 4)}:${colA1(9)}14`, kpiRows);
  const kt = T('kpi');
  const kb = w.ids.bands.kpi;
  if (kb != null) w.bandUpdates.push({ updateBanding: { bandedRange: { bandedRangeId: kb, range: gridRange(w.ids, kt, 10) }, fields: 'range' } });

  // По дням
  const dates: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) dates.push(d);
  const gD = new Map((g?.daily ?? []).map((d) => [d.date, d]));
  const yD = new Map((y?.daily ?? []).map((d) => [d.date, d]));
  const oD = new Map((o?.daily ?? []).map((d) => [d.day, d]));
  w.table(
    T('total'),
    dates.map((d) => {
      const a = gD.get(d);
      const b = yD.get(d);
      const e = oD.get(d);
      return [
        serialDate(d),
        blank(gaOk, a?.users ?? 0), blank(gaOk, a?.newUsers ?? 0), blank(gaOk, a?.sessions ?? 0), blank(gaOk, a?.views ?? 0),
        blank(ymOk, b?.users ?? 0), blank(ymOk, b?.newUsers ?? 0), blank(ymOk, b?.visits ?? 0), blank(ymOk, b?.pageviews ?? 0),
        blank(ownOk, e?.visitors ?? 0), blank(ownOk, e?.visits ?? 0), blank(ownOk, e?.views ?? 0),
      ];
    })
  );

  // Яндекс Метрика
  if (y) {
    w.table(T('ym_daily'), dates.map((d) => {
      const b = yD.get(d);
      return [serialDate(d), b?.users ?? 0, b?.newUsers ?? 0, b?.visits ?? 0, b?.pageviews ?? 0, pct100(b?.bounceRate ?? 0), durVal(b?.avgDuration ?? 0), b?.goalReaches ?? 0, pct100(b?.conversionRate ?? 0)];
    }));
    const s = y.totals;
    const pair = (a: number, b: number, f: (x: number) => Cell = (x) => x): Cell[] => [f(a), f(b), deltaVal(a, b)];
    w.table(T('ym_sum'), [
      ['Посетители', ...pair(s.cur.users, s.prev.users)],
      ['Новые посетители', ...pair(s.cur.newUsers, s.prev.newUsers)],
      ['Возвращающиеся (посетители − новые)', ...pair(s.cur.returningUsers, s.prev.returningUsers)],
      ['Визиты', ...pair(s.cur.visits, s.prev.visits)],
      ['Просмотры', ...pair(s.cur.pageviews, s.prev.pageviews)],
      ['Отказы', ...pair(s.cur.bounceRate, s.prev.bounceRate, pct100)],
      ['Ср. время визита', ...pair(s.cur.avgDuration, s.prev.avgDuration, durVal)],
      ['Достижения целей', ...pair(s.cur.goalReaches, s.prev.goalReaches)],
      ['Конверсия в цели', ...pair(s.cur.conversionRate, s.prev.conversionRate, pct100)],
    ]);
  } else if (!c.ymOn) {
    w.table(T('ym_daily'), []);
    w.table(T('ym_sum'), YM_SUM.map((k) => [k.label, '', '', '']));
  }

  // Google Analytics
  if (g) {
    w.table(T('ga_daily'), dates.map((d) => {
      const a = gD.get(d);
      return [serialDate(d), a?.users ?? 0, a?.newUsers ?? 0, a?.returning ?? 0, a?.sessions ?? 0, a?.views ?? 0, a?.engagementRate ?? 0, durVal(a?.avgEngagement ?? 0), a?.keyEvents ?? 0, a?.convRate ?? 0];
    }));
    const s = g.totals;
    const pair = (a: number, b: number, f: (x: number) => Cell = (x) => x): Cell[] => [f(a), f(b), deltaVal(a, b)];
    w.table(T('ga_sum'), [
      ['Активные пользователи', ...pair(s.cur.activeUsers, s.prev.activeUsers)],
      ['Всего пользователей', ...pair(s.cur.totalUsers, s.prev.totalUsers)],
      ['Новые пользователи', ...pair(s.cur.newUsers, s.prev.newUsers)],
      ['Возвращающиеся', ...pair(s.cur.returningUsers, s.prev.returningUsers)],
      ['Сеансы', ...pair(s.cur.sessions, s.prev.sessions)],
      ['Просмотры', ...pair(s.cur.screenPageViews, s.prev.screenPageViews)],
      ['Вовлечённость (engagement rate)', ...pair(s.cur.engagementRate, s.prev.engagementRate)],
      ['Ср. время вовлечения', ...pair(s.cur.avgEngagementTime, s.prev.avgEngagementTime, durVal)],
      ['Ключевые события', ...pair(s.cur.keyEvents, s.prev.keyEvents)],
      ['Конверсия сеансов', ...pair(s.cur.sessionKeyEventRate, s.prev.sessionKeyEventRate)],
    ]);
  } else if (!c.gaOn) {
    w.table(T('ga_daily'), []);
    w.table(T('ga_sum'), GA_SUM.map((k) => [k.label, '', '', '']));
  }

  // Активность по часам
  const hourMap = (rows: Row[] | undefined) => new Map((rows ?? []).map((r) => [Number(r.name), r.value]));
  const gh = hourMap(g?.hours);
  const yh = hourMap(y?.hours);
  const oh = hourMap(o?.cur.hours);
  w.table(T('live_hours'), Array.from({ length: 24 }, (_, h) => [h, blank(gaOk, gh.get(h) ?? 0), blank(ymOk, yh.get(h) ?? 0), blank(ownOk, oh.get(h) ?? 0)]));

  // Источники: фиксированные каналы
  const agg = () => Object.fromEntries(CHANNELS.map((ch) => [ch, [0, 0, 0]])) as Record<Channel, number[]>;
  const gch = agg();
  for (const r of g?.channels ?? []) {
    const k = gaChannel(r.name);
    gch[k][0] += r.value;
    gch[k][1] += r.users;
    gch[k][2] += r.keyEvents;
  }
  const ych = agg();
  for (const r of y?.sources ?? []) {
    const k = ymChannel(r.id);
    ych[k][0] += r.value;
    ych[k][1] += r.users;
    ych[k][2] += r.goals;
  }
  const och = agg();
  for (const r of o?.cur.sources ?? []) och[ownChannel(r.name)][0] += r.value;
  w.table(T('src'), CHANNELS.map((ch) => [
    CHANNEL_RU[ch],
    blank(gaOk, gch[ch][0]), blank(gaOk, gch[ch][1]), blank(gaOk, gch[ch][2]),
    blank(ymOk, ych[ch][0]), blank(ymOk, ych[ch][1]), blank(ymOk, ych[ch][2]),
    blank(ownOk, och[ch][0]),
  ]));
  w.table(T('src_ga'), (g?.sources ?? []).map((r) => [r.name || '(not set)', r.value]));
  w.table(T('src_ym'), (y?.sources ?? []).map((r) => [r.name || 'Не определён', r.value]));
  w.table(T('src_own'), (o?.cur.sources ?? []).slice(0, 20).map((r) => [r.name, r.value]));

  // Страницы
  type Pg = { path: string; title: string; gv: number; gu: number; ge: number; gk: number; yv: number; yu: number; ov: number };
  const pages = new Map<string, Pg>();
  const pg = (path: string) => {
    const k = path || '/';
    let e = pages.get(k);
    if (!e) pages.set(k, (e = { path: k, title: '', gv: 0, gu: 0, ge: 0, gk: 0, yv: 0, yu: 0, ov: 0 }));
    return e;
  };
  for (const r of g?.pages ?? []) Object.assign(pg(r.name), { title: r.title, gv: r.value, gu: r.users, ge: r.engagement, gk: r.keyEvents });
  for (const r of y?.pages ?? []) Object.assign(pg(r.name), { yv: r.value, yu: r.users });
  for (const r of o?.cur.pages ?? []) if (!isAdminPath(r.name)) pg(r.name).ov = r.value;
  const pageRows = [...pages.values()].sort((a, b) => b.gv - a.gv || b.yv - a.yv || b.ov - a.ov).slice(0, 100);
  w.table(T('pages'), pageRows.map((r) => [
    r.path, r.title,
    blank(gaOk, r.gv), blank(gaOk, r.gu), blank(gaOk, r.ge, durVal), blank(gaOk, r.gk),
    blank(ymOk, r.yv), blank(ymOk, r.yu), blank(ownOk, r.ov),
  ]));
  w.table(T('landing'), (g?.landing ?? []).map((r) => [r.name, r.value, r.keyEvents]));

  // Конверсии
  w.table(T('conv'), dates.map((d) => {
    const a = gD.get(d);
    const b = yD.get(d);
    return [serialDate(d), blank(gaOk, a?.keyEvents ?? 0), blank(ymOk, b?.goalReaches ?? 0), blank(gaOk, a?.convRate ?? 0), blank(ymOk, pct100(b?.conversionRate ?? 0))];
  }));
  w.table(T('conv_ga'), (g?.keyEvents ?? []).map((r) => [r.name, r.value]));
  w.table(T('conv_ym'), (y?.goals ?? []).map((r) => [r.name, r.value, pct100(r.conversion)]));

  // Устройства
  const dv = (rows: { name?: string; id?: string; value: number; users?: number; sessions?: number }[] | undefined, key: (r: { name?: string; id?: string }) => string) => {
    const m = new Map<string, number[]>();
    for (const r of rows ?? []) {
      const k = key(r);
      const e = m.get(k) ?? [0, 0];
      e[0] += r.value;
      e[1] += r.users ?? r.sessions ?? 0;
      m.set(k, e);
    }
    return m;
  };
  const gdv = dv(g?.devices, (r) => gaDevice(r.name ?? ''));
  const ydv = dv(y?.devices, (r) => ymDevice(r.id ?? ''));
  const odv = dv(o?.cur.devices, (r) => ownDevice(r.name ?? ''));
  w.table(T('dev'), ['desktop', 'mobile', 'tablet', 'tv', 'other'].map((k) => [
    DEVICE_RU[k],
    blank(gaOk, gdv.get(k)?.[0] ?? 0), blank(gaOk, gdv.get(k)?.[1] ?? 0),
    blank(ymOk, ydv.get(k)?.[0] ?? 0), blank(ymOk, ydv.get(k)?.[1] ?? 0),
    blank(ownOk, odv.get(k)?.[0] ?? 0),
  ]));

  // География
  const geo = new Map<string, number[]>();
  for (const r of g?.countries ?? []) {
    const e = geo.get(r.name) ?? [0, 0, 0, 0];
    e[0] += r.value;
    e[1] += r.sessions;
    geo.set(r.name, e);
  }
  for (const r of y?.countries ?? []) {
    const e = geo.get(r.name) ?? [0, 0, 0, 0];
    e[2] += r.value;
    e[3] += r.users;
    geo.set(r.name, e);
  }
  w.table(T('geo'), [...geo.entries()].sort((a, b) => b[1][0] - a[1][0] || b[1][2] - a[1][2]).slice(0, 50).map(([n, e]) => [
    n || '(not set)', blank(gaOk, e[0]), blank(gaOk, e[1]), blank(ymOk, e[2]), blank(ymOk, e[3]),
  ]));
  const city = new Map<string, number[]>();
  for (const r of g?.cities ?? []) city.set(r.name, [r.value, city.get(r.name)?.[1] ?? 0]);
  for (const r of y?.cities ?? []) city.set(r.name, [city.get(r.name)?.[0] ?? 0, r.value]);
  w.table(T('geo_city'), [...city.entries()].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).slice(0, 50).map(([n, e]) => [n || '(not set)', blank(gaOk, e[0]), blank(ymOk, e[1])]));
}

/** Онлайн и реальное время GA4 */
function writeLive(w: SheetWriter, now: OwnFull['now'] | null, rt: GaRt | null) {
  const stamp = serialTime(Date.now());
  if (now) {
    const last = now.samples[now.samples.length - 1];
    w.cell(`${cellA1('live', 1, 1)}:B4`, [[now.online], [last ? last.active : ''], [stamp]]);
    w.table(T('live_pages'), now.pages.filter((r) => !isAdminPath(r.name)).slice(0, 30).map((r) => [r.name, r.value]));
    w.table(T('live_samples'), now.samples.map((s) => [serialTime(s.at), s.online, s.active]));
    w.cell(cellA1('dash', 7, 13), [[now.online]]);
  }
  if (rt) {
    const t = T('ga_rt');
    w.cell(`${cellA1('ga', t.col + 1, t.row + 1)}:${colA1(t.col + 1)}${t.row + 5}`, [[rt.users5], [rt.users30], [rt.views30], [stamp]]);
    w.table(T('ga_rt_pages'), rt.pages.map((r) => [r.name, r.value]));
    w.cell(cellA1('dash', 1, 13), [[rt.users5]]);
  }
}

/** Лист «Динамика по дням» — вся сохранённая история из базы (новые сверху) */
async function writeHistory(w: SheetWriter) {
  const all: { day: string; source: string; metric: string; dimension: string; value: number }[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await db()
      .from('pn_analytics_daily')
      .select('day, source, metric, dimension, value')
      .order('day', { ascending: false })
      .order('source')
      .order('metric')
      .order('dimension')
      .range(from, from + 999);
    if (error) throw new Error(`История: ${error.message}`);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  w.table(T('hist'), all.map((r) => [
    `${r.day}|${r.source}|${r.metric}|${r.dimension}`,
    serialDate(r.day),
    SRC_RU[r.source] ?? r.source,
    METRIC_RU[r.metric] ?? r.metric,
    r.dimension.replace(/^channel:/, 'канал: ').replace(/^source:/, 'источник: '),
    Number(r.value),
  ]));
  return all.length;
}

// ---------- синхронизация ----------
const KIND_RU: Record<string, string> = { live: 'Онлайн', reports: 'Отчёты', full: 'Полная', create: 'Создание', telegram: 'Telegram' };

async function lastQuota(): Promise<number | null> {
  const { data } = await db()
    .from('pn_analytics_sync_log')
    .select('details, started_at')
    .gte('started_at', new Date(Date.now() - 3600_000).toISOString())
    .not('details->quota_left', 'is', null)
    .order('started_at', { ascending: false })
    .limit(1);
  const v = (data?.[0]?.details as Json | undefined)?.quota_left;
  return typeof v === 'number' ? v : null;
}

async function doLive(s: Settings): Promise<{ message: string; errors: string[]; details: Json }> {
  const errors: string[] = [];
  const g = await getConn('google');
  const rt = g?.tokens_enc && g.resource_id ? await cached('ga:realtime', 45_000, gaRealtime).catch((e) => (errors.push(`GA4: ${e.message}`), null)) : null;
  const nowRes = await db().rpc('pn_live_now');
  if (nowRes.error) errors.push(`Свой мониторинг: ${nowRes.error.message}`);
  const now = nowRes.error ? null : (nowRes.data as OwnFull['now']);
  const w = new SheetWriter(s.sheet_gids!);
  writeLive(w, now, rt);
  await w.flush(s.sheet_id!);
  return { message: `онлайн: ${now?.online ?? '—'}, GA4 за 5 мин: ${rt?.users5 ?? '—'}`, errors, details: {} };
}

async function doReports(s: Settings, full: boolean, trigger: string): Promise<{ message: string; errors: string[]; details: Json }> {
  gaQuotaLeft = null;
  const q = trigger === 'cron' ? await lastQuota() : null;
  const skipGa = q != null && q < 500;
  const p = period({ from: addDays(todayTz(), -(s.report_days - 1)), to: todayTz() });
  const c = await collect(p, { skipGa });
  const rt = c.gaOn && !skipGa ? await cached('ga:realtime', 45_000, gaRealtime).catch(() => null) : null;
  let saved = await upsertHistory(c);
  // Полное обновление: история за 90 дней (если период отчёта короче)
  if (full && p.days < 90) {
    const c90 = await collect(period({ range: '90d' }), { skipGa });
    saved += await upsertHistory(c90);
    c.errors.push(...c90.errors.filter((e) => !c.errors.includes(e)));
  }
  const w = new SheetWriter(s.sheet_gids!);
  writeReports(w, c, rt);
  if (c.o) writeLive(w, c.o.now, rt);
  let hist = 0;
  if (full) {
    hist = await writeHistory(w);
    // Оформление, добавленное после создания таблицы: KPI по центру строки (безопасно повторять)
    const d = w.ids.sheets.dash;
    w.bandUpdates.push({
      repeatCell: {
        range: { sheetId: d, startRowIndex: 4, endRowIndex: 14, startColumnIndex: 0, endColumnIndex: 11 },
        cell: { userEnteredFormat: { verticalAlignment: 'MIDDLE' } },
        fields: 'userEnteredFormat.verticalAlignment',
      },
    });
  }
  await w.flush(s.sheet_id!);
  return {
    message: `период ${ruDate(p.from)}–${ruDate(p.to)}; в историю записано ${saved} значений${full ? `, лист истории: ${hist} строк` : ''}${c.notes.length ? '; ' + c.notes.join(', ') : ''}`,
    errors: c.errors,
    details: { quota_left: gaQuotaLeft, saved, hist },
  };
}

/** Одна синхронизация: журнал, счётчик ошибок, уведомление в Telegram при повторных сбоях */
async function runSync(kind: 'live' | 'reports' | 'full', trigger: 'manual' | 'cron') {
  const s = await getSettings();
  if (!s.sheet_id || !s.sheet_gids) throw new HttpError(409, 'Google Таблица ещё не создана');
  const started = new Date();
  const { data: logRow } = await db().from('pn_analytics_sync_log').insert({ kind, trigger, started_at: started.toISOString() }).select('id').single();
  let ok = true;
  let message = '';
  let details: Json = {};
  try {
    const r = kind === 'live' ? await doLive(s) : await doReports(s, kind === 'full', trigger);
    details = r.details;
    message = r.message;
    if (r.errors.length) {
      ok = false;
      message = `${r.errors.join('; ')} · ${message}`;
    }
  } catch (e) {
    ok = false;
    message = (e as Error).message || 'Ошибка';
  }
  const finished = new Date();
  const secs = (finished.getTime() - started.getTime()) / 1000;
  if (logRow) await db().from('pn_analytics_sync_log').update({ finished_at: finished.toISOString(), ok, message, details }).eq('id', logRow.id);

  const at = finished.toISOString();
  const patch: Partial<Settings> =
    kind === 'live' ? { last_live_at: at } : kind === 'full' ? { last_full_at: at, last_reports_at: at } : { last_reports_at: at };
  if (ok) Object.assign(patch, { last_ok_at: at, last_error: null, fail_count: 0, alert_sent: false });
  else Object.assign(patch, { last_error: message.slice(0, 500), fail_count: s.fail_count + 1 });
  await saveSettings(patch);
  if (!ok && s.fail_count + 1 >= 2 && !s.alert_sent) {
    const sent = await tgSend(`<b>Pelta Nera: аналитика не обновляется</b>\n${tgEsc(message.slice(0, 600))}\n\nПодробности: админка → Google Sheets → журнал.`).catch(() => false);
    if (sent) await saveSettings({ alert_sent: true });
  }
  // Строка в лист «История обновлений»
  await appendLog(s, [serialTime(started), KIND_RU[kind], trigger === 'cron' ? 'авто' : 'вручную', ok ? 'успешно' : 'ошибка', Math.round(secs * 10) / 10, message.slice(0, 900)]).catch(() => {});
  return { ok, message, seconds: secs };
}

async function appendLog(s: Settings, row: Cell[]) {
  if (!s.sheet_id || !s.sheet_gids) return;
  const t = T('log');
  const r = await gapi<{ updates?: { updatedRange?: string } }>(
    'POST',
    `${SHEETS_API}/${s.sheet_id}/values/${encodeURIComponent(`${q(sheetTitle('log'))}!A2:F`)}:append?valueInputOption=RAW&insertDataOption=OVERWRITE`,
    { values: [row] }
  );
  const last = Number(r.updates?.updatedRange?.match(/(\d+)$/)?.[1] ?? 0);
  const band = s.sheet_gids.bands.log;
  if (last > 1 && band != null) {
    const n = Math.min(last - 1, t.max);
    await gapi('POST', `${SHEETS_API}/${s.sheet_id}:batchUpdate`, {
      requests: [
        { updateBanding: { bandedRange: { bandedRangeId: band, range: gridRange(s.sheet_gids, t, n) }, fields: 'range' } },
        { setBasicFilter: { filter: { range: gridRange(s.sheet_gids, t, n) } } },
      ],
    });
  }
}

/** Вызов по расписанию каждые 5 минут: решает, что пора обновить */
async function tick() {
  const s = await getSettings();
  const sh = await getConn('sheets');
  if (!s.sheet_id || !sh?.tokens_enc) return 'таблица не подключена';
  if (s.sync_minutes === 0 && !s.live_to_sheet) return 'автообновление выключено';
  const ago = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);
  const done: string[] = [];
  if (s.sync_minutes > 0) {
    const lastFullDay = s.last_full_at ? new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(s.last_full_at)) : null;
    if (hourTz() >= 1 && lastFullDay !== todayTz()) {
      await runSync('full', 'cron');
      return 'full';
    }
    const wait = s.fail_count > 0 ? Math.min(s.sync_minutes, 15) : s.sync_minutes;
    if (ago(s.last_reports_at) >= wait - 2) {
      await runSync('reports', 'cron');
      done.push('reports');
    }
  }
  if (s.live_to_sheet && ago(s.last_live_at) >= 4) {
    await runSync('live', 'cron');
    done.push('live');
  }
  return done.join(',') || 'нечего обновлять';
}

// ---------- Telegram ----------
const tgEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function tgConfig(): Promise<{ bot_token: string; chat_id: string } | null> {
  const { data } = await db().from('pn_tg_alerts_config').select('bot_token, chat_id').eq('id', 1).maybeSingle();
  return (data as { bot_token: string; chat_id: string } | null) ?? null;
}
async function tgSend(text: string): Promise<boolean> {
  const c = await tgConfig();
  if (!c) return false;
  const res = await fetchRetry(`https://api.telegram.org/bot${c.bot_token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: c.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram: ${j.description || res.status}`);
  return true;
}
async function tgDoc(bytes: Uint8Array<ArrayBuffer>, filename: string, caption: string) {
  const c = await tgConfig();
  if (!c) return false;
  const form = new FormData();
  form.append('chat_id', c.chat_id);
  form.append('caption', caption);
  form.append('parse_mode', 'HTML');
  form.append('document', new Blob([bytes], { type: 'application/pdf' }), filename);
  const res = await fetch(`https://api.telegram.org/bot${c.bot_token}/sendDocument`, { method: 'POST', body: form });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram: ${j.description || res.status}`);
  return true;
}

const fmtN = (n: number) => Math.round(n).toLocaleString('ru-RU');
const fmtD = (cur: number, prev: number) => (prev ? ` (вчера ${fmtN(prev)}, ${cur >= prev ? '+' : ''}${(((cur - prev) / prev) * 100).toFixed(0)}%)` : prev === 0 && cur ? ' (вчера 0)' : '');
const fmtSec = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const ruLong = (d: string) => `${Number(d.slice(8, 10))} ${RU_MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** Отчёт за день: свой мониторинг (точно), GA4 и Метрика (если подключены), ссылка и PDF таблицы */
async function dailyTelegram(trigger: 'manual' | 'cron') {
  const s = await getSettings();
  const day = todayTz();
  if (trigger === 'cron' && (!s.tg_daily || s.last_tg_date === day)) return { ok: true, message: 'уже отправлен или выключен' };
  const cfg = await tgConfig();
  if (!cfg) throw new HttpError(409, 'Telegram-бот не настроен (таблица pn_tg_alerts_config)');
  const started = new Date();
  const yest = addDays(day, -1);
  const lines: string[] = [`<b>Pelta Nera — итоги дня</b>`, `${ruLong(day)}, Ташкент · сравнение со вчера`, ''];
  const errors: string[] = [];

  // Свой мониторинг
  const sb = db();
  const [o1, o0, now] = await Promise.all([
    sb.rpc('pn_live_breakdown', { p_from: day, p_to: day }),
    sb.rpc('pn_live_breakdown', { p_from: yest, p_to: yest }),
    sb.rpc('pn_live_now'),
  ]);
  if (o1.error || o0.error) errors.push('свой мониторинг недоступен');
  else {
    const a = o1.data as OwnBreak;
    const b = o0.data as OwnBreak;
    lines.push('<b>Свой мониторинг</b> (без задержки)');
    lines.push(`Посетители: ${fmtN(a.visitors)}${fmtD(a.visitors, b.visitors)}`);
    lines.push(`Визиты: ${fmtN(a.visits)}${fmtD(a.visits, b.visits)}`);
    lines.push(`Просмотры: ${fmtN(a.views)}${fmtD(a.views, b.views)}`);
    if (a.visits) lines.push(`Ср. длительность визита: ${fmtSec(a.avg_duration)}`);
    if (!now.error) lines.push(`Сейчас на сайте: ${(now.data as { online: number }).online}`);
    const pgs = a.pages.filter((r) => !isAdminPath(r.name));
    if (pgs.length) lines.push(`Страницы: ${pgs.slice(0, 5).map((r) => `${tgEsc(r.name)} — ${r.value}`).join(', ')}`);
    if (a.sources.length) lines.push(`Источники: ${a.sources.slice(0, 5).map((r) => `${tgEsc(r.name)} — ${r.value}`).join(', ')}`);
    lines.push('');
  }

  // GA4
  const gConn = await getConn('google');
  if (gConn?.tokens_enc && gConn.resource_id) {
    try {
      const r = await ga('batchRunReports', {
        requests: [
          { dateRanges: [{ startDate: day, endDate: day, name: 'cur' }, { startDate: yest, endDate: yest, name: 'prev' }], metrics: ['activeUsers', 'sessions', 'screenPageViews', 'keyEvents'].map((name) => ({ name })) },
          { dateRanges: [{ startDate: day, endDate: day }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: '5' },
        ],
      });
      const [t, ch] = r.reports as GaResp[];
      const get = (range: string, i: number) => num((t.rows ?? []).find((x) => x.dimensionValues?.[0]?.value === range)?.metricValues[i]?.value);
      lines.push('<b>Google Analytics 4</b> (за сегодня GA4 досчитывает данные до 24–48 ч)');
      lines.push(`Пользователи: ${fmtN(get('cur', 0))}${fmtD(get('cur', 0), get('prev', 0))}`);
      lines.push(`Сеансы: ${fmtN(get('cur', 1))} · Просмотры: ${fmtN(get('cur', 2))} · Ключевые события: ${fmtN(get('cur', 3))}`);
      const chs = gaRows(ch);
      if (chs.length) lines.push(`Каналы: ${chs.map((x) => `${tgEsc(x.name)} — ${x.value}`).join(', ')}`);
      lines.push('');
    } catch (e) {
      errors.push(`GA4: ${(e as Error).message}`);
    }
  }

  // Яндекс Метрика
  const yConn = await getConn('yandex');
  if (yConn?.tokens_enc && yConn.resource_id) {
    try {
      const m = 'ym:s:users,ym:s:visits,ym:s:pageviews,ym:s:sumGoalReachesAny';
      const [a, b, src] = await Promise.all([
        ym('/stat/v1/data', { date1: day, date2: day, metrics: m, accuracy: 'full' }) as Promise<YmResp>,
        ym('/stat/v1/data', { date1: yest, date2: yest, metrics: m, accuracy: 'full' }) as Promise<YmResp>,
        ym('/stat/v1/data', { date1: day, date2: day, dimensions: 'ym:s:lastTrafficSource', metrics: 'ym:s:visits', sort: '-ym:s:visits', limit: '5' }) as Promise<YmResp>,
      ]);
      const x = (r: YmResp, i: number) => num(r.totals?.[i]);
      lines.push('<b>Яндекс Метрика</b>');
      lines.push(`Посетители: ${fmtN(x(a, 0))}${fmtD(x(a, 0), x(b, 0))}`);
      lines.push(`Визиты: ${fmtN(x(a, 1))} · Просмотры: ${fmtN(x(a, 2))} · Цели: ${fmtN(x(a, 3))}`);
      const ss = (src.data ?? []).map((d) => `${tgEsc(d.dimensions[0]?.name ?? '')} — ${num(d.metrics[0])}`);
      if (ss.length) lines.push(`Источники: ${ss.join(', ')}`);
      lines.push('');
    } catch (e) {
      errors.push(`Метрика: ${(e as Error).message}`);
    }
  }

  if (errors.length) lines.push(`Не удалось получить: ${tgEsc(errors.join('; '))}`, '');
  if (s.sheet_url) lines.push(`Таблица: <a href="${s.sheet_url}">Website Analytics Dashboard</a>`);
  await tgSend(lines.join('\n').slice(0, 4000));

  // PDF Dashboard (если таблица подключена): сначала освежить отчёты, если они старше 30 минут
  let pdf = 'нет таблицы';
  const sh = await getConn('sheets');
  if (s.sheet_id && s.sheet_gids && sh?.tokens_enc) {
    try {
      if (!s.last_reports_at || Date.now() - Date.parse(s.last_reports_at) > 30 * 60000) await runSync('reports', trigger);
      const { token } = await accessToken('sheets');
      const url = `https://docs.google.com/spreadsheets/d/${s.sheet_id}/export?format=pdf&gid=${s.sheet_gids.sheets.dash}&size=A4&portrait=false&fitw=true&gridlines=false&printtitle=false&sheetnames=false&pagenum=UNDEFINED&top_margin=0.3&bottom_margin=0.3&left_margin=0.3&right_margin=0.3`;
      const res = await fetchRetry(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`экспорт PDF: ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      await tgDoc(bytes, `pelta-nera-dashboard-${day}.pdf`, `Dashboard за ${s.report_days} дн. (до ${ruDate(day)})`);
      pdf = 'PDF отправлен';
    } catch (e) {
      pdf = `PDF не отправлен: ${(e as Error).message}`;
    }
  }
  if (trigger === 'cron') await saveSettings({ last_tg_date: day });
  const message = `отчёт за ${ruDate(day)} отправлен; ${pdf}${errors.length ? '; ' + errors.join('; ') : ''}`;
  await db().from('pn_analytics_sync_log').insert({ kind: 'telegram', trigger, started_at: started.toISOString(), finished_at: new Date().toISOString(), ok: !errors.length, message });
  return { ok: !errors.length, message };
}

// ---------- проверка подключения ----------
async function check(p: Provider) {
  const now = new Date().toISOString();
  try {
    let message = '';
    if (p === 'google') {
      const r = (await ga('runReport', { dateRanges: [{ startDate: '27daysAgo', endDate: 'today' }], metrics: [{ name: 'activeUsers' }], returnPropertyQuota: true })) as GaResp;
      message = `API доступен, активных пользователей за 28 дней: ${num(r.rows?.[0]?.metricValues[0]?.value)}${gaQuotaLeft != null ? `, остаток квоты: ${gaQuotaLeft} токенов в час` : ''}`;
    } else if (p === 'yandex') {
      const r = await ym('/management/v1/counter/{id}');
      const c = r.counter ?? {};
      const code = c.code_status === 'CS_OK' ? 'код на сайте найден' : `код на сайте: ${c.code_status ?? 'неизвестно'}`;
      message = `Счётчик «${c.name ?? ''}» (${c.site2?.site ?? c.site ?? ''}): ${code}`;
    } else {
      const about = await gapi<{ user?: { emailAddress?: string } }>('GET', 'https://www.googleapis.com/drive/v3/about?fields=user');
      const s = await getSettings();
      let sheet = 'таблица ещё не создана';
      if (s.sheet_id) {
        const meta = await gapi<{ properties?: { title?: string } }>('GET', `${SHEETS_API}/${s.sheet_id}?fields=properties.title`);
        sheet = `таблица «${meta.properties?.title ?? ''}» доступна`;
      }
      message = `Google Drive доступен (${about.user?.emailAddress ?? 'аккаунт'}), ${sheet}`;
    }
    await saveConn(p, { checked_at: now, check_ok: true, check_message: message });
  } catch (e) {
    await saveConn(p, { checked_at: now, check_ok: false, check_message: (e as Error).message });
  }
  return publicConn(await getConn(p));
}

// ---------- OAuth ----------
async function oauthStart(p: Provider, userId: string, returnTo: string) {
  if (!configured(p)) throw new HttpError(409, 'На сервере не заданы ключи OAuth-приложения');
  const r = /^\/((ru|uz)\/)?admin$/.test(returnTo) ? returnTo : '/admin';
  // state подписан ключом сервера и живёт 10 минут: защита от подделки запроса (CSRF)
  const state = await signState({ p, u: userId, r, e: Date.now() + 10 * 60_000, n: crypto.randomUUID() });
  const c = CONFIG[cred(p)];
  const url = new URL(c.authUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', c.id());
  url.searchParams.set('redirect_uri', redirectUri(p));
  url.searchParams.set('state', state);
  if (cred(p) === 'google') {
    url.searchParams.set('scope', SCOPE[p]);
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
  } else {
    url.searchParams.set('force_confirm', 'yes');
  }
  return { url: url.toString() };
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const background = (p: Promise<unknown>) => {
  const safe = p.catch((e) => console.error(e));
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(safe);
};

async function oauthCallback(path: 'google' | 'yandex', url: URL): Promise<Response> {
  let back = '/admin';
  const go = (q: string) => Response.redirect(`${SITE()}${back}?${q}`, 302);
  try {
    const st = await readState(url.searchParams.get('state') ?? '');
    back = st.r;
    const p = st.p;
    if (cred(p) !== path) throw new Error('неверный адрес возврата');
    const err = url.searchParams.get('error');
    if (err) throw new Error(err === 'access_denied' ? 'доступ не разрешён' : err);
    const code = url.searchParams.get('code');
    if (!code) throw new Error('нет кода авторизации');
    // Только администратор мог начать подключение
    const { data: adm } = await db().from('pn_admins').select('user_id').eq('user_id', st.u).maybeSingle();
    if (!adm) throw new Error('нет прав администратора');
    if (path === 'google') {
      const granted = url.searchParams.get('scope') ?? '';
      const need = p === 'sheets' ? 'drive.file' : 'analytics.readonly';
      if (granted && !granted.includes(need)) throw new Error('не выдано нужное разрешение — отметьте галочку доступа и подключите снова');
    }

    const t = await tokenRequest(p, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(p) });
    let account: string | null = null;
    if (cred(p) === 'google' && t.id_token) {
      try {
        account = JSON.parse(dec.decode(unb64u(t.id_token.split('.')[1]))).email ?? null;
      } catch {
        /* без e-mail */
      }
      if (!t.refresh_token) throw new Error('Google не выдал долгосрочный доступ — отключите доступ приложения в аккаунте Google и подключите снова');
    }
    if (p === 'yandex') {
      try {
        const info = await fetch('https://login.yandex.ru/info?format=json', { headers: { Authorization: `OAuth ${t.access_token}` } });
        if (info.ok) account = (await info.json()).login ?? null;
      } catch {
        /* без логина */
      }
    }
    const tokens: Tokens = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at };
    await saveConn(p, {
      tokens_enc: await encrypt(tokens),
      token_expires_at: new Date(t.expires_at).toISOString(),
      account: account ?? (p === 'yandex' ? 'Яндекс ID' : null),
      connected_at: new Date().toISOString(),
      connected_by: st.u,
      check_ok: null,
      check_message: null,
    });
    if (p !== 'sheets') {
      await clearCache(p === 'google' ? 'ga:' : 'ym:');
      const conn = await getConn(p);
      if (conn?.resource_id) await check(p);
      return go(`connected=${p}`);
    }
    // Google Таблицы: при первом подключении — создать таблицу и заполнить её в фоне
    const s = await getSettings();
    let created = false;
    if (s.sheet_id) {
      const ok = await gapi('GET', `${SHEETS_API}/${s.sheet_id}?fields=spreadsheetId`).then(() => true).catch(() => false);
      if (!ok) await saveSettings({ sheet_id: null, sheet_url: null, sheet_gids: null });
    }
    if (!s.sheet_id || !(await getSettings()).sheet_id) {
      const started = new Date().toISOString();
      const r = await createSpreadsheet(s.folder_name);
      await db().from('pn_analytics_sync_log').insert({ kind: 'create', trigger: 'manual', started_at: started, finished_at: new Date().toISOString(), ok: true, message: `создана таблица ${r.url}${r.note}` });
      created = true;
    }
    background(runSync('full', 'manual'));
    await check('sheets');
    return go(`connected=sheets${created ? '&created=1' : ''}`);
  } catch (e) {
    const msg = (e as Error).message || '';
    if (/неверная подпись|нет прав администратора|Unexpected|JSON|base64/i.test(msg)) secLog('oauth_callback_denied', { provider: path, reason: msg.slice(0, 60) });
    return go(`oauth_error=${encodeURIComponent(msg).slice(0, 300)}`);
  }
}

async function disconnect(p: Provider) {
  const conn = await getConn(p);
  if (conn?.tokens_enc) {
    try {
      const t = await decrypt<Tokens>(conn.tokens_enc);
      if (cred(p) === 'google') {
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.refresh_token || t.access_token)}`, { method: 'POST' });
      } else {
        await fetch('https://oauth.yandex.ru/revoke_token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ access_token: t.access_token, client_id: CONFIG.yandex.id(), client_secret: CONFIG.yandex.secret() }),
        });
      }
    } catch {
      /* токен уже недействителен — просто удаляем */
    }
  }
  await saveConn(p, { tokens_enc: null, token_expires_at: null, account: null, connected_at: null, connected_by: null, check_ok: null, check_message: null, checked_at: null });
  if (p !== 'sheets') await clearCache(p === 'google' ? 'ga:' : 'ym:');
  return { ok: true };
}

// ---------- вход администратора ----------
/** Журнал безопасности (pn_security_log). Без токенов, кодов и ключей. */
function secLog(kind: string, details: Record<string, unknown> = {}, userId: string | null = null) {
  background(Promise.resolve(db().rpc('pn_sec_log', { p_kind: kind, p_user: userId, p_details: details })));
}

async function requireAdmin(req: Request, action: string): Promise<string> {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt || jwt.length > 4000) throw new HttpError(401, 'Нужен вход');
  const { data, error } = await db().auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, 'Вход истёк — войдите снова');
  const { data: adm } = await db().from('pn_admins').select('user_id').eq('user_id', data.user.id).maybeSingle();
  if (!adm) {
    // Вошедший пользователь без прав пытается вызвать API админки
    secLog('admin_denied', { via: 'pn-analytics', action: String(action ?? '').slice(0, 40) }, data.user.id);
    throw new HttpError(403, 'Нет прав администратора');
  }
  return data.user.id;
}

const isProvider = (p: unknown): p is Provider => p === 'google' || p === 'yandex' || p === 'sheets';

async function status() {
  const [g, y, sh, s, tg] = await Promise.all([
    getConn('google'),
    getConn('yandex'),
    getConn('sheets'),
    getSettings().catch(() => null),
    tgConfig().catch(() => null),
  ]);
  return {
    configured: { google: configured('google'), yandex: configured('yandex'), sheets: configured('sheets') },
    google: publicConn(g),
    yandex: publicConn(y),
    sheets: publicConn(sh),
    settings: s ? publicSettings(s) : null,
    telegram: { configured: !!tg },
    redirect: { google: redirectUri('google'), yandex: redirectUri('yandex'), sheets: redirectUri('sheets') },
  };
}

async function updateSettings(body: Json) {
  const patch: Partial<Settings> = {};
  if (body.sync_minutes != null) {
    const v = Number(body.sync_minutes);
    if (![0, 15, 30, 60, 180, 360, 1440].includes(v)) throw new HttpError(400, 'Неверная периодичность');
    patch.sync_minutes = v;
  }
  if (body.report_days != null) {
    const v = Number(body.report_days);
    if (![7, 14, 28, 30, 90].includes(v)) throw new HttpError(400, 'Неверный период отчёта');
    patch.report_days = v;
  }
  if (typeof body.live_to_sheet === 'boolean') patch.live_to_sheet = body.live_to_sheet;
  if (typeof body.tg_daily === 'boolean') patch.tg_daily = body.tg_daily;
  if (body.folder_name !== undefined) {
    const f = String(body.folder_name ?? '').trim().slice(0, 100);
    patch.folder_name = f || null;
  }
  await saveSettings(patch);
  return publicSettings(await getSettings());
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const h = cors(req.headers.get('Origin'));
  // Ответы с данными админки и токенами не кэшируются ни браузером, ни прокси
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });

  const cb = url.pathname.match(/\/oauth\/(google|yandex)\/?$/);
  if (req.method === 'GET' && cb) return oauthCallback(cb[1] as 'google' | 'yandex', url);
  if (req.method !== 'POST') return json({ error: 'Метод не поддерживается' }, 405);

  // Вызов по расписанию (pg_cron → pg_net): ключ из pn_analytics_settings
  if (/\/cron\/?$/.test(url.pathname)) {
    try {
      const s = await getSettings();
      if (!safeEqual(req.headers.get('x-pn-cron') ?? '', s.cron_token)) {
        secLog('cron_forbidden', {});
        return json({ error: 'forbidden' }, 403);
      }
      const body = await req.json().catch(() => ({}));
      if (body.task === 'telegram') return json(await dailyTelegram('cron'));
      return json({ done: await tick() });
    } catch (e) {
      console.error(e);
      // Текст внутренней ошибки наружу не отдаём
      return json({ error: 'internal' }, 500);
    }
  }

  try {
    const body = await req.json().catch(() => ({}));
    const userId = await requireAdmin(req, body?.action);
    const p = body.provider;
    switch (body.action) {
      case 'status':
        return json(await status());
      case 'oauth_start':
        if (!isProvider(p)) throw new HttpError(400, 'Неизвестный сервис');
        return json(await oauthStart(p, userId, String(body.return_to || '/admin')));
      case 'set_resource': {
        if (p !== 'google' && p !== 'yandex') throw new HttpError(400, 'Неизвестный сервис');
        const id = String(body.id ?? '').trim();
        if (!/^\d{4,15}$/.test(id)) throw new HttpError(400, 'Нужны только цифры');
        await saveConn(p, { resource_id: id, check_ok: null, check_message: null });
        await clearCache(p === 'google' ? 'ga:' : 'ym:');
        const conn = await getConn(p);
        return json(conn?.tokens_enc ? await check(p) : publicConn(conn));
      }
      case 'check':
        if (!isProvider(p)) throw new HttpError(400, 'Неизвестный сервис');
        return json(await check(p));
      case 'disconnect':
        if (!isProvider(p)) throw new HttpError(400, 'Неизвестный сервис');
        return json(await disconnect(p));
      case 'ga_report': {
        const per = period(body);
        return json(await cached(`ga:full:${per.from}:${per.to}`, 10 * 60_000, () => gaFull(per)));
      }
      case 'ga_realtime':
        return json(await cached('ga:realtime', 45_000, gaRealtime));
      case 'ym_report': {
        const per = period(body);
        const pages = Math.min(Math.max(Number(body.pages) || 60, 10), 200);
        return json(await cached(`ym:full:${per.from}:${per.to}:${pages}`, 10 * 60_000, () => ymFull(per, pages)));
      }
      case 'sheets_settings':
        return json(await updateSettings(body));
      case 'sheets_create': {
        const s = await getSettings();
        if (s.sheet_id && !body.force) {
          const ok = await gapi('GET', `${SHEETS_API}/${s.sheet_id}?fields=spreadsheetId`).then(() => true).catch(() => false);
          if (ok) return json({ url: s.sheet_url, existing: true });
        }
        const started = new Date().toISOString();
        const r = await createSpreadsheet(s.folder_name);
        await db().from('pn_analytics_sync_log').insert({ kind: 'create', trigger: 'manual', started_at: started, finished_at: new Date().toISOString(), ok: true, message: `создана таблица ${r.url}${r.note}` });
        background(runSync('full', 'manual'));
        return json({ url: r.url, existing: false });
      }
      case 'sheets_sync': {
        const kind = ['live', 'reports', 'full'].includes(body.kind) ? body.kind : 'reports';
        return json(await runSync(kind, 'manual'));
      }
      case 'sheets_unlink':
        await saveSettings({ sheet_id: null, sheet_url: null, sheet_title: null, sheet_gids: null, folder_id: null });
        return json({ ok: true });
      case 'sheets_log': {
        const { data } = await db().from('pn_analytics_sync_log').select('id, started_at, finished_at, kind, trigger, ok, message').order('started_at', { ascending: false }).limit(40);
        return json({ log: data ?? [] });
      }
      case 'tg_test':
        return json(await dailyTelegram('manual'));
      default:
        throw new HttpError(400, 'Неизвестное действие');
    }
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json({ error: (e as Error).message || 'Ошибка сервера' }, status);
  }
});
