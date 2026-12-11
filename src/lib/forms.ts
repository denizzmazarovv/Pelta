import { supabase } from './supabase';
import { GOOGLE_CART_URL } from './config';
import type { Lang } from './i18n';

/**
 * Заказы: через Google Apps Script (он проверяет вход клиента, заказ создаёт база).
 * Сообщения и подписки: только в Supabase. База сама ограничивает частоту отправок
 * (по IP и в целом по сайту) и передаёт их в Google-таблицу и Telegram-канал.
 *
 * trap — скрытое поле-ловушка: человек его не видит и не заполняет, бот заполняет.
 * Если оно заполнено, форма «успешно» закрывается, но ничего не отправляется.
 */

type Kind = 'order' | 'contact' | 'newsletter';

const WINDOW = 10 * 60 * 1000;
const MAX_PER_WINDOW = 5;

export function isRateLimited(kind: Kind): boolean {
  try {
    const list: number[] = JSON.parse(localStorage.getItem(`pelta_sent_${kind}`) || '[]');
    return list.filter((t) => Date.now() - t < WINDOW).length >= MAX_PER_WINDOW;
  } catch {
    return false;
  }
}

function record(kind: Kind) {
  try {
    const key = `pelta_sent_${kind}`;
    const list: number[] = JSON.parse(localStorage.getItem(key) || '[]');
    const recent = list.filter((t) => Date.now() - t < WINDOW);
    recent.push(Date.now());
    localStorage.setItem(key, JSON.stringify(recent));
  } catch {
    /* ignore */
  }
}

export class RateLimitError extends Error {
  constructor() {
    super('rate_limited');
  }
}

const clean = (s: string | undefined | null) => {
  const v = (s ?? '').replace(/<[^>]*>/g, '').trim();
  return v || null;
};

async function insert(table: string, row: Record<string, unknown>, kind: Kind, ignoreDuplicate = false) {
  if (!supabase) throw new Error('not_configured');
  const { error } = await supabase.from(table).insert(row);
  if (error) {
    if (ignoreDuplicate && error.code === '23505') return record(kind);
    if (error.message?.includes('rate_limited')) throw new RateLimitError();
    throw new Error(error.message);
  }
  record(kind);
}

export type OrderItem = { id: string; name: string; color: string; quantity: number; price: number };

/** Признаки бота: заполнено скрытое поле или форма отправлена быстрее чем за 2 секунды. */
export function looksLikeBot(trap: string | undefined, openedAt: number | undefined): boolean {
  if (trap && trap.trim()) return true;
  return typeof openedAt === 'number' && Date.now() - openedAt < 2000;
}

export class NameRequiredError extends Error {
  constructor() {
    super('name_required');
  }
}

export class ItemsUnavailableError extends Error {
  constructor() {
    super('items_unavailable');
  }
}

export class AuthRequiredError extends Error {
  constructor() {
    super('auth_required');
  }
}

/**
 * Заказ принимают только от вошедших клиентов: скрипт Google проверяет токен входа
 * в Supabase и берёт номер из подтверждённого аккаунта, а не из формы.
 */
export async function saveOrder(o: {
  name: string;
  phone: string;
  accessToken: string;
  telegram?: string;
  email?: string;
  userId?: string;
  address: string;
  comment?: string;
  items: OrderItem[];
  total: number;
  /** Сколько баллов клиент хочет списать (сервер сам ограничит остатком и долей заказа) */
  usePoints?: number;
  lang: Lang;
}) {
  const payload = {
    timestamp: new Date().toISOString(),
    user_id: o.userId ?? '',
    user_email: o.email ?? '',
    customer_name: clean(o.name) ?? '',
    phone: clean(o.phone) ?? '',
    telegram: o.telegram ?? '',
    address: clean(o.address) ?? '',
    // Ник Telegram/Instagram дублируем в комментарий, чтобы он точно был виден в канале
    comment: [o.telegram ? `Telegram/Instagram: ${o.telegram}` : '', clean(o.comment) ?? ''].filter(Boolean).join(' | '),
    total: Math.round(o.total),
    items: o.items.map((i) => ({ ...i, subtotal: i.price * i.quantity })),
    items_summary: o.items.map((i) => `${i.name} (${i.color}) ×${i.quantity} = ${i.price * i.quantity}`).join('; '),
  };
  if (!o.accessToken) throw new AuthRequiredError();
  if (!GOOGLE_CART_URL) throw new Error('not_configured');
  // text/plain — без предварительного CORS-запроса; ответ скрипта читается
  const res = await fetch(GOOGLE_CART_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, lang: o.lang, use_points: Math.max(0, Math.floor(o.usePoints ?? 0)), access_token: o.accessToken }),
  });
  const out = (await res.json().catch(() => null)) as { status?: string; code?: string } | null;
  if (out?.status !== 'ok') {
    if (out?.code === 'auth') throw new AuthRequiredError();
    if (out?.code === 'rate') throw new RateLimitError();
    if (out?.code === 'name') throw new NameRequiredError();
    if (out?.code === 'items') throw new ItemsUnavailableError();
    throw new Error(out?.code || 'order_failed');
  }
  record('order');
  // Запись заказа в базу делает сервер (pn_create_order): там же считаются цены и скидка
}

export async function saveMessage(m: {
  name: string;
  phone?: string;
  email?: string;
  message: string;
  lang: Lang;
  trap?: string;
  openedAt?: number;
}) {
  if (looksLikeBot(m.trap, m.openedAt)) return;
  await insert(
    'pn_contact_messages',
    { name: clean(m.name), phone: clean(m.phone), email: clean(m.email), message: clean(m.message), lang: m.lang },
    'contact'
  );
}

/** Подписка: 'new' — подписали, 'exists' — этот email уже был подписан (это не ошибка). */
export async function subscribe(
  email: string,
  prefs: string[],
  lang: Lang,
  trap?: string,
  openedAt?: number
): Promise<'new' | 'exists'> {
  if (looksLikeBot(trap, openedAt)) return 'new';
  if (!supabase) throw new Error('not_configured');
  const { error } = await supabase.from('pn_newsletter').insert({ email: clean(email), prefs, lang });
  if (error) {
    if (error.code === '23505') {
      record('newsletter');
      return 'exists';
    }
    if (error.message?.includes('rate_limited')) throw new RateLimitError();
    throw new Error(error.message);
  }
  record('newsletter');
  return 'new';
}

const NEWS_KEY = 'pelta_news_email';
/** Email, который подписали в этом браузере (чтобы не предлагать подписку снова) */
export function subscribedEmail(): string {
  try {
    return localStorage.getItem(NEWS_KEY) || '';
  } catch {
    return '';
  }
}
export function rememberSubscribed(email: string) {
  try {
    if (email) localStorage.setItem(NEWS_KEY, email);
    else localStorage.removeItem(NEWS_KEY);
  } catch {
    /* ignore */
  }
}

/** Подписан ли вошедший клиент (галочка «Хочу получать новости» в профиле) */
export async function mySubscription(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc('pn_my_newsletter');
  return !error && data === true;
}

/**
 * Вошедший клиент подписался в футере → галочка в профиле.
 * Новую подписку отмечает и сама база; это нужно, когда email уже был в списке.
 */
export async function markAccountSubscribed(userId: string): Promise<void> {
  if (!supabase) return;
  await supabase.from('profiles').update({ marketing: true }).eq('id', userId);
}
