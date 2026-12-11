/**
 * Pelta Nera — вход на сайт через своего Telegram-бота (бесплатно).
 *
 * Одна функция обрабатывает три вида запросов:
 *
 *  1) Telegram → бот (webhook, заголовок X-Telegram-Bot-Api-Secret-Token).
 *     - /start L_<ключ>  — вход с сайта в одно касание. Новому клиенту бот предлагает
 *       «Поделиться номером», знакомому — кнопку «✅ Войти на сайт». После подтверждения
 *       вход на сайте выполняется автоматически.
 *     - контакт — принимается только собственный номер (contact.user_id === from.id).
 *
 *  2) Supabase Auth → «Send SMS Hook» (заголовки webhook-id / webhook-signature).
 *     Обычный вход по номеру: код отправляется в чат с ботом. Если номер ещё не
 *     подтверждён в боте — NEED_BOT. При автоматическом входе (п. 3) код не
 *     отправляется, а сохраняется для сервера.
 *
 *  3) Сайт → { action: "claim", nonce } — сайт спрашивает, подтвердил ли клиент вход
 *     в боте. Если да — функция сама получает и проверяет код и возвращает сессию.
 *     Сайт → { action: "forget" } с токеном входа — клиент удаляет аккаунт: функция стирает
 *     связь номера с ботом. Та же очистка — командой /delete в боте.
 *
 * Защита:
 *  - подпись Supabase (Standard Webhooks) и секретный заголовок Telegram;
 *  - проверочное число: сайт показывает число (из ключа входа), в боте нужно нажать то же
 *    число. Так нельзя войти в чужой аккаунт, прислав человеку свою ссылку для входа;
 *  - ключ входа: 32 случайных байта, в базе только его хеш, действует 10 минут, один раз;
 *  - номер в базе: хеш для поиска и шифр AES-GCM (нужен для автоматического входа);
 *  - лимиты: на номер 5 кодов в час и 10 в сутки, на весь сайт OTP_DAILY_LIMIT в сутки.
 *
 * Контакты: при каждом сообщении знакомого клиента, отправке номера, входе и коде входа бот
 * записывает его Telegram ID и все активные @ники в профиль (pn_bot_set_telegram) — для ссылок
 * на чат в таблице и заказах. Сайт → ?action=sync_tg { token } — разовая синхронизация всех
 * клиентов бота; token одноразовый, его хеш заранее записывается в pn_bot_jobs из SQL Editor.
 *
 * Мини-приложение (сайт внутри Telegram): Сайт → { action: "webapp", initData, create } —
 * Telegram подписывает данные о том, кто открыл приложение (initData, подпись проверяется
 * токеном бота). Если номер этого аккаунта уже подтверждён в боте — сразу выдаётся сессия.
 * Если нет — сайт просит «Поделиться номером» (requestContact), бот сохраняет номер, и
 * сайт повторяет запрос. Новый аккаунт создаётся только при create: true (клиент дал согласие).
 * ?action=setup_menu { token } — один раз: кнопка «Магазин» в меню бота (тот же одноразовый ключ).
 *
 * Проверка сертификата подлинности: кнопка «🔎 Проверить сертификат», /check или просто номер с
 * сертификата (например pSRD26n14DNM1Z). Бот спрашивает Google Apps Script (лист «Serial ID»): тот
 * сверяет контрольный символ (HMAC с ключом, который есть только в свойствах скрипта) и ищет номер.
 * Ответ — только модель, месяц и год продажи, инициалы владельца, подарок/особый. Лимиты: 10 проверок
 * в час с чата и 300 в час на всех (pn_serial_checks, Telegram ID только хешем). Если настоящий номер
 * проверяют из разных чатов — бот советует сверить модель и инициалы (признак скопированного номера).
 *
 * Секреты (Edge Functions → Secrets):
 *  SEND_SMS_HOOK_SECRET     — из Authentication → Hooks (вид v1,whsec_...)
 *  TELEGRAM_BOT_TOKEN       — от @BotFather
 *  TELEGRAM_WEBHOOK_SECRET  — любая длинная строка (латиница/цифры), та же, что в setWebhook
 *  OTP_DAILY_LIMIT          — необязательно, по умолчанию 300
 *  SITE_URL                 — необязательно, по умолчанию https://peltanera.com
 *  SERIAL_CHECK_URL         — необязательно: адрес Google Apps Script (по умолчанию тот же, что принимает заказы)
 * SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY Supabase подставляет сам.
 */
import { Webhook } from 'npm:standardwebhooks@1.0.0';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const PER_HOUR = 5;
const PER_DAY = 10;
const LOGIN_TTL_MS = 10 * 60 * 1000;
const siteUrl = () => (Deno.env.get('SITE_URL') || 'https://peltanera.com').replace(/\/+$/, '');
/** Адрес мини-приложения: тот же сайт, с пометкой «открыто в Telegram» */
const shopUrl = () => `${siteUrl()}/?tgapp=1`;

// CORS: браузер разрешает вызовы только со страниц сайта (Allow-Origin ставится в Deno.serve по Origin).
// Telegram и Supabase Auth вызывают функцию с сервера — для них CORS не нужен.
const CORS = {
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  Vary: 'Origin',
};
const ALLOWED_ORIGINS = [/^https:\/\/peltanera\.com$/, /^https:\/\/www\.peltanera\.com$/, /^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/];
const allowedOrigin = (origin: string | null) => (origin && ALLOWED_ORIGINS.some((r) => r.test(origin)) ? origin : null);
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
// Supabase Auth принимает ошибку хука только с HTTP 200: код для клиента передаётся в http_code.
// Любой другой статус Supabase превращает в «Invalid payload sent to hook».
const fail = (http_code: number, message: string) => json({ error: { http_code, message } }, 200);

const env = (k: string) => Deno.env.get(k) ?? '';

