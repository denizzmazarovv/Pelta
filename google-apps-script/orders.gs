// ====================
// PELTA NERA — заказы, клиенты, рассылка, роли
// Заказ принимается только от клиента, вошедшего на сайт по номеру телефона.
// Цены, баллы и номер заказа считает база Supabase (pn_create_order). Скидок нет:
// за выполненный заказ клиент получает баллы и может уменьшить ими цену следующего заказа.
// Роль клиента (колонка «Роль») и статус заказа (колонка «Статус») отсюда передаются
// в базу с секретным ключом скрипта — с сайта их изменить нельзя.
// ====================
const SUPABASE_URL = "https://misuvgnzuustjptkvsvx.supabase.co";
// Публичный ключ (тот же, что в коде сайта). Секретный ключ сюда НЕ вставлять.
const SUPABASE_PUBLIC_KEY = "sb_publishable_eBcdReBCxn6JwNoAQw8BKg_eb4JoXRA";
const ORDERS_PER_HOUR = 5;

const ORDERS_SHEET = "Orders PeltaNera";
const ORDERS_HEADER = ["Дата и время", "Имя клиента", "Телефон", "Адрес", "Комментарий", "Итого", "Товары", "Статус", "ID", "Связь"];
const ORDER_STATUSES = ["Новый", "Подтверждён", "Отправлен", "Выполнен", "Отменён"];

const USERS_SHEET = "Users PeltaNera";
// Рядом с номером — ссылки на чат и все @ники клиента в Telegram (из бота и указанные на сайте)
const USERS_HEADER = ["ID", "Дата регистрации", "Имя", "Номер", "Чат Telegram", "Telegram", "Telegram ID", "Instagram", "Статус", "Подтверждён", "Роль", "Уровень", "Покупок", "Код запрошен", "Интересы", "Рассылка", "Баллы"];
const ROLES = ["VIP", "CEO"];

// Ссылки на закрытые Telegram-каналы ролей: вставляете в колонку «Ссылка на закрытый канал»
const ROLES_SHEET = "Roles PeltaNera";
const ROLES_HEADER = ["Роль", "Ссылка на закрытый канал", "Баллы %", "Нужно покупок"];
// Старые названия колонок: данные под ними переносятся в новые
const HEADER_ALIASES = { "Баллы %": "Скидка %" };

const NEWS_SHEET = "Newsletter PeltaNera";
const NEWS_HEADER = ["ID", "Дата подписки", "Email", "Интересы", "Язык"];

// Сообщения с формы «Связаться» (приходят через базу, с защитой от спама)
const MESSAGES_SHEET = "Messages PeltaNera";
const MESSAGES_HEADER = ["ID", "Дата", "Имя", "Телефон", "Email", "Сообщение", "Язык", "Аккаунт"];

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Текст без управляющих символов, с ограничением длины
function clean_(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, max);
}

// Для сообщения Telegram (parse_mode HTML)
function html_(v) {
  return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Для таблицы: значение не должно стать формулой
function cell_(v) {
  const s = String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

// Все аккаунты Telegram клиента: ссылки на чат, @ники и ID.
// accounts — [{ id, usernames: [...] }] из бота, typed — ник, который клиент указал сам.
function telegramInfo_(accounts, typed) {
  const ok = function (n) { return /^[A-Za-z0-9_]{3,32}$/.test(String(n)); };
  const names = [], ids = [], links = [], seen = {};
  const add = function (n) {
    const k = String(n).toLowerCase();
    if (seen[k]) return;
    seen[k] = true;
    names.push("@" + n);
    links.push({ text: "t.me/" + n, url: "https://t.me/" + n });
  };
  (Array.isArray(accounts) ? accounts : []).forEach(function (a) {
    if (!a || !/^\d{1,20}$/.test(String(a.id))) return;
    ids.push(String(a.id));
    const own = (Array.isArray(a.usernames) ? a.usernames : []).filter(ok);
    own.forEach(add);
    if (!own.length) links.push({ text: "чат по ID " + a.id, url: "tg://user?id=" + a.id });
  });
  const t = clean_(typed || "", 40);
  if (/^@[A-Za-z0-9_]{3,32}$/.test(t)) add(t.slice(1));
  else if (t && !seen[t.toLowerCase()]) names.push(t);
  return { names: names.join(", "), ids: ids.join(", "), links: links };
}

// Ячейка с несколькими ссылками (по одной на строку). Ссылки tg:// таблица может не принять —
// тогда остаются только ссылки t.me, а чат по ID виден текстом.
function setLinks_(range, links) {
  const build = function (list, withTg) {
    const text = list.map(function (l) { return l.text; }).join("\n");
    const b = SpreadsheetApp.newRichTextValue().setText(text);
    let pos = 0;
    list.forEach(function (l) {
      if (withTg || /^https:/.test(l.url)) b.setLinkUrl(pos, pos + l.text.length, l.url);
      pos += l.text.length + 1;
    });
    return b.build();
  };
  if (!links.length) { range.clearContent(); return; }
  try { range.setRichTextValue(build(links, true)); }
  catch (err) { range.setRichTextValue(build(links, false)); }
}

// Аккаунты из события: новый формат (tg_accounts) или один аккаунт (tg_id / tg_username)
function accountsOf_(u) {
  if (Array.isArray(u.tg_accounts) && u.tg_accounts.length) return u.tg_accounts;
  return u.tg_id ? [{ id: u.tg_id, usernames: u.tg_username ? [u.tg_username] : [] }] : [];
}

// Ник Instagram → ячейка-ссылка (ник проверен, поэтому формула безопасна)
function igCell_(handle) {
  const h = String(handle || "");
  return /^@[A-Za-z0-9._]{1,30}$/.test(h) ? '=HYPERLINK("https://instagram.com/' + h.slice(1) + '","' + h + '")' : cell_(clean_(h, 40));
}

// Сумма в сумах: 1 234 000 сум
function money_(n) {
  return Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " сум";
}

function fmt_(iso) {
  return iso ? Utilities.formatDate(new Date(iso), "Asia/Tashkent", "dd.MM.yyyy HH:mm:ss") : "";
}

function prefsLabel_(p) {
  const a = Array.isArray(p) ? p : [];
  if (a.indexOf("women") >= 0 && a.indexOf("men") >= 0) return "Все";
  if (a.indexOf("women") >= 0) return "Женское";
  if (a.indexOf("men") >= 0) return "Мужское";
  return "";
}

// Вызов функции Supabase. token — вход клиента (для заказа), иначе публичный доступ.
function rpc_(name, payload, token) {
  const headers = { apikey: SUPABASE_PUBLIC_KEY };
  if (token) headers.Authorization = "Bearer " + token;
  const res = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/rpc/" + name, {
    method: "post",
    contentType: "application/json",
    headers: headers,
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  let body = null;
  try { body = JSON.parse(res.getContentText()); } catch (err) { body = null; }
  return { code: res.getResponseCode(), body: body };
}

function verifiedUser_(token) {
  if (!token || typeof token !== "string" || token.length > 4000) return null;
  const res = UrlFetchApp.fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: SUPABASE_PUBLIC_KEY, Authorization: "Bearer " + token },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return null;
  const u = JSON.parse(res.getContentText());
  if (!u || !u.id || !u.phone || !u.phone_confirmed_at) return null;
  return { id: u.id, phone: "+" + String(u.phone).replace(/\D/g, "") };
}

function rateOk_(userId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const cache = CacheService.getScriptCache();
    const key = "ord_" + userId;
    const n = Number(cache.get(key) || 0);
    if (n >= ORDERS_PER_HOUR) return false;
    cache.put(key, String(n + 1), 3600);
    return true;
  } finally {
    lock.releaseLock();
  }
}

