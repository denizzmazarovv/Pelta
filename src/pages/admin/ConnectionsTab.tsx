import { useState } from 'react';
import { call, type Conn, type Status } from './api';
import { GA4_PROPERTY_ID } from '../../lib/analytics';
import { METRIKA_ID } from '../../lib/metrika';
import { Loading, Notice, Section, SourceTag, fmtDateTime } from './ui';

/** Переход на вход Google/Яндекса: только на их адреса (защита от подмены ссылки в ответе) */
function goOAuth(url: string) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !['accounts.google.com', 'oauth.yandex.uz', 'oauth.yandex.ru', 'oauth.yandex.com'].includes(u.hostname)) {
    throw new Error('Неожиданный адрес входа');
  }
  window.location.href = u.href;
}

/** Подключение Google Analytics 4 и Яндекс Метрики через OAuth 2.0 (токены хранятся только на сервере) */

const INFO: Record<'google' | 'yandex', { title: string; idLabel: string; idHint: string; idRe: RegExp }> = {
  google: {
    title: 'Google Analytics 4',
    idLabel: 'GA4 Property ID',
    idHint: 'Только цифры: Администратор → Параметры ресурса → «Идентификатор ресурса»',
    idRe: /^\d{5,15}$/,
  },
  yandex: {
    title: 'Яндекс Метрика',
    idLabel: 'Номер счётчика',
    idHint: 'Только цифры: виден в списке счётчиков Метрики',
    idRe: /^\d{4,12}$/,
  },
};

export function ConnectionsTab({ status, error, reload }: { status: Status | null; error: string; reload: () => void }) {
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!status) return <Loading />;
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card provider="google" conn={status.google} configured={status.configured.google} redirect={status.redirect.google} reload={reload} />
      <Card provider="yandex" conn={status.yandex} configured={status.configured.yandex} redirect={status.redirect.yandex} reload={reload} />
      <TelegramCard status={status} reload={reload} />
      <Section title="Google Таблицы" source="OAuth 2.0 · drive.file">
        <p className="font-mono text-[12px]">
          Статус: <b>{status.sheets.connected ? `подключено (${status.sheets.account ?? 'аккаунт Google'})` : 'не подключено'}</b>
          {status.settings?.sheet_url ? (
            <>
              {' · '}
              <a href={status.settings.sheet_url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                открыть таблицу ↗
              </a>
            </>
          ) : null}
        </p>
        <p className="font-mono text-[11px] text-mute mt-2">Подключение, создание таблицы и расписание — на вкладке «Google Sheets».</p>
      </Section>
    </div>
  );
}

