import { supabase } from '../../lib/supabase';

/** Ответы серверной функции pn-analytics (supabase/functions/pn-analytics) */
export type Provider = 'google' | 'yandex' | 'sheets';

export type Conn = {
  connected: boolean;
  account: string | null;
  resource_id: string | null;
  connected_at: string | null;
  checked_at: string | null;
  check_ok: boolean | null;
  check_message: string | null;
};

export type SheetSettings = {
  sheet_id: string | null;
  sheet_url: string | null;
  sheet_title: string | null;
  folder_name: string | null;
  sync_minutes: number;
  report_days: number;
  live_to_sheet: boolean;
  tg_daily: boolean;
  last_live_at: string | null;
  last_reports_at: string | null;
  last_full_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  fail_count: number;
  last_tg_date: string | null;
};

export type Status = {
  configured: Record<Provider, boolean>;
  google: Conn;
  yandex: Conn;
  sheets: Conn;
  settings: SheetSettings | null;
  telegram: { configured: boolean };
  redirect: Record<Provider, string>;
};

export type Row = { name: string; value: number };

/** Период отчёта: даты по Ташкенту, YYYY-MM-DD (сервер сам считает предыдущий период такой же длины) */
export type Period = { from: string; to: string };
export type PeriodInfo = { from: string; to: string; prevFrom: string; prevTo: string; days: number };

export type GaTotals = {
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

export type GaReport = {
  fetched_at: string;
  cached: boolean;
  period: PeriodInfo;
  totals: { cur: GaTotals; prev: GaTotals };
  channels: (Row & { users: number; keyEvents: number })[];
  sources: Row[];
  countries: (Row & { sessions: number })[];
  cities: (Row & { sessions: number })[];
  devices: (Row & { sessions: number })[];
  pages: (Row & { title: string; users: number; engagement: number; keyEvents: number })[];
  landing: (Row & { keyEvents: number })[];
  events: Row[];
  keyEvents: Row[];
  daily: { date: string; users: number; newUsers: number; returning: number; sessions: number; views: number; engagementRate: number; avgEngagement: number; keyEvents: number; convRate: number }[];
  hours: Row[];
  quota_left: number | null;
};

export type GaRealtime = {
  fetched_at: string;
  users5: number;
  users30: number;
  views30: number;
  pages: Row[];
  events: Row[];
  devices: Row[];
  countries: Row[];
};

export type YmTotals = {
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

type YmRow = Row & { id: string; users: number; goals: number };
export type YmReport = {
  fetched_at: string;
  cached: boolean;
  period: PeriodInfo;
  totals: { cur: YmTotals; prev: YmTotals };
  daily: (YmTotals & { date: string })[];
  sources: YmRow[];
  pages: YmRow[];
  devices: YmRow[];
  countries: YmRow[];
  cities: YmRow[];
  hours: Row[];
  goals: { name: string; value: number; conversion: number }[];
};

export type SyncLog = {
  id: number;
  started_at: string;
  finished_at: string | null;
  kind: string;
  trigger: string;
  ok: boolean | null;
  message: string | null;
};

export type LiveVisit = {
  id: string;
  visitor: string;
  started_at: string;
  last_seen: string;
  last_active: string;
  pages: number;
  path: string;
  title: string | null;
  device: string | null;
  browser: string | null;
  os: string | null;
  referrer: string | null;
  source: string | null;
  lang: string | null;
  tabs: number;
  visible: boolean;
};

export type LiveOnline = {
  now: string;
  online: LiveVisit[];
  today: { visits: number; visitors: number; views: number };
};

export type LiveCard = Omit<LiveVisit, 'tabs' | 'visible'> & {
  first_visit: string;
  visits_total: number;
  tabs: { path: string; hidden: boolean; last_seen: string }[];
  history: { path: string; title: string | null; at: string }[];
};

/** Ошибка, понятная человеку */
export class ApiError extends Error {
  notDeployed: boolean;
  constructor(message: string, notDeployed = false) {
    super(message);
    this.notDeployed = notDeployed;
  }
}

/** Вызов серверной функции pn-analytics. Токен входа администратора подставляется сам. */
export async function call<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new ApiError('Supabase не настроен');
  const { data, error } = await supabase.functions.invoke('pn-analytics', { body: { action, ...body } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    let msg = error.message;
    let status = 0;
    if (ctx && typeof ctx.json === 'function') {
      status = ctx.status;
      try {
        const j = await ctx.json();
        if (j?.error) msg = j.error;
      } catch {
        /* не JSON */
      }
    }
    const notDeployed = status === 404 || /Failed to send a request/i.test(msg);
    throw new ApiError(
      notDeployed ? 'Серверная функция pn-analytics ещё не установлена в Supabase (см. ANALYTICS.md).' : msg,
      notDeployed
    );
  }
  return data as T;
}

/** Сегодня по Ташкенту, YYYY-MM-DD */
export function todayTz() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
}
export function addDays(s: string, n: number) {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export type Preset = 'today' | 'yesterday' | '7d' | '28d' | '90d';
export const PRESET_LABEL: Record<Preset, string> = { today: 'Сегодня', yesterday: 'Вчера', '7d': '7 дней', '28d': '28 дней', '90d': '90 дней' };
export function presetPeriod(p: Preset): Period {
  const t = todayTz();
  if (p === 'today') return { from: t, to: t };
  if (p === 'yesterday') return { from: addDays(t, -1), to: addDays(t, -1) };
  const n = p === '7d' ? 7 : p === '28d' ? 28 : 90;
  return { from: addDays(t, -(n - 1)), to: t };
}

/** Изменение к предыдущему периоду: null, если сравнивать не с чем */
export function delta(cur: number | null | undefined, prev: number | null | undefined) {
  if (cur == null || prev == null || !prev) return null;
  return cur / prev - 1;
}