function db() {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function hmacHex(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** Ключ шифрования номера: выводится из токена бота (известен только серверу). */
async function aesKey() {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`pelta-phone:${env('TELEGRAM_BOT_TOKEN')}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function encrypt(text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(), enc.encode(text)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64(out);
}
async function decrypt(data: string): Promise<string | null> {
  try {
    const all = unb64(data);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await aesKey(), all.slice(12));
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}

/** Хеш номера: один и тот же для бота и для хука. */
const phoneHash = (e164: string) => hmacHex(env('TELEGRAM_BOT_TOKEN'), e164);
const toE164 = (raw: string) => {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length >= 9 && d.length <= 15 ? `+${d}` : null;
};
const maskPhone = (p: string) => p.slice(0, 6) + ' *** ** ' + p.slice(-2);

/**
 * Журнал безопасности (таблица pn_security_log, видна только владельцу в Supabase).
 * Никогда не пишем коды, токены, ключи входа и номера: номер — только первые 12 знаков его хеша,
 * IP — первые 12 знаков HMAC-хеша.
 */
async function ipTag(req: Request | null): Promise<string | null> {
  const ip = req?.headers.get('cf-connecting-ip') || req?.headers.get('x-real-ip') || (req?.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
  return ip ? (await hmacHex(`pelta-ip:${env('TELEGRAM_BOT_TOKEN')}`, ip)).slice(0, 12) : null;
}
function secLog(kind: string, details: Record<string, unknown> = {}, req: Request | null = null, userId: string | null = null) {
  background(
    (async () => {
      const ip = await ipTag(req);
      await db().rpc('pn_sec_log', { p_kind: kind, p_user: userId, p_details: ip ? { ...details, ip } : details });
    })(),
  );
}
const tagOf = (hash: string) => hash.slice(0, 12);
const isNonce = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{40,60}$/.test(s);

/** Проверочное число 10–99 из ключа входа. Сайт считает его так же (src/lib/telegramLogin.ts). */
const checkNumber = async (nonce: string) => (parseInt((await sha256(nonce)).slice(0, 4), 16) % 90) + 10;

/** Три кнопки с числами: верное и два случайных, в случайном порядке. */
function numberKeyboard(right: number) {
  const set = new Set<number>([right]);
  while (set.size < 3) set.add(10 + (crypto.getRandomValues(new Uint8Array(1))[0] % 90));
  const nums = [...set].map(String);
  for (let i = nums.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint8Array(1))[0] % (i + 1);
    [nums[i], nums[j]] = [nums[j], nums[i]];
  }
  return { keyboard: [nums.map((text) => ({ text }))], resize_keyboard: true, one_time_keyboard: true };
}

function safeEqual(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

type TgResult = { ok: boolean; description?: string; result?: { username?: string; active_usernames?: string[] } };
async function tg(method: string, body: Record<string, unknown>) {
  const res = await fetch(`https://api.telegram.org/bot${env('TELEGRAM_BOT_TOKEN')}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json().catch(() => ({ ok: false }))) as TgResult;
}

// ---------- Тексты бота ----------
type L = 'ru' | 'uz' | 'en';
const T: Record<L, Record<string, string>> = {
  ru: {
    hello:
      'Здравствуйте! Это бот входа на сайт Pelta Nera (peltanera.com).\n\nНажмите «Поделиться номером», чтобы подтвердить свой номер телефона. Номер нужен только для входа на сайт.\n\n🔎 Проверить подлинность изделия — кнопка «Проверить сертификат».',
    login:
      '🔐 Вход на сайт peltanera.com\n\nНажмите «Поделиться номером» — мы подтвердим ваш номер, и вы автоматически войдёте на сайт.\n\nЕсли вы сейчас не входите на сайт Pelta Nera — ничего не нажимайте.',
    loginKnown:
      '🔐 Вход на сайт peltanera.com\n\nВойти как {phone}? Нажмите «✅ Войти на сайт».\n\nЕсли вы сейчас не входите на сайт Pelta Nera — ничего не нажимайте.',
    share: '📱 Поделиться номером',
    enter: '✅ Войти на сайт',
    done: '✅ Номер подтверждён.\n\nВернитесь на сайт и войдите по номеру — код придёт в этот чат. Или откройте магазин прямо в Telegram.',
    shop: '🛍 Открыть магазин',
    loggedIn: '✅ Готово! Вы вошли на сайт Pelta Nera.\n\nВернитесь в браузер — страница обновится сама.',
    expired: 'Ссылка для входа устарела. Нажмите «Войти через Telegram» на сайте ещё раз.',
    back: '↩️ Вернуться на сайт',
    notOwn: 'Пожалуйста, отправьте свой номер кнопкой «Поделиться номером», а не чужой контакт.',
    hint: 'Нажмите кнопку «Поделиться номером» ниже.',
    hintKnown: '🔎 Чтобы проверить изделие, нажмите «Проверить сертификат» ниже или просто отправьте номер из сертификата.',
    cmdCheck: 'Проверить сертификат',
    cmdStart: 'Начать',
    code:
      '🔐 Код подтверждения: {code}\n\nЭтот код нужен только для подтверждения номера телефона на сайте peltanera.com. Действует 10 минут.\n\nНикому не сообщайте код — сотрудники Pelta Nera никогда его не спрашивают.',
    check:
      '🔐 Вход на сайт peltanera.com\n\nНажмите число, которое показано на сайте рядом с кнопкой входа.\n\n⚠️ Если вы сейчас не входите на сайт сами или эту ссылку вам кто-то прислал — ничего не нажимайте: так пытаются получить доступ к чужому аккаунту.',
    checkOk: '✅ Число верное. Теперь нажмите «📱 Поделиться номером».',
    checkFail:
      '❌ Число не совпало — вход отменён.\n\nЕсли ссылку для входа вам прислал другой человек, это была попытка получить доступ к вашему аккаунту. Входите только сами, на сайте peltanera.com.',
    verify: '🔎 Проверить сертификат',
    verifyAsk:
      '🔎 Проверка подлинности\n\nОтправьте номер из строки ID в сертификате Pelta Nera — например: pABC12d15DNM3K.\n\nБольшие и маленькие буквы отличаются: пишите номер точно как в сертификате.',
    verifyOk: '✅ Подлинное изделие Pelta Nera\n\nНомер: {serial}\nМодель: {model}\nПродано: {date}\nВладелец: {owner}',
    verifyPresent: '🎁 Подарок',
    verifySpecial: '✦ Особый экземпляр',
    verifyOften:
      '\n\nℹ️ Этот номер уже проверяли с других аккаунтов. Если покупаете изделие с рук — сверьте модель и инициалы владельца с продавцом.',
    verifyTypo:
      '⚠️ В номере, похоже, опечатка: контрольный символ не совпадает.\n\nПроверьте каждый знак (большие и маленькие буквы отличаются) и отправьте номер ещё раз.',
    verifyNotFound:
      '❌ Такого номера нет в реестре Pelta Nera.\n\nПроверьте номер ещё раз. Если всё верно, а изделие продают как Pelta Nera, напишите нам: @npcceo — поможем разобраться.',
    verifyLimit: '⏳ Слишком много проверок. Попробуйте через час.',
    verifyError: 'Не удалось проверить номер. Попробуйте чуть позже.',
    forgot:
      '🗑 Готово: бот удалил ваш номер. Чтобы снова войти на сайт, нажмите «Войти через Telegram» на peltanera.com.',
  },
  uz: {
    hello:
      'Assalomu alaykum! Bu Pelta Nera (peltanera.com) saytiga kirish boti.\n\nTelefon raqamingizni tasdiqlash uchun «Raqamni ulashish» tugmasini bosing. Raqam faqat saytga kirish uchun kerak.\n\n🔎 Buyum haqiqiyligini tekshirish — «Sertifikatni tekshirish» tugmasi.',
    login:
      '🔐 peltanera.com saytiga kirish\n\n«Raqamni ulashish» tugmasini bosing — raqamingiz tasdiqlanadi va saytga avtomatik kirasiz.\n\nAgar hozir Pelta Nera saytiga kirmayotgan bo‘lsangiz — hech narsani bosmang.',
    loginKnown:
      '🔐 peltanera.com saytiga kirish\n\n{phone} sifatida kirasizmi? «✅ Saytga kirish» tugmasini bosing.\n\nAgar hozir Pelta Nera saytiga kirmayotgan bo‘lsangiz — hech narsani bosmang.',
    share: '📱 Raqamni ulashish',
    enter: '✅ Saytga kirish',
    done: '✅ Raqam tasdiqlandi.\n\nSaytga qayting va raqam orqali kiring — kod shu chatga keladi. Yoki do‘konni to‘g‘ridan-to‘g‘ri Telegramda oching.',
    shop: '🛍 Do‘konni ochish',
    loggedIn: '✅ Tayyor! Siz Pelta Nera saytiga kirdingiz.\n\nBrauzerga qayting — sahifa o‘zi yangilanadi.',
    expired: 'Kirish havolasi eskirgan. Saytda «Telegram orqali kirish» tugmasini qayta bosing.',
    back: '↩️ Saytga qaytish',
    notOwn: 'Iltimos, boshqa kontaktni emas, o‘z raqamingizni «Raqamni ulashish» tugmasi orqali yuboring.',
    hint: 'Quyidagi «Raqamni ulashish» tugmasini bosing.',
    hintKnown: '🔎 Mahsulotni tekshirish uchun pastdagi «Sertifikatni tekshirish» tugmasini bosing yoki sertifikatdagi raqamni yuboring.',
    cmdCheck: 'Sertifikatni tekshirish',
    cmdStart: 'Boshlash',
    code:
      '🔐 Tasdiqlash kodi: {code}\n\nBu kod faqat peltanera.com saytida telefon raqamingizni tasdiqlash uchun kerak. 10 daqiqa amal qiladi.\n\nKodni hech kimga aytmang — Pelta Nera xodimlari uni hech qachon so‘ramaydi.',
    check:
      '🔐 peltanera.com saytiga kirish\n\nSaytda kirish tugmasi yonida ko‘rsatilgan sonni bosing.\n\n⚠️ Agar hozir saytga o‘zingiz kirmayotgan bo‘lsangiz yoki bu havolani sizga kimdir yuborgan bo‘lsa — hech narsani bosmang: shu yo‘l bilan boshqa birovning akkauntiga kirishga urinishadi.',
    checkOk: '✅ Son to‘g‘ri. Endi «📱 Raqamni ulashish» tugmasini bosing.',
    checkFail:
      '❌ Son mos kelmadi — kirish bekor qilindi.\n\nAgar kirish havolasini sizga boshqa odam yuborgan bo‘lsa, bu akkauntingizga kirishga urinish edi. Saytga faqat o‘zingiz, peltanera.com orqali kiring.',
    verify: '🔎 Sertifikatni tekshirish',
    verifyAsk:
      '🔎 Haqiqiylikni tekshirish\n\nPelta Nera sertifikatidagi ID qatoridagi raqamni yuboring — masalan: pABC12d15DNM3K.\n\nKatta va kichik harflar farq qiladi: raqamni sertifikatdagidek aniq yozing.',
    verifyOk: '✅ Haqiqiy Pelta Nera buyumi\n\nRaqam: {serial}\nModel: {model}\nSotilgan: {date}\nEgasi: {owner}',
    verifyPresent: '🎁 Sovg‘a',
    verifySpecial: '✦ Maxsus nusxa',
    verifyOften:
      '\n\nℹ️ Bu raqam boshqa akkauntlardan ham tekshirilgan. Buyumni qo‘ldan sotib olayotgan bo‘lsangiz — model va egasining bosh harflarini sotuvchi bilan solishtiring.',
    verifyTypo:
      '⚠️ Raqamda xato bo‘lishi mumkin: nazorat belgisi mos kelmadi.\n\nHar bir belgini tekshiring (katta va kichik harflar farq qiladi) va raqamni qayta yuboring.',
    verifyNotFound:
      '❌ Bunday raqam Pelta Nera reyestrida yo‘q.\n\nRaqamni qayta tekshiring. Agar hammasi to‘g‘ri bo‘lsa-yu, buyum Pelta Nera sifatida sotilayotgan bo‘lsa, bizga yozing: @npcceo.',
    verifyLimit: '⏳ Juda ko‘p tekshiruv. Bir soatdan keyin urinib ko‘ring.',
    verifyError: 'Raqamni tekshirib bo‘lmadi. Birozdan keyin urinib ko‘ring.',
    forgot:
      '🗑 Tayyor: bot raqamingizni o‘chirdi. Saytga qayta kirish uchun peltanera.com saytida «Telegram orqali kirish» tugmasini bosing.',
  },
  en: {
    hello:
      'Hello! This is the sign-in bot for Pelta Nera (peltanera.com).\n\nTap “Share my number” to confirm your phone number. It is used only to sign in to the website.\n\n🔎 To check that a piece is authentic, tap “Verify a certificate”.',
    login:
      '🔐 Sign in to peltanera.com\n\nTap “Share my number” — we will confirm your number and sign you in to the website automatically.\n\nIf you are not signing in to Pelta Nera right now, do not tap anything.',
    loginKnown:
      '🔐 Sign in to peltanera.com\n\nSign in as {phone}? Tap “✅ Sign in to the website”.\n\nIf you are not signing in to Pelta Nera right now, do not tap anything.',
    share: '📱 Share my number',
    enter: '✅ Sign in to the website',
    done: '✅ Number confirmed.\n\nGo back to the website and sign in with your number — the code will arrive in this chat. Or open the shop right here in Telegram.',
    shop: '🛍 Open the shop',
    loggedIn: '✅ Done! You are signed in to Pelta Nera.\n\nGo back to your browser — the page will update by itself.',
    expired: 'This sign-in link has expired. Tap “Sign in with Telegram” on the website again.',
    back: '↩️ Back to the website',
    notOwn: 'Please share your own number using the “Share my number” button, not someone else’s contact.',
    hint: 'Tap the “Share my number” button below.',
    hintKnown: '🔎 To verify an item, tap “Verify a certificate” below or just send the number from the certificate.',
    cmdCheck: 'Verify a certificate',
    cmdStart: 'Start',
    code:
      '🔐 Confirmation code: {code}\n\nThis code is only for confirming your phone number on peltanera.com. Valid for 10 minutes.\n\nNever share it — Pelta Nera staff will never ask for it.',
    check:
      '🔐 Sign in to peltanera.com\n\nTap the number shown on the website next to the sign-in button.\n\n⚠️ If you are not signing in yourself right now, or someone sent you this link, do not tap anything: this is how people try to get into other people’s accounts.',
    checkOk: '✅ Correct number. Now tap “📱 Share my number”.',
    checkFail:
      '❌ The number did not match — sign-in cancelled.\n\nIf another person sent you this sign-in link, it was an attempt to access your account. Only sign in yourself, on peltanera.com.',
    verify: '🔎 Verify a certificate',
    verifyAsk:
      '🔎 Authenticity check\n\nSend the number from the ID line of your Pelta Nera certificate — for example: pABC12d15DNM3K.\n\nUpper- and lowercase letters differ, so type it exactly as on the certificate.',
    verifyOk: '✅ Authentic Pelta Nera piece\n\nNumber: {serial}\nModel: {model}\nSold: {date}\nOwner: {owner}',
    verifyPresent: '🎁 Gift',
    verifySpecial: '✦ Special edition',
    verifyOften:
      '\n\nℹ️ This number has already been checked from other accounts. If you are buying second-hand, compare the model and the owner’s initials with the seller.',
    verifyTypo:
      '⚠️ The number seems to contain a typo: the check character does not match.\n\nCheck every character (upper- and lowercase differ) and send it again.',
    verifyNotFound:
      '❌ This number is not in the Pelta Nera register.\n\nPlease check it again. If it is correct and the item is sold as Pelta Nera, write to us: @npcceo.',
    verifyLimit: '⏳ Too many checks. Please try again in an hour.',
    verifyError: 'Could not check the number. Please try again a little later.',
    forgot:
      '🗑 Done: the bot has deleted your number. To sign in again, tap “Sign in with Telegram” on peltanera.com.',
  },
};
const langOf = (code?: string): L => (code?.startsWith('uz') ? 'uz' : code?.startsWith('ru') ? 'ru' : 'en');
const ENTER_TEXTS = new Set(Object.values(T).map((t) => t.enter));
const VERIFY_TEXTS = new Set(Object.values(T).map((t) => t.verify));

// ---------- Проверка сертификата подлинности ----------
const SERIAL_CHECK_URL = () =>
  env('SERIAL_CHECK_URL') ||
  'https://script.google.com/macros/s/AKfycbwcTc8QsfEVx3440DozhVa7sbB5ZZRbgRN2iI2BMxCRuihZS72EZQCXfd1C_eZd7Nm7Jw/exec';
const SERIAL_PER_CHAT_HOUR = 10;
const SERIAL_ALL_HOUR = 300;
const MONTHS: Record<L, string[]> = {
  ru: ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'],
  uz: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

/**
 * Номер с сертификата: латиница и цифры, 8–32 знака, есть и буквы, и цифры. Пробелы и «PN —» из
 * сертификата убираем (только заглавные PN с пробелом или тире: «pN…» — это флаг и имя владельца).
 */
function serialFrom(text: string): string | null {
  const s = text.replace(/^PN(?:\s*[—–-]\s*|\s+)/, '').replace(/\s+/g, '');
  return /^[A-Za-z0-9]{8,32}$/.test(s) && /[A-Za-z]/.test(s) && /\d/.test(s) ? s : null;
}

type SerialReply = {
  status?: string;
  result?: string;
  model?: string;
  month?: number | null;
  year?: number | null;
  owner?: string;
  present?: boolean;
  special?: boolean;
};

async function verifySerial(
  client: Client,
  chatId: number,
  serial: string,
  t: Record<string, string>,
  lang: L,
  keyboard?: Record<string, unknown>,
) {
  // Telegram ID не храним: только HMAC с ключом бота (по нему нельзя узнать чат)
  const tag = await hmacHex(`pelta-serial:${env('TELEGRAM_BOT_TOKEN')}`, String(chatId));
  const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
  const [mine, all] = await Promise.all([
    client.from('pn_serial_checks').select('id', { count: 'exact', head: true }).eq('chat_tag', tag).gte('at', hourAgo),
    client.from('pn_serial_checks').select('id', { count: 'exact', head: true }).gte('at', hourAgo),
  ]);
  if ((mine.count ?? 0) >= SERIAL_PER_CHAT_HOUR || (all.count ?? 0) >= SERIAL_ALL_HOUR) {
    if ((mine.count ?? 0) === SERIAL_PER_CHAT_HOUR) secLog('serial_rate_limited', { chat: tagOf(tag) });
    await tg('sendMessage', { chat_id: chatId, text: t.verifyLimit, reply_markup: keyboard });
    return;
  }

  let res: SerialReply | null = null;
  try {
    const r = await fetch(SERIAL_CHECK_URL(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'serial_check', serial }),
      signal: AbortSignal.timeout(12000),
    });
    res = (await r.json()) as SerialReply;
  } catch {
    res = null;
  }
  const known = ['found', 'not_found', 'typo', 'invalid', 'rate'];
  const result = res?.status === 'ok' && res.result && known.includes(res.result) ? res.result : 'error';
  await client.from('pn_serial_checks').insert({ chat_tag: tag, serial: serial.slice(0, 40), result });
  // Журнал хранится не дольше года
  background(
    (async () => {
      await client.from('pn_serial_checks').delete().lt('at', new Date(Date.now() - 365 * 86400 * 1000).toISOString());
    })(),
  );

  if (result === 'found' && res) {
    // Тот же настоящий номер проверяли из других чатов за 90 дней — возможна копия номера на подделке
    const { data } = await client
      .from('pn_serial_checks')
      .select('chat_tag')
      .eq('serial', serial)
      .eq('result', 'found')
      .gte('at', new Date(Date.now() - 90 * 86400 * 1000).toISOString())
      .limit(500);
    const others = new Set((data ?? []).map((row: { chat_tag: string }) => row.chat_tag));
    others.delete(tag);
    const date = res.month && res.year ? `${MONTHS[lang][res.month - 1] ?? ''} ${res.year}`.trim() : '—';
    const owner = String(res.owner || '').split('').join('·') || '—';
    const marks = [res.present ? t.verifyPresent : '', res.special ? t.verifySpecial : ''].filter(Boolean).join(' · ');
    let text = t.verifyOk
      .replace('{serial}', serial)
      .replace('{model}', String(res.model || '—').slice(0, 40))
      .replace('{date}', date)
      .replace('{owner}', owner);
    if (marks) text += `\n${marks}`;
    if (others.size >= 2) {
      text += t.verifyOften;
      secLog('serial_checked_often', { serial: tagOf(await sha256(serial)), chats: others.size + 1 });
    }
    await tg('sendMessage', { chat_id: chatId, text, reply_markup: keyboard });
    return;
  }
  const key: Record<string, string> = {
    not_found: 'verifyNotFound',
    typo: 'verifyTypo',
    invalid: 'verifyTypo',
    rate: 'verifyLimit',
    error: 'verifyError',
  };
  await tg('sendMessage', { chat_id: chatId, text: t[key[result]], reply_markup: keyboard });
}

type Client = ReturnType<typeof db>;

/**
 * Кнопка «Меню» рядом с полем ввода: «Проверить сертификат» видна всегда, даже если клавиатура скрыта.
 * Ставится один раз на запуск функции (повтор безопасен).
 */
let commandsSet = false;
function ensureCommands() {
  if (commandsSet) return;
  commandsSet = true;
  const cmds = (l: L) => [
    { command: 'check', description: T[l].cmdCheck },
    { command: 'start', description: T[l].cmdStart },
  ];
  background(
    Promise.all([
      tg('setMyCommands', { commands: cmds('ru') }),
      tg('setMyCommands', { commands: cmds('ru'), language_code: 'ru' }),
      tg('setMyCommands', { commands: cmds('uz'), language_code: 'uz' }),
      tg('setMyCommands', { commands: cmds('en'), language_code: 'en' }),
      tg('setChatMenuButton', { menu_button: { type: 'commands' } }),
    ]).catch(() => (commandsSet = false)),
  );
}

/** Все активные @ники аккаунта: у одного аккаунта Telegram их может быть несколько. */
async function usernamesOf(tgId: number, known?: string): Promise<string[]> {
  const names: string[] = known ? [known] : [];
  try {
    const r = await tg('getChat', { chat_id: tgId });
    if (r.ok && r.result) {
      if (r.result.username) names.push(r.result.username);
      names.push(...(r.result.active_usernames ?? []));
    }
  } catch {
    /* ignore */
  }
  const seen = new Set<string>();
  return names.filter((n) => /^[A-Za-z0-9_]{3,32}$/.test(n) && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase())).slice(0, 10);
}