// Лист с нужными колонками. Если колонки поменялись — данные переставляются по названиям.
function sheetWithHeader_(name, header) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    sheet.setFrozenRows(1);
  }
  const width = Math.max(sheet.getLastColumn(), 1);
  const cur = sheet.getRange(1, 1, 1, width).getValues()[0].map(String);
  if (cur.slice(0, header.length).join("|") === header.join("|") && cur.length <= header.length) return sheet;

  const last = sheet.getLastRow();
  if (last > 1 && cur.some(Boolean)) {
    const data = sheet.getRange(2, 1, last - 1, width).getValues();
    const idx = header.map(function (h) {
      const i = cur.indexOf(h);
      return i >= 0 || !HEADER_ALIASES[h] ? i : cur.indexOf(HEADER_ALIASES[h]);
    });
    const moved = data.map(function (r) { return idx.map(function (i) { return i >= 0 ? r[i] : ""; }); });
    sheet.getRange(2, 1, last - 1, width).clearContent();
    sheet.getRange(2, 1, moved.length, header.length).setValues(moved);
  }
  if (width > header.length) sheet.getRange(1, header.length + 1, 1, width - header.length).clearContent();
  sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight("bold");
  // Колонки переехали: выпадающие списки, пометки и подсветку ставим заново на свои места
  if (sheet.getMaxRows() > 1 && (name === USERS_SHEET || name === ORDERS_SHEET)) {
    sheet.getRange(2, 1, sheet.getMaxRows() - 1, Math.max(width, header.length)).clearDataValidations().clearNote().setBackground(null);
    applyValidation_(sheet, name);
  }
  return sheet;
}

// Выпадающие списки: роль клиента и статус заказа
function applyValidation_(sheet, name) {
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  if (name === USERS_SHEET) {
    sheet.getRange(2, USERS_HEADER.indexOf("Роль") + 1, rows, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(ROLES, true).setAllowInvalid(false).build());
  } else if (name === ORDERS_SHEET) {
    sheet.getRange(2, ORDERS_HEADER.indexOf("Статус") + 1, rows, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(ORDER_STATUSES, true).setAllowInvalid(false).build());
  }
}

// ====================
// КЛИЕНТЫ И РАССЫЛКА: Supabase присылает одноразовый ID события, данные скрипт забирает сам
// ====================
function takeUserEvent_(eventId) {
  // До 3 попыток: при одновременных событиях Supabase иногда отвечает ошибкой
  for (let i = 0; i < 3; i++) {
    const r = rpc_("pn_take_sheet_event", { p_id: eventId });
    if (r.code === 200) return r.body && r.body.id ? r.body : null;
    Logger.log("pn_take_sheet_event " + r.code);
    Utilities.sleep(1000 * (i + 1));
  }
  return null;
}

function handleNewsletter_(n) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = sheetWithHeader_(NEWS_SHEET, NEWS_HEADER);
    const id = String(n.id);
    const found = sheet.getRange("A:A").createTextFinder(id).matchEntireCell(true).findNext();
    const row = found ? found.getRow() : sheet.getLastRow() + 1;
    sheet.getRange(row, 1, 1, NEWS_HEADER.length).setValues([[
      id,
      fmt_(n.created_at),
      cell_(clean_(n.email, 120)),
      prefsLabel_(n.prefs),
      clean_(n.lang || "", 5).toUpperCase()
    ]]);
  } finally {
    lock.releaseLock();
  }
  return reply_({ status: "ok" });
}

// Сообщение с сайта: строка в листе и уведомление в канал
function handleContact_(m) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = sheetWithHeader_(MESSAGES_SHEET, MESSAGES_HEADER);
    const id = String(m.id);
    const found = sheet.getRange("A:A").createTextFinder(id).matchEntireCell(true).findNext();
    if (found) return reply_({ status: "ok" });
    sheet.appendRow([
      id,
      fmt_(m.created_at),
      cell_(clean_(m.name, 60)),
      cell_(clean_(m.phone, 20)),
      cell_(clean_(m.email, 120)),
      cell_(clean_(m.message, 500)),
      clean_(m.lang || "", 5).toUpperCase(),
      m.user_id ? "Да" : "Нет"
    ]);
  } finally {
    lock.releaseLock();
  }

  const text =
`✉️ <b>СООБЩЕНИЕ С САЙТА PELTA NERA</b>
━━━━━━━━━━━━━━━━━━

👤 <b>Имя:</b> ${html_(clean_(m.name, 60))}
${m.user_id ? "✅ Клиент вошёл — номер подтверждён" : "⚠️ Гость — номер не подтверждён"}
📞 <b>Телефон:</b> ${html_(clean_(m.phone, 20) || "—")}
📧 <b>Email:</b> ${html_(clean_(m.email, 120) || "—")}

💬 ${html_(clean_(m.message, 500))}

🕒 ${fmt_(m.created_at)}`;
  UrlFetchApp.fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ chat_id: CHAT_ID, text: text, parse_mode: "HTML" }),
    muteHttpExceptions: true
  });
  return reply_({ status: "ok" });
}

// Клиент удалил аккаунт: стираем его личные данные в таблице клиентов и подписке.
// Заказы остаются (их нужно хранить для учёта продаж).
function handleDeleted_(d) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const users = sheetWithHeader_(USERS_SHEET, USERS_HEADER);
    const found = users.getRange("A:A").createTextFinder(String(d.id)).matchEntireCell(true).findNext();
    if (found) {
      const row = found.getRow();
      const col = function (h) { return USERS_HEADER.indexOf(h) + 1; };
      ["Имя", "Номер", "Чат Telegram", "Telegram", "Telegram ID", "Instagram", "Роль", "Уровень", "Интересы", "Рассылка", "Код запрошен", "Баллы"].forEach(function (h) {
        users.getRange(row, col(h)).clearContent().setNote("").setBackground(null);
      });
      users.getRange(row, col("Статус")).setValue("🗑 Удалён " + fmt_(new Date().toISOString()));
    }
    if (d.newsletter_id) {
      const news = sheetWithHeader_(NEWS_SHEET, NEWS_HEADER);
      const n = news.getRange("A:A").createTextFinder(String(d.newsletter_id)).matchEntireCell(true).findNext();
      if (n) news.deleteRow(n.getRow());
    }
  } finally {
    lock.releaseLock();
  }
  return reply_({ status: "ok" });
}

