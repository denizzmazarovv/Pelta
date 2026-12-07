/**
 * Pelta Nera — аналитика для админки (/admin): Google Analytics 4 и Яндекс Метрика.
 *
 * Сайт → POST { action, ... } с токеном входа администратора (проверяется: вход + таблица pn_admins).
 *   status                         — подключения, без токенов
 *   oauth_start { provider }       — адрес входа Google / Яндекса (OAuth 2.0)
 *   set_resource { provider, id }  — GA4 Property ID / номер счётчика Метрики
 *   check { provider }             — проверить доступ к API
 *   disconnect { provider }        — отозвать и удалить токены
 *   ga_report { range }            — GA4 Data API (runReport): пользователи, сеансы, источники, гео, устройства, страницы, события
 *   ga_realtime                    — GA4 Realtime API: активные за 5 и 30 минут, страницы, события, устройства, страны
 *   ym_report { range, pages? }    — API отчётов Метрики
 * Google / Яндекс → GET /pn-analytics/oauth/google|yandex?code&state — возврат после входа: токены
 *   шифруются (AES-GCM) и сохраняются в pn_analytics_connections (доступ только у service_role).
 *
 * Квоты: отчёты кэшируются (GA4 и Метрика — 10 минут, реальное время — 45 секунд) в pn_analytics_cache.
 *
 * Секреты (Edge Functions → Secrets):
 *   ANALYTICS_SECRET      — необязательно: своя случайная строка ≥ 32 символов для шифрования токенов
 *                           и подписи state; без него используется SUPABASE_SERVICE_ROLE_KEY
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET — OAuth-клиент Google Cloud (тип «Веб-приложение»)
 *   YANDEX_CLIENT_ID, YANDEX_CLIENT_SECRET — приложение на oauth.yandex.ru (доступ metrika:read)
 *   SITE_URL              — необязательно, по умолчанию https://peltanera.com
 * SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY Supabase подставляет сам.
 * Функция развёрнута с выключенной проверкой JWT (verify_jwt = false): возврат из OAuth приходит
 * без токена Supabase; все остальные запросы функция проверяет сама.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

type Provider = 'google' | 'yandex';
type Row = { name: string; value: number };
type Tokens = { access_token: string; refresh_token?: string; expires_at: number };

const env = (k: string) => Deno.env.get(k) ?? '';
const SITE = () => (env('SITE_URL') || 'https://peltanera.com').replace(/\/+$/, '');
const BASE = () => `${env('SUPABASE_URL').replace(/\/+$/, '')}/functions/v1/pn-analytics`;
const redirectUri = (p: Provider) => `${BASE()}/oauth/${p}`;
const db = () => createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });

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

async function signState(payload: Record<string, unknown>): Promise<string> {
  const { hmac } = await keys();
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmac, enc.encode(body)));
  return `${body}.${b64u(sig)}`;
}

async function readState(state: string): Promise<{ p: Provider; u: string; r: string; e: number }> {
  const { hmac } = await keys();
  const [body, sig] = (state || '').split('.');
  if (!body || !sig || !(await crypto.subtle.verify('HMAC', hmac, unb64u(sig), enc.encode(body)))) throw new Error('неверная подпись');
  const st = JSON.parse(dec.decode(unb64u(body)));
  if (Date.now() > st.e) throw new Error('ссылка устарела, попробуйте ещё раз');
  return st;
}

// ---------- провайдеры ----------
const CONFIG = {
  google: {
    id: () => env('GOOGLE_CLIENT_ID'),
    secret: () => env('GOOGLE_CLIENT_SECRET'),
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email https://www.googleapis.com/auth/analytics.readonly',
  },
  yandex: {
    id: () => env('YANDEX_CLIENT_ID'),
    secret: () => env('YANDEX_CLIENT_SECRET'),
    authUrl: 'https://oauth.yandex.uz/authorize',
    tokenUrl: 'https://oauth.yandex.ru/token',
    scope: '',
  },
} as const;

const configured = (p: Provider) => !!CONFIG[p].id() && !!CONFIG[p].secret();

async function tokenRequest(p: Provider, params: Record<string, string>): Promise<Tokens & { id_token?: string }> {
  const res = await fetch(CONFIG[p].tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: CONFIG[p].id(), client_secret: CONFIG[p].secret() }),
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

/** Действующий токен доступа (обновляется сам, когда истекает) */
async function accessToken(p: Provider): Promise<{ token: string; conn: ConnRow }> {
  const conn = await getConn(p);
  if (!conn?.tokens_enc) throw new HttpError(409, p === 'google' ? 'Google Analytics не подключён' : 'Яндекс Метрика не подключена');
  let t: Tokens;
  try {
    t = await decrypt<Tokens>(conn.tokens_enc);
  } catch {
    throw new HttpError(409, 'Ключ шифрования на сервере изменился — переподключите аккаунт');
  }
  if (t.expires_at - Date.now() < 60_000) {
    if (!t.refresh_token) throw new HttpError(409, 'Срок доступа истёк — переподключите аккаунт');
    try {
      const n = await tokenRequest(p, { grant_type: 'refresh_token', refresh_token: t.refresh_token });
      t = { access_token: n.access_token, refresh_token: n.refresh_token || t.refresh_token, expires_at: n.expires_at };
      await saveConn(p, { tokens_enc: await encrypt(t), token_expires_at: new Date(t.expires_at).toISOString() });
    } catch (e) {
      await saveConn(p, { check_ok: false, check_message: `Не удалось обновить доступ: ${(e as Error).message}`, checked_at: new Date().toISOString() });
      throw new HttpError(409, 'Доступ отозван или истёк — переподключите аккаунт');
    }
  }
  return { token: t.access_token, conn };
}