/** Записать Telegram ID и все @ники клиента в профиль (по номеру). Ошибки не мешают входу. */
async function saveTelegram(client: Client, phone: string, tgId: number | undefined, username: string | undefined) {
  if (!tgId) return false;
  try {
    const names = await usernamesOf(tgId, username);
    await client.from('pn_telegram_links').update({ tg_username: names[0] ?? null }).eq('chat_id', tgId);
    const { data } = await client.rpc('pn_bot_set_telegram', { p_phone: phone, p_tg_id: tgId, p_usernames: names });
    return data === true;
  } catch {
    return false;
  }
}

/** Последний ожидающий вход этого чата (не старше 10 минут). */
async function pendingLogin(client: Client, chatId: number) {
  const { data } = await client
    .from('pn_login_requests')
    .select('nonce_hash, nonce_enc, checked')
    .eq('chat_id', chatId)
    .eq('status', 'pending')
    .gt('created_at', new Date(Date.now() - LOGIN_TTL_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as { nonce_hash: string; nonce_enc: string; checked: boolean } | null;
}

/** Просьба нажать проверочное число (то же, что показано на сайте). */
async function askNumber(chatId: number, req: { nonce_enc: string }, t: Record<string, string>) {
  const nonce = await decrypt(req.nonce_enc);
  if (!nonce) {
    await tg('sendMessage', { chat_id: chatId, text: t.expired, reply_markup: { remove_keyboard: true } });
    return;
  }
  await tg('sendMessage', { chat_id: chatId, text: t.check, reply_markup: numberKeyboard(await checkNumber(nonce)) });
}

/** Подтверждает вход и отвечает в чат кнопкой возврата на сайт. */
async function confirmLogin(client: Client, chatId: number, req: { nonce_hash: string; nonce_enc: string }, phone: string, t: Record<string, string>) {
  const { data } = await client
    .from('pn_login_requests')
    .update({ status: 'confirmed', phone_enc: await encrypt(phone), confirmed_at: new Date().toISOString() })
    .eq('nonce_hash', req.nonce_hash)
    .eq('status', 'pending')
    .select('nonce_hash');
  if (!data?.length) return false;
  const nonce = await decrypt(req.nonce_enc);
  await tg('sendMessage', {
    chat_id: chatId,
    text: t.loggedIn,
    reply_markup: {
      inline_keyboard: [[{ text: t.back, url: nonce ? `${siteUrl()}/#/login?tg=${nonce}` : `${siteUrl()}/#/login` }]],
    },
  });
  return true;
}

// ---------- 1. Обновления от Telegram ----------
async function handleTelegram(req: Request) {
  if (!safeEqual(req.headers.get('x-telegram-bot-api-secret-token') ?? '', env('TELEGRAM_WEBHOOK_SECRET'))) {
    secLog('tg_webhook_forbidden', {}, req);
    return new Response('forbidden', { status: 403 });
  }
  const update = await req.json().catch(() => null);
  const msg = update?.message;
  if (!msg?.chat?.id || msg.chat.type !== 'private') return json({ ok: true });

  const chatId = msg.chat.id as number;
  const lang = langOf(msg.from?.language_code);
  const t = T[lang];
  const client = db();
  ensureCommands();
  // Клавиатура не прячется после нажатия: «Проверить сертификат» всегда под рукой (и на телефоне)
  const keyboardFor = (withShare: boolean) => ({
    keyboard: withShare ? [[{ text: t.share, request_contact: true }], [{ text: t.verify }]] : [[{ text: t.verify }]],
    resize_keyboard: true,
    is_persistent: true,
  });
  const shareKeyboard = keyboardFor(true);

  // Контакт: подтверждение номера
  if (msg.contact) {
    if (!msg.from?.id || msg.contact.user_id !== msg.from.id) {
      // Попытка подтвердить чужой номер (переслан контакт другого человека)
      secLog('tg_foreign_contact', { chat: tagOf(await sha256(String(chatId))) });
      await tg('sendMessage', { chat_id: chatId, text: t.notOwn, reply_markup: shareKeyboard });
      return json({ ok: true });
    }
    const phone = toE164(msg.contact.phone_number);
    if (!phone) return json({ ok: true });
    const { error } = await client.from('pn_telegram_links').upsert({
      phone_hash: await phoneHash(phone),
      chat_id: chatId,
      phone_enc: await encrypt(phone),
      tg_username: msg.from?.username ?? null,
      linked_at: new Date().toISOString(),
    });
    if (error) return json({ ok: true });
    await saveTelegram(client, phone, msg.from?.id, msg.from?.username);

    const login = await pendingLogin(client, chatId);
    if (login && !login.checked) {
      // Номер сохранён, но вход ещё не подтверждён проверочным числом
      await askNumber(chatId, login, t);
      return json({ ok: true });
    }
    if (login && (await confirmLogin(client, chatId, login, phone, t))) return json({ ok: true });

    await tg('sendMessage', {
      chat_id: chatId,
      text: t.done,
      reply_markup: {
        inline_keyboard: [[{ text: t.shop, web_app: { url: shopUrl() } }], [{ text: t.back, url: `${siteUrl()}/#/login` }]],
      },
    });
    return json({ ok: true });
  }

  const text = typeof msg.text === 'string' ? msg.text.trim() : '';

  // /delete — удалить номер и связь с ботом (то же делает удаление аккаунта на сайте)
  if (/^\/(delete|forget)(@\w+)?$/i.test(text)) {
    await client.from('pn_telegram_links').delete().eq('chat_id', chatId);
    await client.from('pn_login_requests').delete().eq('chat_id', chatId);
    await tg('sendMessage', { chat_id: chatId, text: t.forgot, reply_markup: { remove_keyboard: true } });
    return json({ ok: true });
  }

  const known = await client
    .from('pn_telegram_links')
    .select('phone_enc')
    .eq('chat_id', chatId)
    .not('phone_enc', 'is', null)
    .order('linked_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const knownPhone = known.data?.phone_enc ? await decrypt(known.data.phone_enc) : null;

  const mainKeyboard = keyboardFor(!knownPhone);

  // Ссылка/QR из сертификата: t.me/peltanera_bot?start=c_<номер> — проверка сразу после «Старт»
  const deep = text.match(/^\/start\s+c_([A-Za-z0-9]{6,32})$/);
  if (deep) {
    const s = serialFrom(deep[1]);
    if (s) await verifySerial(client, chatId, s, t, lang, mainKeyboard);
    else await tg('sendMessage', { chat_id: chatId, text: t.verifyTypo, reply_markup: mainKeyboard });
    return json({ ok: true });
  }

  // Проверка сертификата подлинности: кнопка, /check или ?start=check — спросить номер;
  // /check <номер> или просто номер — проверить
  if (VERIFY_TEXTS.has(text) || /^\/(check|verify)(@\w+)?$/i.test(text) || /^\/start\s+check$/i.test(text)) {
    await tg('sendMessage', {
      chat_id: chatId,
      text: t.verifyAsk,
      reply_markup: { force_reply: true, input_field_placeholder: 'ID' },
    });
    return json({ ok: true });
  }
  const checkCmd = text.match(/^\/(?:check|verify)(?:@\w+)?\s+(.+)$/i);
  const serial = serialFrom(checkCmd ? checkCmd[1] : text);
  if (serial) {
    await verifySerial(client, chatId, serial, t, lang, mainKeyboard);
    return json({ ok: true });
  }
  if (checkCmd) {
    await tg('sendMessage', { chat_id: chatId, text: t.verifyTypo, reply_markup: mainKeyboard });
    return json({ ok: true });
  }

  // Знакомый клиент написал боту («Старт» и т. п.) — обновляем его Telegram в профиле
  if (knownPhone) await saveTelegram(client, knownPhone, msg.from?.id, msg.from?.username);

  // Вход с сайта: /start L_<ключ>
  const m = text.match(/^\/start\s+L_([A-Za-z0-9_-]{40,60})$/);
  if (m) {
    await client.from('pn_login_requests').delete().lt('created_at', new Date(Date.now() - 24 * 3600 * 1000).toISOString());
    const nonceHash = await sha256(m[1]);
    const { error } = await client
      .from('pn_login_requests')
      .insert({ nonce_hash: nonceHash, nonce_enc: await encrypt(m[1]), chat_id: chatId, status: 'pending' });
    if (error) {
      // Повторное нажатие той же ссылки — просто показываем кнопки ещё раз
      const { data } = await client.from('pn_login_requests').select('chat_id, status').eq('nonce_hash', nonceHash).maybeSingle();
      if (!data || data.chat_id !== chatId || data.status !== 'pending') {
        await tg('sendMessage', { chat_id: chatId, text: t.expired });
        return json({ ok: true });
      }
    }
    // Сначала — проверочное число с сайта
    await tg('sendMessage', {
      chat_id: chatId,
      text: knownPhone ? `${t.check}\n\n📱 ${maskPhone(knownPhone)}` : t.check,
      reply_markup: numberKeyboard(await checkNumber(m[1])),
    });
    return json({ ok: true });
  }

  // Нажато проверочное число
  if (/^\d{2}$/.test(text)) {
    const login = await pendingLogin(client, chatId);
    if (!login) {
      await tg('sendMessage', { chat_id: chatId, text: t.expired, reply_markup: { remove_keyboard: true } });
      return json({ ok: true });
    }
    const nonce = await decrypt(login.nonce_enc);
    if (!nonce || Number(text) !== (await checkNumber(nonce))) {
      secLog('login_check_failed', { chat: tagOf(await sha256(String(chatId))) });
      await client.from('pn_login_requests').update({ status: 'rejected' }).eq('nonce_hash', login.nonce_hash).eq('status', 'pending');
      await tg('sendMessage', { chat_id: chatId, text: t.checkFail, reply_markup: { remove_keyboard: true } });
      return json({ ok: true });
    }
    await client.from('pn_login_requests').update({ checked: true }).eq('nonce_hash', login.nonce_hash).eq('status', 'pending');
    if (knownPhone) {
      // Знакомый номер: число верное — сразу входим
      await confirmLogin(client, chatId, login, knownPhone, t);
      return json({ ok: true });
    }
    await tg('sendMessage', { chat_id: chatId, text: t.checkOk, reply_markup: shareKeyboard });
    return json({ ok: true });
  }

  // «✅ Войти на сайт» (кнопка из старых сообщений) — только после проверочного числа
  if (ENTER_TEXTS.has(text)) {
    const login = await pendingLogin(client, chatId);
    if (!login || !knownPhone) {
      await tg('sendMessage', { chat_id: chatId, text: t.expired, reply_markup: { remove_keyboard: true } });
      return json({ ok: true });
    }
    if (!login.checked) {
      await askNumber(chatId, login, t);
      return json({ ok: true });
    }
    await confirmLogin(client, chatId, login, knownPhone, t);
    return json({ ok: true });
  }

  await tg('sendMessage', {
    chat_id: chatId,
    text: knownPhone ? t.hintKnown : text.startsWith('/start') ? t.hello : t.hint,
    reply_markup: mainKeyboard,
  });
  return json({ ok: true });
}

// ---------- 2. Хук Supabase: отправить код ----------
async function handleHook(req: Request) {
  const hookSecret = env('SEND_SMS_HOOK_SECRET');
  if (!hookSecret || !env('TELEGRAM_BOT_TOKEN')) return fail(500, 'SERVER_NOT_CONFIGURED');

  type HookUser = { id?: string; phone?: string; new_phone?: string };
  type HookSms = { otp?: string; sms_type?: string; phone?: string };
  let user: HookUser;
  let sms: HookSms;
  try {
    const wh = new Webhook(hookSecret.replace('v1,whsec_', ''));
    ({ user, sms } = wh.verify(await req.text(), Object.fromEntries(req.headers)) as { user: HookUser; sms: HookSms });
  } catch {
    secLog('sms_hook_bad_signature', {}, req);
    return fail(401, 'INVALID_SIGNATURE');
  }

  // Куда отправлять код. При смене номера (sms_type = phone_change) код должен прийти
  // на НОВЫЙ номер: иначе владелец старого номера подтвердил бы чужой номер своим кодом.
  const smsType = String(sms?.sms_type ?? '');
  const newPhone = toE164(user?.new_phone ?? '');
  const isChange = smsType === 'phone_change';
  if (!isChange && !smsType && newPhone) {
    // Старый формат хука без типа, но идёт смена номера — не рискуем, код не отправляем
    secLog('phone_change_refused', { reason: 'no_sms_type' }, null, user?.id ?? null);
    return fail(400, 'PHONE_CHANGE_UNSUPPORTED');
  }
  let target: string | null;
  if (isChange) {
    target = newPhone;
    const smsPhone = toE164(sms?.phone ?? '');
    if (!target || (smsPhone && smsPhone !== target)) {
      secLog('phone_change_refused', { reason: 'target_mismatch' }, null, user?.id ?? null);
      return fail(400, 'PHONE_INVALID');
    }
  } else {
    target = toE164(sms?.phone || user?.phone || '');
  }
  const otp = String(sms?.otp ?? '');
  if (!target) return fail(400, 'PHONE_INVALID');
  const phone: string = target;
  if (!/^\d{4,8}$/.test(otp)) return fail(400, 'OTP_INVALID');

  const client = db();
  const hash = await phoneHash(phone);

  // Автоматический вход через бота: код не отправляем, а отдаём серверу (см. handleClaim).
  // Только для входа: при смене номера код всегда уходит владельцу нового номера.
  if (!isChange) {
    const { data: claiming } = await client
      .from('pn_login_requests')
      .update({ otp_enc: await encrypt(otp) })
      .eq('phone_hash', hash)
      .eq('status', 'claiming')
      .gt('confirmed_at', new Date(Date.now() - LOGIN_TTL_MS).toISOString())
      .select('nonce_hash');
    if (claiming?.length) return json({});
  }

  // Номер должен быть подтверждён в боте
  const { data: link } = await client.from('pn_telegram_links').select('chat_id').eq('phone_hash', hash).maybeSingle();
  if (!link?.chat_id) {
    // Код запрошен на номер, который владелец не подтверждал в боте (или чужой номер при смене)
    secLog(isChange ? 'phone_change_refused' : 'otp_need_bot', { ph: tagOf(hash), type: smsType || 'sms' }, null, user?.id ?? null);
    return fail(400, 'NEED_BOT');
  }

  // Лимиты (атомарно в базе)
  const dailyLimit = Number(env('OTP_DAILY_LIMIT') || '300') || 300;
  const { data: verdict, error } = await client.rpc('pn_otp_allow', {
    p_hash: hash,
    p_per_hour: PER_HOUR,
    p_per_day: PER_DAY,
    p_global_day: dailyLimit,
  });
  if (error) return fail(500, 'RATE_LIMIT_UNAVAILABLE');
  if (verdict === 'phone_hour' || verdict === 'phone_day' || verdict === 'global_day') {
    secLog('otp_rate_limited', { ph: tagOf(hash), verdict, type: smsType || 'sms' }, null, user?.id ?? null);
    return fail(429, verdict === 'global_day' ? 'DAILY_LIMIT' : 'TOO_MANY_CODES');
  }
  if (isChange) secLog('phone_change_code_sent', { ph: tagOf(hash) }, null, user?.id ?? null);

  // Язык клиента здесь неизвестен — отправляем на русском и английском
  const text = `${T.ru.code.replace('{code}', otp)}\n\n— — —\n\n${T.en.code.replace('{code}', otp)}`;
  const sent = await tg('sendMessage', { chat_id: link.chat_id, text, protect_content: true });
  if (!sent.ok) {
    // Клиент заблокировал бота — нужно открыть его заново
    if (/blocked|chat not found|deactivated/i.test(sent.description ?? '')) {
      await client.from('pn_telegram_links').delete().eq('phone_hash', hash);
      return fail(400, 'NEED_BOT');
    }
    return fail(502, 'SEND_FAILED');
  }
  // Код ушёл в чат клиента — заодно обновляем его Telegram в профиле (в фоне, чтобы не задерживать вход)
  background(
    (async () => {
      await client.from('pn_telegram_links').update({ phone_enc: await encrypt(phone) }).eq('phone_hash', hash).is('phone_enc', null);
      await saveTelegram(client, phone, link.chat_id, undefined);
    })(),
  );
  return json({});
}

/** Фоновая задача: Supabase дожидается её после ответа. */
function background(p: Promise<unknown>) {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p.catch(() => null));
  else p.catch(() => null);
}

// ---------- 4. Разовые действия по одноразовому ключу (хеш ключа записывается в pn_bot_jobs) ----------
async function takeJob(client: Client, token: unknown): Promise<'ok' | 'bad_request' | 'forbidden'> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,80}$/.test(token)) return 'bad_request';
  const { data: job } = await client
    .from('pn_bot_jobs')
    .delete()
    .eq('token_hash', await sha256(token))
    .gt('created_at', new Date(Date.now() - 3600 * 1000).toISOString())
    .select('token_hash');
  if (!job?.length) secLog('bot_job_forbidden');
  return job?.length ? 'ok' : 'forbidden';
}

