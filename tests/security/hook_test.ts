// Запуск: deno run -A tests/security/hook_test.ts
// Локальный тест хука отправки кода и CORS (без сети: Supabase и Telegram подменены).
import { Webhook } from 'npm:standardwebhooks@1.0.0';

const SECRET = btoa('test-secret-for-local-tests-only-32b');
Deno.env.set('SEND_SMS_HOOK_SECRET', `v1,whsec_${SECRET}`);
Deno.env.set('TELEGRAM_BOT_TOKEN', 'local-test-token');
Deno.env.set('TELEGRAM_WEBHOOK_SECRET', 'local-webhook-secret');
Deno.env.set('SUPABASE_URL', 'http://mock.local');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'local-service-key');

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function phoneHash(p: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode('local-test-token'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(p)));
}
const PHONE_A = '+998900000001', PHONE_B = '+998900000002', PHONE_C = '+998900000003';
const links: Record<string, number> = { [await phoneHash(PHONE_A)]: 111, [await phoneHash(PHONE_B)]: 222 };
let verdict = 'ok';
const sent: { chat_id: number; text: string }[] = [];
const logs: { kind: string; details: unknown }[] = [];

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  const j = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.hostname === 'api.telegram.org') {
    if (url.pathname.endsWith('/sendMessage')) sent.push({ chat_id: body.chat_id, text: body.text });
    return j({ ok: true, result: {} });
  }
  if (url.pathname === '/rest/v1/rpc/pn_otp_allow') return j(verdict);
  if (url.pathname === '/rest/v1/rpc/pn_sec_log') { logs.push({ kind: body.p_kind, details: body.p_details }); return j(null); }
  if (url.pathname === '/rest/v1/rpc/pn_bot_set_telegram') return j(false);
  if (url.pathname === '/rest/v1/pn_login_requests') return j(method === 'GET' ? [] : []);
  if (url.pathname === '/rest/v1/pn_telegram_links') {
    if (method === 'GET') {
      const h = (url.searchParams.get('phone_hash') ?? '').replace(/^eq\./, '');
      return j(links[h] ? [{ chat_id: links[h] }] : []);
    }
    return j([]);
  }
  return j([]);
}) as typeof fetch;

let handler: (r: Request) => Promise<Response> = async () => new Response('');
Object.defineProperty(Deno, 'serve', { value: (h: typeof handler) => { handler = h; }, configurable: true, writable: true });
await import('../../supabase/functions/send-sms-telegram/index.ts');

const wh = new Webhook(SECRET);
async function hook(payload: unknown, sign = true) {
  const id = crypto.randomUUID(), ts = new Date();
  const raw = JSON.stringify(payload);
  const sig = sign ? wh.sign(id, ts, raw) : 'v1,AAAA';
  const r = await handler(new Request('http://fn.local/', {
    method: 'POST', body: raw,
    headers: { 'webhook-id': id, 'webhook-timestamp': String(Math.floor(ts.getTime() / 1000)), 'webhook-signature': sig, 'content-type': 'application/json' },
  }));
  return await r.json();
}
const settle = () => new Promise((r) => setTimeout(r, 50));
let pass = 0, failN = 0;
function check(name: string, ok: boolean) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); ok ? pass++ : failN++; }

// H1 обычный вход: код в чат владельца номера
sent.length = 0;
let r = await hook({ user: { id: 'u1', phone: PHONE_A.slice(1) }, sms: { otp: '123456', sms_type: 'sms' } });
check('H1 login code goes to owner chat 111', JSON.stringify(r) === '{}' && sent.length === 1 && sent[0].chat_id === 111);

// H2 смена номера A→B: код только владельцу нового номера (222), не старому (111)
sent.length = 0;
r = await hook({ user: { id: 'u1', phone: PHONE_A.slice(1), new_phone: PHONE_B.slice(1) }, sms: { otp: '654321', sms_type: 'phone_change' } });
check('H2 phone_change code goes to NEW number owner (222)', JSON.stringify(r) === '{}' && sent.length === 1 && sent[0].chat_id === 222);

// H3 смена на номер, не подтверждённый в боте: отказ, ничего не отправлено
sent.length = 0;
r = await hook({ user: { id: 'u1', phone: PHONE_A.slice(1), new_phone: PHONE_C.slice(1) }, sms: { otp: '111222', sms_type: 'phone_change' } });
check('H3 phone_change to unverified number refused', r?.error?.message === 'NEED_BOT' && sent.length === 0);

// H4 смена номера без sms_type (старый формат): отказ
sent.length = 0;
r = await hook({ user: { id: 'u1', phone: PHONE_A.slice(1), new_phone: PHONE_B.slice(1) }, sms: { otp: '333444' } });
check('H4 ambiguous phone change refused', r?.error?.message === 'PHONE_CHANGE_UNSUPPORTED' && sent.length === 0);

// H5 смена номера: sms.phone не совпадает с new_phone — отказ
sent.length = 0;
r = await hook({ user: { id: 'u1', phone: PHONE_A.slice(1), new_phone: PHONE_B.slice(1) }, sms: { otp: '333444', sms_type: 'phone_change', phone: PHONE_A.slice(1) } });
check('H5 phone_change target mismatch refused', r?.error?.message === 'PHONE_INVALID' && sent.length === 0);

// H6 неверная подпись хука
sent.length = 0;
r = await hook({ user: { phone: PHONE_A.slice(1) }, sms: { otp: '123456' } }, false);
check('H6 forged hook signature rejected', r?.error?.message === 'INVALID_SIGNATURE' && sent.length === 0);

// H7 лимит кодов на номер
verdict = 'phone_hour'; sent.length = 0;
r = await hook({ user: { phone: PHONE_A.slice(1) }, sms: { otp: '123456', sms_type: 'sms' } });
check('H7 SMS flood limited', r?.error?.message === 'TOO_MANY_CODES' && sent.length === 0);
verdict = 'ok';

// H8 номер не в боте
r = await hook({ user: { phone: PHONE_C.slice(1) }, sms: { otp: '123456', sms_type: 'sms' } });
check('H8 unknown number -> NEED_BOT', r?.error?.message === 'NEED_BOT');

// CORS
const pre = (origin: string) => handler(new Request('http://fn.local/', { method: 'OPTIONS', headers: { Origin: origin } }));
check('C1 CORS allows peltanera.com', (await pre('https://peltanera.com')).headers.get('access-control-allow-origin') === 'https://peltanera.com');
check('C2 CORS denies evil.example', (await pre('https://evil.example')).headers.get('access-control-allow-origin') === null);
const claim = await handler(new Request('http://fn.local/', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: JSON.stringify({ action: 'claim', nonce: 'x'.repeat(43) }) }));
check('C3 claim from foreign origin has no ACAO', claim.headers.get('access-control-allow-origin') === null);

// Telegram webhook без секрета
const tgr = await handler(new Request('http://fn.local/', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'wrong' }, body: '{}' }));
check('T1 telegram webhook with wrong secret -> 403', tgr.status === 403);

await settle();
const kinds = logs.map((l) => l.kind);
check('L1 logs: bad signature, rate limit, phone change refused/sent, need_bot, webhook', ['sms_hook_bad_signature', 'otp_rate_limited', 'phone_change_refused', 'phone_change_code_sent', 'otp_need_bot', 'tg_webhook_forbidden'].every((k) => kinds.includes(k)));
const dump = JSON.stringify(logs);
check('L2 logs contain no OTP codes or phone numbers', !/123456|654321|111222|333444|99890000000/.test(dump));
console.log(`\n${pass} passed, ${failN} failed`);
if (failN) Deno.exit(1);