function handleUserEvent_(eventId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(eventId))) return reply_({ status: "error", code: "bad" });
  const u = takeUserEvent_(eventId);
  if (!u) return reply_({ status: "ignored" });
  if (u.kind === "newsletter") return handleNewsletter_(u);
  if (u.kind === "contact") return handleContact_(u);
  if (u.kind === "deleted") return handleDeleted_(u);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let isNew = false;
  try {
    const sheet = sheetWithHeader_(USERS_SHEET, USERS_HEADER);
    const col = function (h) { return USERS_HEADER.indexOf(h); };
    const found = sheet.getRange("A:A").createTextFinder(u.id).matchEntireCell(true).findNext();
    const row = found ? found.getRow() : sheet.getLastRow() + 1;
    const old = found ? sheet.getRange(row, 1, 1, USERS_HEADER.length).getValues()[0] : [];
    const wasConfirmed = String(old[col("Статус")] || "").indexOf("✅") === 0;

    const tgi = telegramInfo_(accountsOf_(u), u.telegram);
    const values = [
      u.id,
      fmt_(u.created_at),
      cell_(clean_(u.name || old[col("Имя")] || "", 40)),
      cell_(u.phone || old[col("Номер")] || ""),
      "",
      cell_(tgi.names),
      cell_(tgi.ids),
      u.instagram ? igCell_(u.instagram) : "",
      u.confirmed ? "✅ Подтверждён" : "⏳ Не подтверждён",
      fmt_(u.confirmed_at) || old[col("Подтверждён")] || "",
      u.role ? String(u.role).toUpperCase() : "",
      u.level || "",
      typeof u.done_orders === "number" ? u.done_orders : old[col("Покупок")] || 0,
      fmt_(u.last_code_at) || old[col("Код запрошен")] || "",
      Array.isArray(u.prefs) ? prefsLabel_(u.prefs) : old[col("Интересы")] || "",
      typeof u.marketing === "boolean" ? (u.marketing ? "Да" : "Нет") : old[col("Рассылка")] || "",
      typeof u.points === "number" ? u.points : old[col("Баллы")] || 0
    ];
    sheet.getRange(row, 1, 1, values.length).setValues([values]);
    setLinks_(sheet.getRange(row, col("Чат Telegram") + 1), tgi.links);
    sheet.getRange(row, col("Роль") + 1).setNote("").setBackground(null);
    sheet.getRange(row, col("Баллы") + 1).setNote("").setBackground(null);
    isNew = u.kind === "confirmed" && u.confirmed && !wasConfirmed;
  } finally {
    lock.releaseLock();
  }

  // Новый подтверждённый клиент — сообщение в канал
  if (isNew) {
    const text =
`🆕 <b>НОВЫЙ КЛИЕНТ PELTA NERA</b>
━━━━━━━━━━━━━━━━━━

📞 <b>Номер:</b> ${html_(u.phone || "")} ✅
🕒 <b>Регистрация:</b> ${fmt_(u.confirmed_at || u.created_at)}
🆔 <code>${html_(u.id)}</code>`;
    UrlFetchApp.fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ chat_id: CHAT_ID, text: text, parse_mode: "HTML" }),
      muteHttpExceptions: true
    });
  }
  return reply_({ status: "ok" });
}

// ====================
// РОЛИ И СТАТУСЫ ЗАКАЗОВ ИЗ ТАБЛИЦЫ (срабатывает при ручном изменении ячейки)
// ====================
function adminKey_() {
  return PropertiesService.getScriptProperties().getProperty("SHEET_ADMIN_KEY");
}

function onSheetEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  const key = adminKey_();
  if (!key || (name !== USERS_SHEET && name !== ORDERS_SHEET && name !== ROLES_SHEET)) return;

  if (name === ROLES_SHEET) {
    for (let row = Math.max(2, e.range.getRow()); row <= e.range.getLastRow(); row++) {
      if (e.range.getColumn() <= 2 && e.range.getLastColumn() >= 2) saveRoleLink_(sheet, row, key);
      if (e.range.getLastColumn() >= 3) saveTier_(sheet, row, key);
    }
    return;
  }

  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const isUsers = name === USERS_SHEET;

  // Баллы клиента: число в колонке «Баллы» становится его новым остатком
  const pCol = isUsers ? header.indexOf("Баллы") + 1 : 0;
  if (pCol > 0 && pCol >= e.range.getColumn() && pCol <= e.range.getLastColumn()) {
    for (let row = Math.max(2, e.range.getRow()); row <= e.range.getLastRow(); row++) {
      const uid = String(sheet.getRange(row, 1).getValue() || "").trim();
      const cell = sheet.getRange(row, pCol);
      if (!uid) continue;
      const n = Math.floor(Number(String(cell.getValue()).replace(/\s/g, "")));
      const r = n >= 0 ? rpc_("pn_sheet_set_points", { p_key: key, p_user: uid, p_points: n }) : { code: 200, body: "bad_points" };
      if (r.code === 200 && r.body === "ok") cell.setNote("").setBackground(null);
      else cell.setNote("Не сохранено: " + (r.body === "bad_points" ? "нужно целое число от 0" : r.code === 200 ? r.body : "ошибка " + r.code)).setBackground("#f4cccc");
    }
  }

  const col = header.indexOf(isUsers ? "Роль" : "Статус") + 1;
  const idCol = isUsers ? 1 : header.indexOf("ID") + 1;
  if (col < 1 || idCol < 1 || col < e.range.getColumn() || col > e.range.getLastColumn()) return;

  for (let row = Math.max(2, e.range.getRow()); row <= e.range.getLastRow(); row++) {
    const id = String(sheet.getRange(row, idCol).getValue() || "").trim();
    const target = sheet.getRange(row, col);
    if (!id) continue;
    const value = String(target.getValue() || "").trim();
    const r = isUsers
      ? rpc_("pn_sheet_set_role", { p_key: key, p_user: id, p_role: value })
      : rpc_("pn_sheet_set_order_status", { p_key: key, p_order: Number(id), p_status: value });
    if (r.code === 200 && r.body === "ok") {
      target.setNote("").setBackground(null);
    } else {
      target.setNote("Не сохранено: " + (r.code === 200 ? r.body : "ошибка " + r.code)).setBackground("#f4cccc");
    }
  }
}

// Ссылка на закрытый канал (только для ролей VIP / CEO)
function saveRoleLink_(sheet, row, key) {
  const role = String(sheet.getRange(row, 1).getValue() || "").trim();
  const target = sheet.getRange(row, 2);
  if (!role) return;
  const url = String(target.getValue() || "").trim();
  if (ROLES.indexOf(role.toUpperCase()) < 0) {
    if (url) target.setNote("Ссылка работает только для ролей VIP и CEO").setBackground("#f4cccc");
    return;
  }
  const r = rpc_("pn_sheet_set_link", { p_key: key, p_role: role, p_url: url });
  if (r.code === 200 && r.body === "ok") target.setNote("").setBackground(null);
  else target.setNote("Не сохранено: " + (r.code === 200 ? r.body : "ошибка " + r.code) + " (нужна ссылка вида https://t.me/+...)").setBackground("#f4cccc");
}