/** Кнопка «Магазин» в меню бота: открывает сайт как мини-приложение */
async function handleSetupMenu(req: Request) {
  const reply = (body: Record<string, unknown>) => json(body, 200, CORS);
  const body = await req.json().catch(() => null);
  const job = await takeJob(db(), body?.token);
  if (job !== 'ok') return reply({ status: job });
  const r = await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Магазин', web_app: { url: shopUrl() } } });
  return reply({ status: r.ok ? 'ok' : 'error', description: r.description ?? null });
}

/** Синхронизация: Telegram всех клиентов бота в профили */
async function handleSync(req: Request) {
  const reply = (body: Record<string, unknown>) => json(body, 200, CORS);
  const body = await req.json().catch(() => null);
  const client = db();
  const job = await takeJob(client, body?.token);
  if (job !== 'ok') return reply({ status: job });

  const { data: links } = await client.from('pn_telegram_links').select('chat_id, phone_enc').limit(2000);
  let updated = 0;
  let noPhone = 0;
  let noAccount = 0;
  for (const l of (links ?? []) as { chat_id: number; phone_enc: string | null }[]) {
    const phone = l.phone_enc ? await decrypt(l.phone_enc) : null;
    if (!phone) {
      noPhone++;
      continue;
    }
    if (await saveTelegram(client, phone, l.chat_id, undefined)) updated++;
    else noAccount++;
  }
  return reply({ status: 'ok', total: links?.length ?? 0, updated, no_phone: noPhone, no_account: noAccount });
}