// ---------- кэш ----------
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T & { cached: boolean; fetched_at: string }> {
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
const GA_DATES: Record<string, { startDate: string; endDate: string }> = {
  today: { startDate: 'today', endDate: 'today' },
  '7d': { startDate: '6daysAgo', endDate: 'today' },
  '28d': { startDate: '27daysAgo', endDate: 'today' },
};

async function ga(path: string, body: unknown) {
  const { token, conn } = await accessToken('google');
  if (!conn.resource_id) throw new HttpError(409, 'Укажите GA4 Property ID');
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${conn.resource_id}:${path}`, {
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
  return j;
}

type GaResp = { rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[] };
const gaRows = (r: GaResp, metric = 0): Row[] =>
  (r.rows ?? []).map((x) => ({ name: x.dimensionValues?.[0]?.value ?? '', value: Number(x.metricValues[metric]?.value) || 0 }));

function gaReq(range: string, dim: string | null, metric: string, limit = 10, extra: Record<string, unknown> = {}) {
  return {
    dateRanges: [GA_DATES[range]],
    ...(dim ? { dimensions: [{ name: dim }] } : {}),
    metrics: [{ name: metric }],
    ...(dim ? { orderBys: [{ metric: { metricName: metric }, desc: true }], limit: String(limit) } : {}),
    ...extra,
  };
}

async function gaReport(range: string) {
  if (!GA_DATES[range]) throw new HttpError(400, 'Неизвестный период');
  const [a, b] = await Promise.all([
    ga('batchRunReports', {
      requests: [
        {
          dateRanges: [GA_DATES[range]],
          metrics: ['activeUsers', 'newUsers', 'sessions', 'screenPageViews', 'keyEvents', 'eventCount'].map((name) => ({ name })),
        },
        gaReq(range, 'sessionSource', 'sessions'),
        gaReq(range, 'sessionDefaultChannelGroup', 'sessions'),
        gaReq(range, 'country', 'activeUsers'),
        gaReq(range, 'city', 'activeUsers'),
      ],
    }),
    ga('batchRunReports', {
      requests: [
        gaReq(range, 'deviceCategory', 'activeUsers'),
        gaReq(range, 'pagePath', 'screenPageViews', 15),
        gaReq(range, 'eventName', 'eventCount', 15),
        gaReq(range, 'eventName', 'keyEvents', 15, {
          metricFilter: { filter: { fieldName: 'keyEvents', numericFilter: { operation: 'GREATER_THAN', value: { int64Value: '0' } } } },
        }),
      ],
    }),
  ]);
  const [tot, sources, channels, countries, cities] = a.reports as GaResp[];
  const [devices, pages, events, keyEvents] = b.reports as GaResp[];
  const t = tot.rows?.[0]?.metricValues ?? [];
  const n = (i: number) => Number(t[i]?.value) || 0;
  return {
    totals: { activeUsers: n(0), newUsers: n(1), sessions: n(2), screenPageViews: n(3), keyEvents: n(4), eventCount: n(5) },
    sources: gaRows(sources),
    channels: gaRows(channels),
    countries: gaRows(countries),
    cities: gaRows(cities),
    devices: gaRows(devices),
    pages: gaRows(pages),
    events: gaRows(events),
    keyEvents: gaRows(keyEvents),
  };
}

async function gaRealtime() {
  const rt = (body: Record<string, unknown>) => ga('runRealtimeReport', body) as Promise<GaResp>;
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
  const v = (r: GaResp, i = 0) => Number(r.rows?.[0]?.metricValues[i]?.value) || 0;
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

// ---------- Яндекс Метрика ----------
const YM_DATES: Record<string, string> = { today: 'today', '7d': '6daysAgo', '28d': '27daysAgo' };

async function ym(path: string, params: Record<string, string> = {}) {
  const { token, conn } = await accessToken('yandex');
  if (!conn.resource_id) throw new HttpError(409, 'Укажите номер счётчика Метрики');
  const url = new URL(`https://api-metrika.yandex.net${path.replace('{id}', conn.resource_id)}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (path.startsWith('/stat/')) url.searchParams.set('ids', conn.resource_id);
  const res = await fetch(url, { headers: { Authorization: `OAuth ${token}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = j?.message || j?.errors?.[0]?.message || `ошибка ${res.status}`;
    if (res.status === 429) throw new HttpError(429, 'Квота API Метрики исчерпана — попробуйте позже');
    if (res.status === 403) throw new HttpError(403, `Нет доступа к счётчику ${conn.resource_id}: ${m}`);
    throw new HttpError(502, `Яндекс Метрика: ${m}`);
  }
  return j;
}

type YmResp = { data?: { dimensions: { name: string }[]; metrics: number[] }[]; totals?: number[] };
const ymRows = (r: YmResp): Row[] => (r.data ?? []).map((x) => ({ name: x.dimensions?.[0]?.name ?? '', value: Number(x.metrics?.[0]) || 0 }));

async function ymReport(range: string, pagesLimit: number) {
  const date1 = YM_DATES[range];
  if (!date1) throw new HttpError(400, 'Неизвестный период');
  const base = { date1, date2: 'today', accuracy: 'full' };
  const top = (dim: string, metric: string, limit = 10) => ym('/stat/v1/data', { ...base, dimensions: dim, metrics: metric, sort: `-${metric}`, limit: String(limit) }) as Promise<YmResp>;
  const totalsQ = (m: string) => ym('/stat/v1/data', { ...base, metrics: m }) as Promise<YmResp>;
  let totals: YmResp;
  let hasNew = true;
  try {
    totals = await totalsQ('ym:s:visits,ym:s:users,ym:s:pageviews,ym:s:bounceRate,ym:s:avgVisitDurationSeconds,ym:s:newUsers');
  } catch {
    hasNew = false;
    totals = await totalsQ('ym:s:visits,ym:s:users,ym:s:pageviews,ym:s:bounceRate,ym:s:avgVisitDurationSeconds,ym:s:percentNewVisitors');
  }
  const [sources, countries, devices, pages] = await Promise.all([
    top('ym:s:lastTrafficSource', 'ym:s:visits'),
    top('ym:s:regionCountry', 'ym:s:visits'),
    top('ym:s:deviceCategory', 'ym:s:visits'),
    top('ym:pv:URLPath', 'ym:pv:pageviews', pagesLimit),
  ]);
  const t = totals.totals ?? [];
  const n = (i: number) => Number(t[i]) || 0;
  return {
    totals: {
      visits: n(0),
      users: n(1),
      pageviews: n(2),
      bounceRate: n(3),
      avgDuration: n(4),
      newUsers: hasNew ? n(5) : Math.round((n(5) / 100) * n(1)),
    },
    sources: ymRows(sources),
    countries: ymRows(countries),
    devices: ymRows(devices),
    pages: ymRows(pages),
  };
}

// ---------- проверка подключения ----------
async function check(p: Provider) {
  const now = new Date().toISOString();
  try {
    let message = '';
    if (p === 'google') {
      const r = (await ga('runReport', { dateRanges: [GA_DATES['28d']], metrics: [{ name: 'activeUsers' }] })) as GaResp;
      message = `API доступен, активных пользователей за 28 дней: ${Number(r.rows?.[0]?.metricValues[0]?.value) || 0}`;
    } else {
      const r = await ym('/management/v1/counter/{id}');
      const c = r.counter ?? {};
      const code = c.code_status === 'CS_OK' ? 'код на сайте найден' : `код на сайте: ${c.code_status ?? 'неизвестно'}`;
      message = `Счётчик «${c.name ?? ''}» (${c.site2?.site ?? c.site ?? ''}): ${code}`;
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
  const state = await signState({ p, u: userId, r, e: Date.now() + 10 * 60_000, n: crypto.randomUUID() });
  const url = new URL(CONFIG[p].authUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', CONFIG[p].id());
  url.searchParams.set('redirect_uri', redirectUri(p));
  url.searchParams.set('state', state);
  if (p === 'google') {
    url.searchParams.set('scope', CONFIG.google.scope);
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
  } else {
    url.searchParams.set('force_confirm', 'yes');
  }
  return { url: url.toString() };
}

async function oauthCallback(p: Provider, url: URL): Promise<Response> {
  let back = '/admin';
  const go = (q: string) => Response.redirect(`${SITE()}${back}?${q}`, 302);
  try {
    const st = await readState(url.searchParams.get('state') ?? '');
    back = st.r;
    if (st.p !== p) throw new Error('неверный адрес возврата');
    const err = url.searchParams.get('error');
    if (err) throw new Error(err === 'access_denied' ? 'доступ не разрешён' : err);
    const code = url.searchParams.get('code');
    if (!code) throw new Error('нет кода авторизации');
    // Только администратор мог начать подключение
    const { data: adm } = await db().from('pn_admins').select('user_id').eq('user_id', st.u).maybeSingle();
    if (!adm) throw new Error('нет прав администратора');

    const t = await tokenRequest(p, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(p) });
    let account: string | null = null;
    if (p === 'google' && t.id_token) {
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
    });
    await clearCache(p === 'google' ? 'ga:' : 'ym:');
    const conn = await getConn(p);
    if (conn?.resource_id) await check(p);
    return go(`connected=${p}`);
  } catch (e) {
    return go(`oauth_error=${encodeURIComponent((e as Error).message).slice(0, 300)}`);
  }
}

async function disconnect(p: Provider) {
  const conn = await getConn(p);
  if (conn?.tokens_enc) {
    try {
      const t = await decrypt<Tokens>(conn.tokens_enc);
      if (p === 'google') {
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
  await clearCache(p === 'google' ? 'ga:' : 'ym:');
  return { ok: true };
}

// ---------- вход администратора ----------
async function requireAdmin(req: Request): Promise<string> {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) throw new HttpError(401, 'Нужен вход');
  const { data, error } = await db().auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, 'Вход истёк — войдите снова');
  const { data: adm } = await db().from('pn_admins').select('user_id').eq('user_id', data.user.id).maybeSingle();
  if (!adm) throw new HttpError(403, 'Нет прав администратора');
  return data.user.id;
}

const isProvider = (p: unknown): p is Provider => p === 'google' || p === 'yandex';

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const h = cors(req.headers.get('Origin'));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...h, 'Content-Type': 'application/json' } });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });

  const cb = url.pathname.match(/\/oauth\/(google|yandex)\/?$/);
  if (req.method === 'GET' && cb) return oauthCallback(cb[1] as Provider, url);
  if (req.method !== 'POST') return json({ error: 'Метод не поддерживается' }, 405);

  try {
    const userId = await requireAdmin(req);
    const body = await req.json().catch(() => ({}));
    const p = body.provider;
    switch (body.action) {
      case 'status': {
        const [g, y] = await Promise.all([getConn('google'), getConn('yandex')]);
        return json({
          configured: { google: configured('google'), yandex: configured('yandex') },
          google: publicConn(g),
          yandex: publicConn(y),
          redirect: { google: redirectUri('google'), yandex: redirectUri('yandex') },
        });
      }
      case 'oauth_start':
        if (!isProvider(p)) throw new HttpError(400, 'Неизвестный сервис');
        return json(await oauthStart(p, userId, String(body.return_to || '/admin')));
      case 'set_resource': {
        if (!isProvider(p)) throw new HttpError(400, 'Неизвестный сервис');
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
        const range = String(body.range || '7d');
        return json(await cached(`ga:report:${range}`, 10 * 60_000, () => gaReport(range)));
      }
      case 'ga_realtime':
        return json(await cached('ga:realtime', 45_000, gaRealtime));
      case 'ym_report': {
        const range = String(body.range || '7d');
        const pages = Math.min(Math.max(Number(body.pages) || 15, 5), 200);
        return json(await cached(`ym:report:${range}:${pages}`, 10 * 60_000, () => ymReport(range, pages)));
      }
      default:
        throw new HttpError(400, 'Неизвестное действие');
    }
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json({ error: (e as Error).message || 'Ошибка сервера' }, status);
  }
});