// Процент баллов (сколько % от оплаченной суммы вернётся баллами) и, для уровней,
// сколько выполненных покупок нужно. Сразу уходит в базу.
function saveTier_(sheet, row, key) {
  const role = String(sheet.getRange(row, 1).getValue() || "").trim();
  if (!role) return;
  const cells = sheet.getRange(row, 3, 1, 2);
  const vals = cells.getValues()[0];
  const discount = Number(String(vals[0]).replace(",", ".").replace("%", ""));
  const orders = vals[1] === "" ? null : Math.floor(Number(vals[1]));
  const r = rpc_("pn_sheet_set_tier", { p_key: key, p_code: role, p_discount: discount, p_min_orders: orders });
  if (r.code === 200 && r.body === "ok") {
    cells.setNote("").setBackground(null);
  } else {
    const why = { bad_discount: "процент баллов должен быть от 0 до 90", bad_orders: "для уровня укажите число покупок (0 и больше)", bad_role: "неизвестная роль" };
    cells.setNote("Не сохранено: " + (why[r.body] || r.body || "ошибка " + r.code)).setBackground("#f4cccc");
  }
}

// Отправить в базу всё, что сейчас написано в листе ролей (если правили до включения синхронизации)
function syncRolesFromSheet() {
  const key = adminKey_();
  if (!key) throw new Error("Сначала выполните setupPeltaAdmin");
  const sheet = sheetWithHeader_(ROLES_SHEET, ROLES_HEADER);
  for (let row = 2; row <= sheet.getLastRow(); row++) {
    saveRoleLink_(sheet, row, key);
    saveTier_(sheet, row, key);
  }
  fillRolesSheet_(key);
  Logger.log("Лист ролей синхронизирован");
}

// Заполнить лист ролей значениями из базы
function fillRolesSheet_(key) {
  const sheet = sheetWithHeader_(ROLES_SHEET, ROLES_HEADER);
  const current = rpc_("pn_sheet_get_roles", { p_key: key }).body;
  if (!Array.isArray(current) || !current.length) return;
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, ROLES_HEADER.length).clearContent().clearNote().setBackground(null);
  sheet.getRange(2, 1, current.length, ROLES_HEADER.length).setValues(current.map(function (r) {
    return [String(r.code).toUpperCase(), r.url || "", Number(r.discount) || 0, r.min_orders == null ? "" : r.min_orders];
  }));
  sheet.getRange(2, 1, current.length, 1).setFontWeight("bold");
  sheet.getRange(1, 3).setNote("Меняйте прямо здесь — на сайте обновится при следующем открытии страницы");
  sheet.getRange(1, 4).setNote("Только для уровней: сколько выполненных заказов нужно. Для VIP / CEO пусто");
}

// Один раз: Выполнить → setupPeltaAdmin. Создаёт секретный ключ скрипта (его не видит никто),
// регистрирует его хеш в Supabase, включает реакцию на правки и выпадающие списки.
function setupPeltaAdmin() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty("SHEET_ADMIN_KEY");
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
    props.setProperty("SHEET_ADMIN_KEY", key);
  }
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8)
    .map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, "0"); }).join("");
  const reg = rpc_("pn_sheet_register_key", { p_hash: hash });
  const check = rpc_("pn_sheet_set_role", { p_key: key, p_user: "00000000-0000-0000-0000-000000000000", p_role: "" });
  Logger.log("Регистрация ключа: " + JSON.stringify(reg.body) + " (true — новый, false — уже был)");
  Logger.log("Проверка ключа: " + JSON.stringify(check.body) + " (no_user — ключ принят, bad_key — НЕ принят)");

  const book = SpreadsheetApp.getActiveSpreadsheet();
  const exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === "onSheetEdit"; });
  if (!exists) ScriptApp.newTrigger("onSheetEdit").forSpreadsheet(book).onEdit().create();

  applyValidation_(sheetWithHeader_(USERS_SHEET, USERS_HEADER), USERS_SHEET);
  // Лист ролей: заполняем из базы
  fillRolesSheet_(key);

  applyValidation_(sheetWithHeader_(ORDERS_SHEET, ORDERS_HEADER), ORDERS_SHEET);
  Logger.log("Готово");
}