// ---------- 3. Сайт: забрать вход, подтверждённый в боте ----------
/** Клиент удаляет аккаунт на сайте: стираем связь его номера с ботом и запросы входа. */
async function handleForget(req: Request) {
  const reply = (body: Record<string, unknown>) => json(body, 200, CORS);
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt || jwt.length > 4000) return reply({ status: 'auth' });
  const { data, error } = await db().auth.getUser(jwt);
  const phone = toE164(data?.user?.phone ?? '');
  if (error || !phone) return reply({ status: 'auth' });
  const client = db();
  const hash = await phoneHash(phone);
  const { data: links } = await client.from('pn_telegram_links').select('chat_id').eq('phone_hash', hash);
  const chats = (links ?? []).map((l: { chat_id: number }) => l.chat_id);
  await client.from('pn_telegram_links').delete().eq('phone_hash', hash);
  await client.from('pn_login_requests').delete().eq('phone_hash', hash);
  if (chats.length) await client.from('pn_login_requests').delete().in('chat_id', chats);
  return reply({ status: 'ok' });
}

async function handleClaim(body: { action?: string; nonce?: unknown } | null) {
  const reply = (body: Record<string, unknown>) => json(body, 200, CORS);
  if (body?.action !== 'claim' || !isNonce(body.nonce)) return reply({ status: 'bad_request' });

  const client = db();
  const nonceHash = await sha256(body.nonce);
  const { data: row } = await client
    .from('pn_login_requests')
    .select('status, created_at, confirmed_at, phone_enc')
    .eq('nonce_hash', nonceHash)
    .maybeSingle();
  if (!row) return reply({ status: 'waiting' }); // бот ещё не открыт
  if (Date.now() - new Date(row.created_at).getTime() > 2 * LOGIN_TTL_MS) return reply({ status: 'expired' });
  if (row.status === 'pending') return reply({ status: 'waiting' });
  if (row.status === 'rejected') return reply({ status: 'rejected' });
  if (row.status !== 'confirmed') return reply({ status: 'used' });

  const phone = row.phone_enc ? await decrypt(row.phone_enc) : null;
  if (!phone) return reply({ status: 'expired' });

  // Забрать может только один запрос
  const { data: locked } = await client
    .from('pn_login_requests')
    .update({ status: 'claiming', phone_hash: await phoneHash(phone), otp_enc: null })
    .eq('nonce_hash', nonceHash)
    .eq('status', 'confirmed')
    .select('nonce_hash');
  if (!locked?.length) return reply({ status: 'used' });

  const release = () => client.from('pn_login_requests').update({ status: 'confirmed' }).eq('nonce_hash', nonceHash);

  // Supabase создаёт код и вызывает наш хук, который сохраняет код в запись входа
  const auth = db().auth;
  const { error: otpError } = await auth.signInWithOtp({ phone, options: { shouldCreateUser: true } });
  if (otpError) {
    await release();
    return reply({ status: 'retry' }); // например, код этому номеру запрашивали меньше минуты назад
  }
  const { data: withOtp } = await client.from('pn_login_requests').select('otp_enc').eq('nonce_hash', nonceHash).maybeSingle();
  const otp = withOtp?.otp_enc ? await decrypt(withOtp.otp_enc) : null;
  if (!otp) {
    await release();
    return reply({ status: 'retry' });
  }

  const { data: verified, error: verifyError } = await db().auth.verifyOtp({ phone, token: otp, type: 'sms' });
  await client
    .from('pn_login_requests')
    .update({ status: verifyError ? 'confirmed' : 'done', otp_enc: null, phone_enc: verifyError ? row.phone_enc : null })
    .eq('nonce_hash', nonceHash);
  if (verifyError || !verified.session) return reply({ status: 'retry' });

  // Аккаунт мог только что появиться — записываем в него Telegram из бота
  const { data: link } = await client
    .from('pn_telegram_links')
    .select('chat_id, tg_username')
    .eq('phone_hash', await phoneHash(phone))
    .maybeSingle();
  if (link?.chat_id) await saveTelegram(client, phone, link.chat_id, link.tg_username ?? undefined);

  return reply({
    status: 'ok',
    access_token: verified.session.access_token,
    refresh_token: verified.session.refresh_token,
  });
}

