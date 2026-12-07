import { supabase } from '../../lib/supabase';

/** Ответы серверной функции pn-analytics (supabase/functions/pn-analytics) */
export type Provider = 'google' | 'yandex';

export type Conn = {
  connected: boolean;
  account: string | null;
  resource_id: string | null;
  connected_at: string | null;
  checked_at: string | null;
  check_ok: boolean | null;
  check_message: string | null;
};

export type Status = {
  configured: Record<Provider, boolean>;
  google: Conn;
  yandex: Conn;
  redirect: Record<Provider, string>;
};

export type Row = { name: string; value: number; extra?: number };

export type Range = 'today' | '7d' | '28d';

export type GaReport = {
  fetched_at: string;
  cached: boolean;
  totals: { activeUsers: number; newUsers: number; sessions: number; screenPageViews: number; keyEvents: number; eventCount: number };
  sources: Row[];
  channels: Row[];
  countries: Row[];
  cities: Row[];
  devices: Row[];
  pages: Row[];
  events: Row[];
  keyEvents: Row[];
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

export type YmReport = {
  fetched_at: string;
  cached: boolean;
  totals: { visits: number; users: number; pageviews: number; newUsers: number; bounceRate: number; avgDuration: number };
  sources: Row[];
  countries: Row[];
  devices: Row[];
  pages: Row[];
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

/** Даты периода по Ташкенту: [с, по] в формате YYYY-MM-DD */
export function rangeDates(range: Range): [string, string] {
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tashkent' }));
  const days = range === 'today' ? 0 : range === '7d' ? 6 : 27;
  const from = new Date(today);
  from.setDate(from.getDate() - days);
  const f = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return [f(from), f(today)];
}

export const RANGE_LABEL: Record<Range, string> = { today: 'Сегодня', '7d': '7 дней', '28d': '28 дней' };