// ====================
// ОСНОВНАЯ ФУНКЦИЯ: заказы с сайта и события от Supabase
// ====================
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);

    // Проверка сертификата из Telegram-бота (без входа: отвечает только «есть / нет» и минимум данных)
    if (data.action === "serial_check") return handleSerialCheck_(data.serial);

    // Событие о клиенте или подписчике от Supabase
    if (data.event_id) return handleUserEvent_(data.event_id);

    const user = verifiedUser_(data.access_token);
    if (!user) return reply_({ status: "error", code: "auth" });
    if (!rateOk_(user.id)) return reply_({ status: "error", code: "rate" });

    const items = Array.isArray(data.items) ? data.items.slice(0, 50) : [];
    if (!items.length) return reply_({ status: "error", code: "items" });

    // Заказ создаёт база: проверяет вход и доступ к товарам, считает цены и скидку
    const r = rpc_("pn_create_order", { p: {
      items: items.map(function (i) {
        return { id: clean_(i.id, 40), quantity: Number(i.quantity) || 1, color: clean_(i.color, 40), name: clean_(i.name, 80) };
      }),
      address: clean_(data.address, 200),
      comment: clean_(data.comment, 480),
      telegram: clean_(data.telegram, 31),
      lang: clean_(data.lang, 2),
      use_points: String(Math.max(0, Math.floor(Number(data.use_points) || 0)))
    } }, data.access_token);
    if (r.code !== 200) {
      const msg = String((r.body && r.body.message) || "");
      const code = /rate_limited/.test(msg) ? "rate"
        : /auth_required|phone_not_confirmed/.test(msg) ? "auth"
        : /name_required/.test(msg) ? "name"
        : /item_unavailable|items_invalid/.test(msg) ? "items" : "server";
      return reply_({ status: "error", code: code });
    }
    const ord = r.body;
    const spent = Number(ord.points_spent) || 0;
    const summary = (ord.lines || []).map(function (l) {
      return clean_(l.name, 80) + (l.color ? " (" + clean_(l.color, 40) + ")" : "") + " ×" + l.quantity + " = " +
        money_(l.line_total);
    }).join("; ");
    const order = {
      id: ord.id,
      date: Utilities.formatDate(new Date(), "Asia/Tashkent", "dd.MM.yyyy HH:mm"),
      name: clean_(ord.name, 40),
      phone: ord.phone,
      address: clean_(data.address, 200) || "Не указан",
      comment: clean_(data.comment, 400) || "Нет",
      total: money_(ord.total) + (spent ? " (списано баллов: " + spent + ", цена без баллов " + money_(ord.subtotal) + ")" : ""),
      summary: summary
    };

    // Сохраняем в Google Sheets
    const sheet = sheetWithHeader_(ORDERS_SHEET, ORDERS_HEADER);
    sheet.appendRow([
      order.date,
      cell_(order.name),
      cell_(order.phone),
      cell_(order.address),
      cell_(order.comment),
      order.total,
      cell_(order.summary),
      "Новый",
      order.id,
      ""
    ]);
    // Связь: ссылки на все чаты покупателя в Telegram
    const tgi = telegramInfo_(accountsOf_(ord), ord.telegram);
    const orderRow = sheet.createTextFinder(String(order.id)).matchEntireCell(true).findAll()
      .filter(function (c) { return c.getColumn() === ORDERS_HEADER.indexOf("ID") + 1; }).pop();
    if (orderRow) setLinks_(sheet.getRange(orderRow.getRow(), ORDERS_HEADER.indexOf("Связь") + 1), tgi.links);

    // Связь с покупателем в сообщении: все чаты Telegram (главное) и Instagram
    const contact = tgi.links.map(function (l) {
      return '<a href="' + html_(l.url) + '">✉️ ' + (/^https:/.test(l.url) ? "@" + html_(l.text.slice(5)) : "Написать (" + html_(l.text) + ")") + "</a>";
    });
    const typed = clean_(ord.telegram || "", 40);
    if (typed && !/^@[A-Za-z0-9_]{3,32}$/.test(typed)) contact.push("Указано в заказе: " + html_(typed));
    if (ord.instagram && /^@[A-Za-z0-9._]{1,30}$/.test(ord.instagram)) {
      contact.push('<a href="https://instagram.com/' + html_(String(ord.instagram).slice(1)) + '">📷 Instagram ' + html_(ord.instagram) + "</a>");
    }
    const contactText = contact.length ? contact.join("\n") : "—";

    // Сообщение в Telegram: аккуратная карточка заказа
    const lines = ord.lines || [];
    const pieces = lines.reduce(function (n, l) { return n + (Number(l.quantity) || 0); }, 0);
    const itemText_ = function (l, i) {
      const unit = Number(l.unit != null ? l.unit : l.price) || 0;
      return (i + 1) + ". <b>" + html_(clean_(l.name, 80)) + "</b>" + (l.color ? " — " + html_(clean_(l.color, 40)) : "") +
        "\n      " + l.quantity + " × " + money_(unit) + " = <b>" + money_(l.line_total) + "</b>";
    };
    const pct = Number(ord.points_pct) || 0;
    const earn = Math.round((Number(ord.total) || 0) * pct / 100);
    const tier = clean_(ord.tier || "", 40).toUpperCase();
    const langCode = clean_(data.lang || "", 2).toUpperCase();
    const comment = clean_(data.comment, 400);

    const head = [
      "🛍 <b>НОВЫЙ ЗАКАЗ №" + order.id + "</b>",
      "<i>Pelta Nera · " + order.date + "</i>",
      "━━━━━━━━━━━━━━━━━━",
      "",
      "👤 <b>КЛИЕНТ</b>",
      html_(order.name),
      "📞 " + html_(order.phone) + "  ✅ номер подтверждён",
      tier ? "⭐ Уровень: " + html_(tier) + (pct ? " · баллы " + pct + "%" : "") : null,
      langCode ? "🌐 Язык сайта: " + html_(langCode) : null,
      "",
      "💬 <b>СВЯЗЬ</b>",
      contactText,
      "",
      "📍 <b>АДРЕС ДОСТАВКИ</b>",
      html_(order.address),
      "",
      "📝 <b>КОММЕНТАРИЙ</b>",
      comment ? "<blockquote>" + html_(comment) + "</blockquote>" : "Нет",
      "",
      "🛒 <b>ТОВАРЫ</b> · " + pieces + " шт."
    ].filter(function (x) { return x !== null; });
    const pay = [
      "",
      "💰 <b>ОПЛАТА</b>",
      "Сумма товаров: " + money_(ord.subtotal != null ? ord.subtotal : ord.total),
      spent ? "Списано баллами: −" + money_(spent) : null,
      "<b>К оплате: " + money_(ord.total) + "</b>",
      earn > 0 ? "🎁 После выполнения начислится " + earn.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " баллов (" + pct + "%)" : null,
      "",
      "━━━━━━━━━━━━━━━━━━",
      "🔔 <i>Статус меняйте в таблице (колонка «Статус»): «Выполнен» засчитывает покупку и начисляет баллы, «Отменён» возвращает списанные баллы</i>"
    ].filter(function (x) { return x !== null; });

    // Лимит Telegram — 4096 символов: если товаров очень много, остальные — в таблице
    let shown = lines.map(itemText_);
    const build = function (list, rest) {
      return head.concat(list, rest ? ["…и ещё " + rest + " поз. — см. таблицу"] : [], pay).join("\n");
    };
    let message = build(shown, 0);
    let cut = 0;
    while (message.length > 4000 && shown.length > 1) {
      shown = shown.slice(0, -1);
      cut++;
      message = build(shown, cut);
    }

    const response = UrlFetchApp.fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
      {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({ chat_id: CHAT_ID, text: message, parse_mode: "HTML" }),
        muteHttpExceptions: true
      }
    );
    const result = JSON.parse(response.getContentText());
    if (!result.ok) Logger.log("Telegram API error: " + result.description);

    return reply_({ status: "ok", id: order.id, total: ord.total, points_spent: spent });
  } catch (err) {
    Logger.log("Ошибка: " + err.toString());
    return reply_({ status: "error", code: "server" });
  }
}

// ====================
// SERIAL ID — лист «Serial ID»
// ====================
/**
 * Серийный номер изделия Pelta Nera. В ячейку G2 листа «Serial ID»: =PN_SERIAL(A2:F; Q4:R15; O5:P15)
 * Колонки: A — id, B — дата продажи, C — сезон (можно не заполнять), D — изделие, E — имя владельца,
 * F — Option: Present (подарок) → флаг p, Special (особый, есть правки) → флаг s, оба → ps (сначала p).
 *   Флаги маленькими буквами, чтобы не сливались с согласными владельца (pSRD… — а не PSRD…).
 * Q4:R15 — буквы месяцев, O5:P15 — номера годов (если справочник на листе переедет — поправьте диапазоны в формуле).
 * Порядок частей F E B C D A, без разделителей:
 *   флаги (p, s, ps или ничего) + владелец (только согласные, не больше 3) + день (2 цифры) + буква месяца + номер года
 *   + сезон (1 зима янв–фев, 2 весна, 3 лето, 4 осень, 5 зима декабрь) + изделие (только согласные) + id.
 *   + контрольный знак (1 символ, HMAC с секретом PN_SERIAL_KEY из Script Properties — подделать или
 *   угадать номер нельзя, опечатка видна сразу).
 *   Пример: Sardor, 26.11.2026, сезон 4, Denime, id 1, Present → pSRD26n14DNM1Z
 * @customfunction
 */