// ---------- 5. Мини-приложение: вход по подписи Telegram ----------
type TgUser = { id: number; username?: string; language_code?: string };

/** Проверка initData: подпись Telegram (HMAC-SHA256 с ключом из токена бота), не старше суток. */
async function verifyInitData(initData: string): Promise<TgUser | null> {
  if (!initData || initData.length > 4096) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const k1 = await crypto.subtle.importKey('raw', enc.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = await crypto.subtle.sign('HMAC', k1, enc.encode(env('TELEGRAM_BOT_TOKEN')));
  const k2 = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (!safeEqual(hex(await crypto.subtle.sign('HMAC', k2, enc.encode(check))), hash)) return null;
  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > 24 * 3600) return null;
  try {
    const user = JSON.parse(params.get('user') ?? 'null');
    return user && Number.isSafeInteger(user.id) && user.id > 0 ? (user as TgUser) : null;
  } catch {
    return null;
  }
}

async function handleWebApp(req: Request, body: { initData?: unknown; create?: unknown } | null) {
  const reply = (b: Record<string, unknown>) => json(b, 200, CORS);
  const user = await verifyInitData(typeof body?.initData === 'string' ? body.initData : '');
  if (!user) {
    secLog('webapp_bad_auth', {}, req);
    return reply({ status: 'bad_auth' });
  }

  const client = db();
  const { data: link } = await client
    .from('pn_telegram_links')
    .select('phone_enc')
    .eq('chat_id', user.id)
    .not('phone_enc', 'is', null)
    .order('linked_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const phone = link?.phone_enc ? await decrypt(link.phone_enc) : null;
  if (!phone) return reply({ status: 'need_phone' });

  // Запись входа сразу «подтверждена»: личность подтвердил Telegram, номер — бот
  const b = crypto.getRandomValues(new Uint8Array(32));
  const nonce = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const nonceHash = await sha256(nonce);
  const now = new Date().toISOString();
  const { error: insError } = await client.from('pn_login_requests').insert({
    nonce_hash: nonceHash,
    nonce_enc: await encrypt(nonce),
    chat_id: user.id,
    status: 'claiming',
    checked: true,
    phone_hash: await phoneHash(phone),
    confirmed_at: now,
  });
  if (insError) return reply({ status: 'retry' });
  const finish = () =>
    client.from('pn_login_requests').update({ status: 'done', otp_enc: null, phone_enc: null }).eq('nonce_hash', nonceHash);

  // Supabase создаёт код и вызывает наш хук, который сохраняет код в запись входа
  const { error: otpError } = await db().auth.signInWithOtp({ phone, options: { shouldCreateUser: body?.create === true } });
  if (otpError) {
    await finish();
    return reply({ status: /signup|not allowed|not found/i.test(otpError.message) ? 'no_account' : 'retry' });
  }
  const { data: withOtp } = await client.from('pn_login_requests').select('otp_enc').eq('nonce_hash', nonceHash).maybeSingle();
  const otp = withOtp?.otp_enc ? await decrypt(withOtp.otp_enc) : null;
  if (!otp) {
    await finish();
    return reply({ status: 'retry' });
  }
  const { data: verified, error: verifyError } = await db().auth.verifyOtp({ phone, token: otp, type: 'sms' });
  await finish();
  if (verifyError || !verified.session) return reply({ status: 'retry' });

  background(saveTelegram(client, phone, user.id, user.username));
  return reply({
    status: 'ok',
    access_token: verified.session.access_token,
    refresh_token: verified.session.refresh_token,
  });
}

async function route(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return new Response('ok', { status: 200 });
  if (req.headers.has('x-telegram-bot-api-secret-token')) return handleTelegram(req);
  if (req.headers.has('webhook-signature')) return handleHook(req);
  if (new URL(req.url).searchParams.get('action') === 'forget') return handleForget(req);
  const action = new URL(req.url).searchParams.get('action');
  if (action === 'sync_tg') return handleSync(req);
  if (action === 'setup_menu') return handleSetupMenu(req);
  const body = await req.json().catch(() => null);
  if (body?.action === 'webapp') return handleWebApp(req, body);
  return handleClaim(body);
}

Deno.serve(async (req) => {
  const res = await route(req);
  const headers = new Headers(res.headers);
  // Ответы (в том числе с токенами входа) не кэшируются
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  // Ответ читают только страницы сайта
  const origin = allowedOrigin(req.headers.get('Origin'));
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
});