function Card({ provider, conn, configured, redirect, reload }: { provider: 'google' | 'yandex'; conn: Conn; configured: boolean; redirect: string; reload: () => void }) {
  const info = INFO[provider];
  // Номера, заданные в коде сайта, подставляются, пока в подключении ничего не сохранено
  const [id, setId] = useState(conn.resource_id ?? (provider === 'google' ? GA4_PROPERTY_ID : METRIKA_ID));
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    setMsg(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy('');
    }
  };

  const connect = () =>
    run('connect', async () => {
      const { url } = await call<{ url: string }>('oauth_start', { provider, return_to: window.location.pathname });
      goOAuth(url);
    });

  const state = !conn.connected ? 'Не подключено' : conn.check_ok === false ? 'Подключено, но проверка не прошла' : 'Подключено';

  return (
    <Section title={info.title} source="OAuth 2.0">
      <div className="font-mono text-[12px] space-y-3">
        <p>
          Статус: <b className={conn.connected && conn.check_ok !== false ? 'text-[#2f8f4e]' : 'text-burgundy'}>{state}</b>
        </p>
        {conn.connected && (
          <div className="text-ink/80 space-y-0.5">
            <p>Аккаунт: {conn.account || '—'}</p>
            <p>Подключено: {fmtDateTime(conn.connected_at)}</p>
            <p>
              Последняя проверка API: {fmtDateTime(conn.checked_at)}
              {conn.check_message ? ` — ${conn.check_message}` : ''}
            </p>
          </div>
        )}

        {!configured && (
          <Notice tone="warn">
            На сервере не заданы ключи OAuth-приложения ({provider === 'google' ? 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET' : 'YANDEX_CLIENT_ID / YANDEX_CLIENT_SECRET'}).
            Адрес возврата для настроек приложения: <span className="break-all">{redirect}</span>
          </Notice>
        )}

        <div className="flex flex-wrap gap-2">
          <button onClick={connect} disabled={!configured || !!busy} className="btn-ink !h-9 !text-[12px] !w-auto px-4 disabled:opacity-40">
            {busy === 'connect' ? 'Переход…' : conn.connected ? 'Переподключить' : 'Подключить'}
          </button>
          {conn.connected && (
            <>
              <button
                onClick={() => run('check', () => call('check', { provider }))}
                disabled={!!busy}
                className="btn-line !h-9 !text-[12px] !w-auto px-4"
              >
                {busy === 'check' ? 'Проверка…' : 'Проверить API'}
              </button>
              <button
                onClick={() => confirm(`Отключить ${info.title}? Токены будут удалены с сервера.`) && run('off', () => call('disconnect', { provider }))}
                disabled={!!busy}
                className="btn-line !h-9 !text-[12px] !w-auto px-4"
              >
                Отключить
              </button>
            </>
          )}
        </div>

        <div className="pt-2 border-t border-ink/10">
          <label className="block text-mute mb-1">{info.idLabel}</label>
          <div className="flex gap-2">
            <input
              value={id}
              onChange={(e) => setId(e.target.value.replace(/\D/g, ''))}
              inputMode="numeric"
              className="flex-1 border border-ink/20 bg-transparent px-2.5 py-1.5 outline-none focus:border-ink/60"
            />
            <button
              onClick={() => run('id', () => call('set_resource', { provider, id }))}
              disabled={!info.idRe.test(id) || !!busy || id === (conn.resource_id ?? '')}
              className="btn-line !h-9 !text-[12px] !w-auto px-4 disabled:opacity-40"
            >
              Сохранить
            </button>
          </div>
          <p className="text-mute text-[10px] mt-1">{info.idHint}</p>
        </div>

        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <SourceTag>Токены хранятся зашифрованными только на сервере</SourceTag>
      </div>
    </Section>
  );
}

/** Ежедневный отчёт в Telegram в 23:59 по Ташкенту (бот и группа — те же, что для уведомлений о клиентах) */
function TelegramCard({ status, reload }: { status: Status; reload: () => void }) {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const s = status.settings;
  const run = async (what: string, fn: () => Promise<unknown>, ok?: (r: unknown) => string) => {
    setBusy(what);
    setMsg(null);
    try {
      const r = await fn();
      if (ok) setMsg({ tone: 'info', text: ok(r) });
      reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy('');
    }
  };
  return (
    <Section title="Отчёт в Telegram" source="каждый день в 23:59">
      <div className="font-mono text-[12px] space-y-3">
        <p>
          Бот: <b className={status.telegram.configured ? 'text-[#1E7B45]' : 'text-burgundy'}>{status.telegram.configured ? 'настроен' : 'не настроен'}</b>
          <span className="text-mute"> (тот же бот и группа, что для уведомлений о новых клиентах)</span>
        </p>
        {!s ? (
          <Notice tone="error">Нет настроек — выполните миграцию 20261208090000_analytics_sheets.sql.</Notice>
        ) : (
          <>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={s.tg_daily}
                disabled={!!busy}
                onChange={(e) => run('save', () => call('sheets_settings', { tg_daily: e.target.checked }))}
              />
              Присылать итоги дня в 23:59 (Ташкент)
            </label>
            <p className="text-[11px] text-mute">
              В отчёте: посетители, визиты и просмотры за день со сравнением со вчера, страницы и источники (свой мониторинг — точно, без
              задержки), итоги GA4 и Метрики, если подключены (GA4 за сегодня ещё досчитывает данные), ссылка на Google Таблицу и PDF её
              Dashboard. Последний отчёт: {s.last_tg_date ?? '—'}.
            </p>
            <button
              onClick={() => run('test', () => call<{ message: string }>('tg_test'), (r) => `Отправлено: ${(r as { message: string }).message}`)}
              disabled={!status.telegram.configured || !!busy}
              className="btn-line !h-9 !text-[12px] !w-auto px-4 disabled:opacity-40"
            >
              {busy === 'test' ? 'Отправка…' : 'Отправить отчёт сейчас'}
            </button>
          </>
        )}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      </div>
    </Section>
  );
}