function PN_SERIAL(rows, months, years) {
  if (!Array.isArray(rows)) rows = [[rows]];
  var tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  var monthLetter = (months || []).map(function (r) { return String(r[r.length - 1] || '').trim(); });
  var yearNo = {};
  (years || []).forEach(function (r) { if (r[0]) yearNo[String(r[0]).trim()] = String(r[1]).trim(); });
  return rows.map(function (r) {
    var id = r[0], date = r[1], season = r[2], product = String(r[3] || '').trim(), owner = String(r[4] || '').trim();
    var note = String(r[5] || '').toLowerCase();
    // Флаги в самом начале: сначала p (подарок), потом s (особый)
    var flags = (/present|podarok|подарок|sovg|gift/.test(note) ? 'p' : '') + (/special|спец|особ|maxsus|правк/.test(note) ? 's' : '');
    if (!product || !owner || !(date instanceof Date)) return [''];
    var m = Number(Utilities.formatDate(date, tz, 'M'));
    var y = Utilities.formatDate(date, tz, 'yyyy');
    var s = Number(season) || (m <= 2 ? 1 : m <= 5 ? 2 : m <= 8 ? 3 : m <= 11 ? 4 : 5);
    var datePart = Utilities.formatDate(date, tz, 'dd') + (monthLetter[m - 1] || '') + (yearNo[y] || String(Number(y) - 2025));
    var base = flags + pnConsonants_(owner).slice(0, 3) + datePart + s + pnConsonants_(product) + String(id === '' ? '' : id);
    return [base + pnCheckChar_(base)];
  });
}

// Только согласные латиницей, заглавными (Sardor → SRDR, Denimé → DNM, Азиз → ZZ)
function pnConsonants_(s) {
  return pnLatin_(s).replace(/[^A-Z]/g, '').replace(/[AEIOU]/g, '');
}

// Латиница заглавными: снимает ударения (é → E), переводит кириллицу (рус./узб.) в латиницу
function pnLatin_(s) {
  var map = { 'А':'A','Б':'B','В':'V','Г':'G','Ғ':'G','Д':'D','Е':'E','Ё':'YO','Ж':'J','З':'Z','И':'I','Й':'Y','К':'K','Қ':'Q',
    'Л':'L','М':'M','Н':'N','О':'O','П':'P','Р':'R','С':'S','Т':'T','У':'U','Ў':'O','Ф':'F','Х':'X','Ҳ':'H','Ц':'TS','Ч':'CH',
    'Ш':'SH','Щ':'SH','Ъ':'','Ы':'I','Ь':'','Э':'E','Ю':'YU','Я':'YA' };
  return String(s).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[Ѐ-ӿ]/g, function (c) { return map[c] !== undefined ? map[c] : ''; });
}

// Секрет для контрольного знака. Создаётся один раз и хранится только в Script Properties.
// Если его сменить — все выданные номера перестанут проходить проверку.
function pnSerialKey_() {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('PN_SERIAL_KEY');
  if (k) return k;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    k = props.getProperty('PN_SERIAL_KEY');
    if (!k) {
      k = Utilities.getUuid() + Utilities.getUuid();
      props.setProperty('PN_SERIAL_KEY', k);
    }
    return k;
  } finally { lock.releaseLock(); }
}

// Контрольный знак: HMAC-SHA256(номер) → 1 символ из алфавита без похожих знаков (нет 0/O, 1/I)
function pnCheckChar_(base) {
  var abc = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  var sig = Utilities.computeHmacSha256Signature(String(base), pnSerialKey_());
  return abc.charAt(sig[0] & 31);
}

// Официальные названия моделей по согласным (как в номере)
var PN_MODELS = {
  DNM: 'Denimé', VNTG: 'Venitagé', PNTR: 'Pinturá', CCNT: 'Accentó',
  TFFN: 'Tiffaniá', PRNCP: 'Principá', TRVD: 'Atrevidó', NDG: 'Indigó'
};

/**
 * Проверка сертификата (запрос от функции send-sms-telegram).
 * Ответ: found (модель, месяц и год покупки, согласные имени владельца, флаги) | not_found | typo | invalid | rate.
 * Имя владельца целиком, id заказа и телефон не отдаются.
 */
function handleSerialCheck_(serial) {
  serial = String(serial || '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9]{6,32}$/.test(serial)) return reply_({ status: 'invalid' });

  // Общий лимит на все проверки: 300 в час
  var cache = CacheService.getScriptCache();
  var hourKey = 'serial_checks_' + Math.floor(Date.now() / 3600000);
  var n = Number(cache.get(hourKey) || 0) + 1;
  cache.put(hourKey, String(n), 3700);
  if (n > 300) return reply_({ status: 'rate' });

  // Контрольный знак: регистр флагов p/s важен, остальное — заглавными
  var m = serial.match(/^([pPsS]{0,2})(.+)(.)$/);
  var flags = m[1].toLowerCase(), body = m[2].toUpperCase(), check = m[3].toUpperCase();
  if (pnCheckChar_(flags + body) !== check) return reply_({ status: 'typo' });
  var wanted = flags + body + check;

  var sh = SpreadsheetApp.getActive().getSheetByName('Serial ID');
  if (!sh) return reply_({ status: 'error' });
  var values = sh.getDataRange().getValues();
  var head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var col = function (name) { return head.indexOf(name); };
  var cSerial = col('serial id'), cDate = col('date sold'), cProduct = col('product name'),
      cOwner = col('owners name'), cOption = col('option');
  if (cSerial < 0) return reply_({ status: 'error' });

  for (var i = 1; i < values.length; i++) {
    if (String(values[i][cSerial]).trim() !== wanted) continue;
    var r = values[i], date = r[cDate], product = String(r[cProduct] || '');
    var tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
    var note = String(cOption >= 0 ? r[cOption] : '').toLowerCase();
    return reply_({
      status: 'found',
      model: PN_MODELS[pnConsonants_(product)] || product,
      month: date instanceof Date ? Number(Utilities.formatDate(date, tz, 'M')) : null,
      year: date instanceof Date ? Number(Utilities.formatDate(date, tz, 'yyyy')) : null,
      owner: pnConsonants_(String(r[cOwner] || '')).slice(0, 3),
      present: /present|podarok|подарок|sovg|gift/.test(note),
      special: /special|спец|особ|maxsus|правк/.test(note)
    });
  }
  return reply_({ status: 'not_found' });
}

// ====================
// РЕЗЕРВНАЯ КОПИЯ — раз в день PDF всей таблицы в Telegram.
// Файл нигде не сохраняется: он собирается в памяти и сразу уходит в чат CHAT_ID
// (другой чат — Script Properties → BACKUP_CHAT_ID). Токен бота в лог не пишется.
// Включить: один раз запустить pnBackupInstall в редакторе (каждый день в 23:00 по Ташкенту).
// Отчёт: обложка с оглавлением, каждый лист с новой страницы, только колонки с заголовками
// (справочники сбоку листа не попадают). Если отчёт не собрался — уходит обычная выгрузка таблицы.
// ====================
function pnBackupInstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'pnDailyBackup') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('pnDailyBackup').timeBased().everyDays(1).atHour(23).inTimezone('Asia/Tashkent').create();
  pnDailyBackup();
}

function pnDailyBackup() {
  var now = new Date();
  var day = Utilities.formatDate(now, 'Asia/Tashkent', 'yyyy-MM-dd');
  var stamp = Utilities.formatDate(now, 'Asia/Tashkent', 'dd.MM.yyyy HH:mm');
  var chat = PropertiesService.getScriptProperties().getProperty('BACKUP_CHAT_ID') || CHAT_ID;
  var pdf, summary = '';
  try {
    var rep = pnBackupReport_(stamp);
    pdf = rep.pdf;
    summary = rep.summary;
  } catch (err) {
    console.warn('Отчёт не собрался, отправляю обычную выгрузку: ' + err.message);
    pdf = pnBackupExport_();
  }
  pdf.setName('PeltaNera ' + day + '.pdf');
  var caption = 'Pelta Nera · резервная копия · ' + stamp + (summary ? '\n' + summary : '');
  var tg = UrlFetchApp.fetch('https://api.telegram.org/bot' + BOT_TOKEN + '/sendDocument', {
    method: 'post',
    payload: { chat_id: String(chat), caption: caption, document: pdf },
    muteHttpExceptions: true
  });
  if (tg.getResponseCode() !== 200) throw new Error('Telegram не принял файл: ' + tg.getResponseCode());
}

// Красивый отчёт: HTML → PDF в памяти
function pnBackupReport_(stamp) {
  var ss = SpreadsheetApp.getActive();
  var esc = function (s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  var sections = [], toc = [], counts = [];
  ss.getSheets().forEach(function (sh) {
    if (sh.isSheetHidden()) return;
    var vals = sh.getDataRange().getDisplayValues();
    if (!vals.length) return;
    // Колонки — только подряд идущие заголовки первой строки (справочники справа не берём)
    var head = vals[0], n = 0;
    while (n < head.length && String(head[n]).trim() !== '') n++;
    if (!n) return;
    var rows = vals.slice(1).map(function (r) { return r.slice(0, n); })
      .filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
    var raw = sh.getName().replace(/\s*PeltaNera\s*$/i, '').trim() || sh.getName();
    var title = PN_BACKUP_TITLES[raw.toLowerCase()] || raw;
    var id = 's' + sections.length;
    toc.push('<tr><td class="toc-name">' + esc(title) + '</td><td class="toc-n">' + rows.length + '</td></tr>');
    counts.push(title + ' ' + rows.length);

    // Ширина колонок — по длине содержимого (с ограничением), чтобы длинный текст не сжимал остальное
    var w = head.slice(0, n).map(function (h, c) {
      var m = String(h).trim().length + 3;
      rows.forEach(function (r) { m = Math.max(m, Math.min(String(r[c]).length + 1, 34)); });
      if (String(h).trim().toLowerCase() === 'статус') m += 4;
      return Math.max(m, 8);
    });
    var sum = w.reduce(function (a, b) { return a + b; }, 0);
    var cols = w.map(function (x) { return '<col style="width:' + (100 * x / sum).toFixed(1) + '%">'; }).join('');
    var statusCol = head.slice(0, n).map(function (h) { return String(h).trim().toLowerCase(); }).indexOf('статус');

    var body = rows.length ? rows.map(function (r, i) {
      return '<tr' + (i % 2 ? ' class="alt"' : '') + '>' + r.map(function (c, j) {
        var v = String(c).trim();
        var num = /^-?\d[\d\s\u00a0]*([.,]\d+)?%?$/.test(v) && v.length < 14;
        var cell = esc(v);
        if (j === statusCol && v) cell = '<span class="tag tag-' + pnBackupTag_(v) + '">' + cell + '</span>';
        return '<td' + (num ? ' class="num"' : '') + '>' + cell + '</td>';
      }).join('') + '</tr>';
    }).join('') : '<tr><td class="empty" colspan="' + n + '">Пока пусто</td></tr>';

    sections.push(
      '<section id="' + id + '">' +
        '<div class="sec-head"><span class="sec-title">' + esc(title) + '</span>' +
        '<span class="sec-meta">' + rows.length + ' ' + pnBackupWord_(rows.length) + ' · ' + esc(stamp) + '</span></div>' +
        '<table><colgroup>' + cols + '</colgroup><thead><tr>' +
          head.slice(0, n).map(function (h) { return '<th>' + esc(String(h).trim()) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + body + '</tbody></table>' +
      '</section>'
    );
  });

  var css =
    '@page{size:A4 landscape;margin:12mm 10mm}' +
    'body{font-family:Arial,Helvetica,sans-serif;color:#1A2540;font-size:8pt;margin:0}' +
    '.cover{padding:16mm 14mm 0}' +
    '.brand{font-size:30pt;letter-spacing:6pt;font-weight:bold;margin:0}' +
    '.sub{font-size:11pt;letter-spacing:2pt;text-transform:uppercase;color:#6B7390;margin:6pt 0 0}' +
    '.line{border-top:1.5pt solid #1A2540;width:60mm;margin:14pt 0 16pt}' +
    '.date{font-size:12pt;margin:0 0 18pt}' +
    '.toc{border-collapse:collapse;width:110mm}' +
    '.toc td{padding:5pt 0;border-bottom:0.5pt solid #D5D9E3;font-size:10.5pt}' +
    '.toc-n{text-align:right;color:#6B7390}' +
    '.note{margin-top:22pt;font-size:8pt;color:#8A90A6;max-width:150mm;line-height:1.5}' +
    'section{page-break-before:always}' +
    '.sec-head{border-bottom:1.5pt solid #1A2540;padding-bottom:4pt;margin-bottom:6pt}' +
    '.sec-title{font-size:15pt;font-weight:bold;letter-spacing:1pt}' +
    '.sec-meta{float:right;font-size:8.5pt;color:#6B7390;padding-top:6pt}' +
    'table{border-collapse:collapse;width:100%;table-layout:fixed}' +
    'thead{display:table-header-group}' +
    'th{background:#1A2540;color:#fff;font-weight:bold;text-align:left;padding:4pt 4pt;font-size:7.5pt;' +
      'border-right:0.5pt solid #34405E;word-wrap:break-word}' +
    'td{padding:3.5pt 4pt;border-bottom:0.5pt solid #E1E4EC;vertical-align:top;word-wrap:break-word;line-height:1.35}' +
    'tr{page-break-inside:avoid}' +
    'tr.alt td{background:#F5F6F9}' +
    'td.num{text-align:right;white-space:nowrap}' +
    'td.empty{color:#8A90A6;text-align:center;padding:12pt}' +
    '.tag{padding:1pt 4pt;border-radius:3pt;font-size:7pt;white-space:nowrap}' +
    '.tag-new{background:#E4E9F7;color:#1A2540}.tag-ok{background:#E2F2E7;color:#1E5C34}' +
    '.tag-go{background:#FFF1D6;color:#7A4B00}.tag-done{background:#1A2540;color:#fff}' +
    '.tag-no{background:#F8E1E1;color:#8A1F1F}.tag-x{background:#EEE;color:#444}';

  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body>' +
    '<div class="cover"><p class="brand">PELTA NERA</p><p class="sub">Резервная копия данных</p>' +
    '<div class="line"></div><p class="date">' + esc(stamp) + ' · Ташкент</p>' +
    '<table class="toc">' + toc.join('') + '</table>' +
    '<p class="note">Конфиденциально: в файле телефоны и данные клиентов. Не пересылайте его. ' +
    'Копия собрана автоматически из таблицы «' + esc(ss.getName()) + '» и нигде не хранится.</p></div>' +
    sections.join('') + '</body></html>';

  var pdf = Utilities.newBlob(html, MimeType.HTML, 'backup.html').getAs(MimeType.PDF);
  return { pdf: pdf, summary: counts.join(' · ') };
}

var PN_BACKUP_TITLES = { orders: 'Заказы', messages: 'Сообщения', roles: 'Роли', users: 'Клиенты',
  newsletter: 'Рассылка', 'serial id': 'Сертификаты (Serial ID)' };

function pnBackupTag_(v) {
  v = v.toLowerCase();
  if (/нов/.test(v)) return 'new';
  if (/подтв/.test(v)) return 'ok';
  if (/отправ/.test(v)) return 'go';
  if (/выполн/.test(v)) return 'done';
  if (/отмен/.test(v)) return 'no';
  return 'x';
}

function pnBackupWord_(n) {
  var a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return 'запись';
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'записи';
  return 'записей';
}

// Запасной вариант: обычная выгрузка таблицы в PDF
function pnBackupExport_() {
  var ss = SpreadsheetApp.getActive();
  var url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=pdf'
    + '&size=A4&portrait=false&fitw=true&gridlines=true&sheetnames=true&printtitle=true&pagenum=CENTER&fzr=true'
    + '&top_margin=0.4&bottom_margin=0.4&left_margin=0.3&right_margin=0.3';
  var res;
  for (var i = 0; i < 3; i++) {
    res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (res.getResponseCode() === 200) break;
    Utilities.sleep(5000 * (i + 1));
  }
  if (res.getResponseCode() !== 200) throw new Error('Не удалось сделать PDF: ' + res.getResponseCode());
  return res.getBlob();
}
// DriveApp.getFileById — упоминание нужно, чтобы скрипт получил доступ на выгрузку PDF

// ====================
// ОФОРМЛЕНИЕ листа «Serial ID» — только вид: значения, заголовки и формулы не меняются.
// Можно запускать повторно (pnStyleSerialSheet в редакторе).
// ====================
function pnStyleSerialSheet() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Serial ID');
  if (!sh) throw new Error('Нет листа Serial ID');
  var NAVY = '#1A2540', GREY = '#6B7390', LINE = '#E1E4EC', SOFT = '#F5F6F9', PRIVATE = '#3A4560';
  var rows = Math.max(sh.getMaxRows(), 300);
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());

  sh.setHiddenGridlines(true);
  sh.getRange(1, 1, rows, 18).setBorder(false, false, false, false, false, false); // старые рамки
  sh.setFrozenRows(1);
  sh.getRange(1, 1, rows, 18).setFontFamily('Arial').setFontSize(10).setFontColor(NAVY).setVerticalAlignment('middle');

  // --- Таблица A:J ---
  sh.getBandings().forEach(function (b) { b.remove(); });
  var data = sh.getRange(1, 1, rows, 10);
  var band = data.applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false);
  band.setHeaderRowColor(NAVY).setFirstRowColor('#FFFFFF').setSecondRowColor(SOFT);

  var head = sh.getRange(1, 1, 1, 10);
  head.setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(10).setHorizontalAlignment('left').setWrap(false);
  sh.getRange(1, 9, 1, 2).setBackground(PRIVATE);           // Phone, User — внутренние
  sh.getRange('I1').setNote('Только для своих: телефон и пользователь нигде не показываются — ни в Serial ID, ни в боте.');
  sh.getRange('G1').setNote('Считается формулой PN_SERIAL. Не вписывайте вручную.');
  sh.setRowHeight(1, 34);
  sh.setRowHeights(2, rows - 1, 26);

  sh.getRange(2, 1, rows - 1, 10)
    .setBorder(null, null, null, null, null, true, LINE, SpreadsheetApp.BorderStyle.SOLID);

  var widths = { 1: 44, 2: 96, 3: 62, 4: 120, 5: 120, 6: 128, 7: 190, 8: 190, 9: 140, 10: 130 };
  Object.keys(widths).forEach(function (c) { sh.setColumnWidth(Number(c), widths[c]); });

  sh.getRange(2, 1, rows - 1, 1).setHorizontalAlignment('center').setFontColor(GREY);   // id
  sh.getRange(2, 2, rows - 1, 1).setNumberFormat('dd.mm.yyyy').setHorizontalAlignment('left');
  sh.getRange(2, 3, rows - 1, 1).setHorizontalAlignment('center');                       // сезон
  sh.getRange(2, 7, rows - 1, 1).setFontFamily('Roboto Mono').setFontWeight('bold').setFontSize(10.5);
  sh.getRange(2, 8, rows - 1, 1).setWrap(true).setFontColor(GREY);                       // comments
  sh.getRange(2, 9, rows - 1, 2).setFontColor(PRIVATE);

  // Без выпадающих списков: стрелки на пустых строках мешают читать
  sh.getRange(2, 1, rows - 1, 10).clearDataValidations();

  // --- Справочник справа (K:R) — карточкой, ячейки не двигаются ---
  sh.setColumnWidth(11, 110); sh.setColumnWidth(12, 190); sh.setColumnWidth(13, 28);
  sh.setColumnWidth(14, 230); sh.setColumnWidth(15, 56); sh.setColumnWidth(16, 30);
  sh.setColumnWidth(17, 96); sh.setColumnWidth(18, 34);
  sh.getRange('K2:R15').setBackground(SOFT).setFontSize(9.5)
    .setBorder(true, true, true, true, null, null, LINE, SpreadsheetApp.BorderStyle.SOLID);
  sh.getRange('K2:K15').setFontWeight('bold');
  sh.getRange('L2:L15').setFontColor(GREY);
  sh.getRange('M2:M15').setHorizontalAlignment('center').setFontWeight('bold');
  sh.getRange('N2:N15').setFontColor(GREY).setFontStyle('italic');
  sh.getRange('O5:O15').setHorizontalAlignment('right').setFontColor(GREY);
  sh.getRange('P5:P15').setHorizontalAlignment('center').setFontWeight('bold');
  sh.getRange('Q4:Q15').setFontColor(GREY);
  sh.getRange('R4:R15').setHorizontalAlignment('center').setFontWeight('bold').setFontFamily('Roboto Mono');
  sh.getRange('K17:R19').setFontSize(9).setFontColor(GREY);
  sh.getRange('K17').setFontWeight('bold').setFontColor(NAVY);
}
