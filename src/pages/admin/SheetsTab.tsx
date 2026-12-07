import { useCallback, useEffect, useState } from 'react';
import { call, type SheetSettings, type Status, type SyncLog } from './api';
import { Loading, Notice, Section, SourceTag, fmtDateTime } from './ui';

/** Переход на вход Google/Яндекса: только на их адреса (защита от подмены ссылки в ответе) */
function goOAuth(url: string) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !['accounts.google.com', 'oauth.yandex.uz', 'oauth.yandex.ru', 'oauth.yandex.com'].includes(u.hostname)) {
    throw new Error('Неожиданный адрес входа');
  }
  window.location.href = u.href;
}

/**
 * Google Таблица «Website Analytics Dashboard»: подключение Google-аккаунта (доступ только к файлам, созданным приложением),
 * создание таблицы, обновление вручную и по расписанию, журнал синхронизаций.
 */

const INTERVALS: { v: number; label: string }[] = [
  { v: 0, label: 'Выключено' },
  { v: 15, label: 'Каждые 15 минут' },
  { v: 30, label: 'Каждые 30 минут' },
  { v: 60, label: 'Каждый час' },
  { v: 180, label: 'Каждые 3 часа' },
  { v: 360, label: 'Каждые 6 часов' },
  { v: 1440, label: 'Раз в сутки' },
];
const DAYS = [7, 14, 28, 30, 90];
const KIND: Record<string, string> = { live: 'Онлайн', reports: 'Отчёты', full: 'Полная', create: 'Создание', telegram: 'Telegram' };

export function SheetsTab({ status, reload }: { status: Status | null; reload: () => void }) {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [log, setLog] = useState<SyncLog[] | null>(null);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [folderMode, setFolderMode] = useState<'root' | 'folder'>('folder');
  const [folder, setFolder] = useState('Pelta Nera — аналитика');

  const loadLog = useCallback(() => {
    call<{ log: SyncLog[] }>('sheets_log')
      .then((r) => setLog(r.log))
      .catch(() => setLog([]));
  }, []);
  useEffect(() => {
    loadLog();
    const t = setInterval(loadLog, 15_000);
    return () => clearInterval(t);
  }, [loadLog]);

  if (!status) return <Loading />;
  const conn = status.sheets;
  const s = status.settings;
  if (!s)
    return (
      <Notice tone="error">
        В базе нет настроек аналитики. Выполните в Supabase миграцию 20261208090000_analytics_sheets.sql (см. ANALYTICS.md).
      </Notice>
    );

  const run = async (what: string, fn: () => Promise<unknown>, ok?: (r: unknown) => string) => {
    setBusy(what);
    setMsg(null);
    try {
      const r = await fn();
      if (ok) setMsg({ tone: 'info', text: ok(r) });
      reload();
      loadLog();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy('');
    }
  };
  const save = (patch: Partial<SheetSettings>) => run('settings', () => call('sheets_settings', patch));
  const connect = () =>
    run('connect', async () => {
      if (!s.sheet_id) await call('sheets_settings', { folder_name: folderMode === 'folder' ? folder : '' });
      const { url } = await call<{ url: string }>('oauth_start', { provider: 'sheets', return_to: window.location.pathname });
      goOAuth(url);
    });
  const sync = (kind: 'live' | 'reports' | 'full') =>
    run(kind, () => call<{ ok: boolean; message: string; seconds: number }>('sheets_sync', { kind }), (r) => {
      const x = r as { ok: boolean; message: string; seconds: number };
      return `${x.ok ? 'Готово' : 'С ошибками'} за ${x.seconds.toFixed(1)} с: ${x.message}`;
    });

  const shown = (log ?? []).filter((l) => !onlyErrors || l.ok === false);
  const running = (log ?? []).some((l) => !l.finished_at && Date.now() - Date.parse(l.started_at) < 5 * 60_000);

  return (
    <div className="space-y-4">
      <Section title="Google аккаунт" source="OAuth 2.0 · drive.file">
        <div className="font-mono text-[12px] space-y-3">
          <p>
            Статус:{' '}
            <b className={conn.connected && conn.check_ok !== false ? 'text-[#1E7B45]' : 'text-burgundy'}>
              {!conn.connected ? 'Не подключено' : conn.check_ok === false ? 'Подключено, но проверка не прошла' : 'Подключено'}
            </b>
          </p>
          {conn.connected && (
            <div className="text-ink/80 space-y-0.5">
              <p>Аккаунт: {conn.account || '—'}</p>
              <p>Подключено: {fmtDateTime(conn.connected_at)}</p>
              {conn.check_message && (
                <p>
                  Проверка {fmtDateTime(conn.checked_at)}: {conn.check_message}
                </p>
              )}
            </div>
          )}
          {!status.configured.sheets && <Notice tone="warn">На сервере не заданы ключи Google OAuth (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).</Notice>}
          {!conn.connected && !s.sheet_id && (
            <div className="border border-ink/10 p-3 space-y-2">
              <p className="text-mute">Куда положить таблицу на Google Диске:</p>
              <label className="flex items-center gap-2">
                <input type="radio" checked={folderMode === 'folder'} onChange={() => setFolderMode('folder')} /> Новая папка:
                <input
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  disabled={folderMode !== 'folder'}
                  className="flex-1 border border-ink/20 bg-transparent px-2 py-1 disabled:opacity-40"
                  maxLength={100}
                />
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={folderMode === 'root'} onChange={() => setFolderMode('root')} /> Корень «Мой диск»
              </label>
              <p className="text-[10px] text-mute">
                Сайт получает доступ только к файлам, которые создаст сам (разрешение drive.file), — остальной Диск ему не виден. Поэтому
                папку он создаёт сам, а не выбирает из существующих; потом её можно перенести куда угодно.
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button onClick={connect} disabled={!status.configured.sheets || !!busy} className="btn-ink !h-9 !text-[12px] !w-auto px-4 disabled:opacity-40">
              {busy === 'connect' ? 'Переход…' : conn.connected ? 'Переподключить' : s.sheet_id ? 'Подключить' : 'Подключить и создать таблицу'}
            </button>
            {conn.connected && (
              <>
                <button onClick={() => run('check', () => call('check', { provider: 'sheets' }))} disabled={!!busy} className="btn-line !h-9 !text-[12px] !w-auto px-4">
                  {busy === 'check' ? 'Проверка…' : 'Проверить доступ'}
                </button>
                <button
                  onClick={() => confirm('Отключить Google Таблицы? Доступ будет отозван, токены удалены. Сама таблица останется на вашем Диске.') && run('off', () => call('disconnect', { provider: 'sheets' }))}
                  disabled={!!busy}
                  className="btn-line !h-9 !text-[12px] !w-auto px-4"
                >
                  Отключить
                </button>
              </>
            )}
          </div>
        </div>
      </Section>

      <Section title="Таблица" source="Google Sheets API v4" right={running ? <span className="font-mono text-[10px] text-burgundy animate-pulse">идёт обновление…</span> : undefined}>
        <div className="font-mono text-[12px] space-y-3">
          {s.sheet_id ? (
            <>
              <p>
                <b>{s.sheet_title || 'Website Analytics Dashboard'}</b>
                {s.folder_name ? <span className="text-mute"> · папка «{s.folder_name}»</span> : null}
              </p>
              <div className="flex flex-wrap gap-2">
                <a href={s.sheet_url ?? '#'} target="_blank" rel="noopener noreferrer" className="btn-ink !h-9 !text-[12px] !w-auto px-4">
                  Открыть Google Таблицу ↗
                </a>
                <button onClick={() => sync('reports')} disabled={!conn.connected || !!busy} className="btn-line !h-9 !text-[12px] !w-auto px-4 disabled:opacity-40">
                  {busy === 'reports' ? 'Обновление…' : 'Обновить сейчас'}
                </button>
                <button onClick={() => sync('full')} disabled={!conn.connected || !!busy} className="btn-line !h-9 !text-[12px] !w-auto px-4 disabled:opacity-40">
                  {busy === 'full' ? 'Синхронизация…' : 'Синхронизировать'}
                </button>
                <button onClick={() => sync('live')} disabled={!conn.connected || !!busy} className="btn-line !h-9 !text-[12px] !w-auto px-4 disabled:opacity-40">
                  {busy === 'live' ? '…' : 'Обновить онлайн'}
                </button>
              </div>
              <p className="text-[10px] text-mute">
                «Обновить сейчас» — листы за период и Dashboard. «Синхронизировать» — ещё и история по дням за 90 дней. «Обновить онлайн» —
                пользователи онлайн и реальное время GA4.
              </p>
            </>
          ) : (
            <>
              <p className="text-mute">Таблица ещё не создана. Она создаётся сама при первом подключении Google-аккаунта.</p>
              {conn.connected && (
                <button
                  onClick={() => run('create', () => call<{ url: string }>('sheets_create', { folder_name: folderMode === 'folder' ? folder : '' }), () => 'Таблица создана, данные загружаются (до минуты).')}
                  disabled={!!busy}
                  className="btn-ink !h-9 !text-[12px] !w-auto px-4"
                >
                  {busy === 'create' ? 'Создание…' : 'Создать таблицу'}
                </button>
              )}
            </>
          )}
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        </div>
      </Section>

      <Section title="Автообновление" source="pg_cron · каждые 5 минут проверка">
        <div className="font-mono text-[12px] grid sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="block text-mute mb-1">Отчёты и Dashboard</span>
            <select value={s.sync_minutes} onChange={(e) => save({ sync_minutes: Number(e.target.value) })} disabled={!!busy} className="w-full border border-ink/20 bg-transparent px-2 py-1.5">
              {INTERVALS.map((i) => (
                <option key={i.v} value={i.v}>
                  {i.label}
                </option>
              ))}
            </select>
            <span className="block text-[10px] text-mute mt-1">Плюс раз в сутки (после 01:00) — полная синхронизация с историей.</span>
          </label>
          <label className="block">
            <span className="block text-mute mb-1">Период отчёта</span>
            <select value={s.report_days} onChange={(e) => save({ report_days: Number(e.target.value) })} disabled={!!busy} className="w-full border border-ink/20 bg-transparent px-2 py-1.5">
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  Последние {d} дней (сравнение с предыдущими {d})
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" checked={s.live_to_sheet} onChange={(e) => save({ live_to_sheet: e.target.checked })} disabled={!!busy} />
            Онлайн-пользователи и реальное время GA4 в таблицу каждые 5 минут
          </label>
        </div>
        <div className="mt-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-2 font-mono text-[11px]">
          <Info label="Последнее успешное" value={fmtDateTime(s.last_ok_at)} />
          <Info label="Отчёты" value={fmtDateTime(s.last_reports_at)} />
          <Info label="Онлайн" value={fmtDateTime(s.last_live_at)} />
          <Info label="Полная синхронизация" value={fmtDateTime(s.last_full_at)} />
        </div>
        {s.last_error && (
          <div className="mt-3">
            <Notice tone="error">
              Последняя ошибка{s.fail_count > 1 ? ` (подряд: ${s.fail_count})` : ''}: {s.last_error}
              {s.fail_count >= 2 ? ' · уведомление отправлено в Telegram' : ''}
            </Notice>
          </div>
        )}
      </Section>

      <Section
        title="Журнал синхронизаций"
        source="90 дней"
        right={
          <label className="flex items-center gap-1.5 font-mono text-[11px]">
            <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} /> только ошибки
          </label>
        }
      >
        {!log ? (
          <Loading />
        ) : !shown.length ? (
          <p className="font-mono text-[12px] text-mute">{onlyErrors ? 'Ошибок нет.' : 'Записей пока нет.'}</p>
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="w-full font-mono text-[11px] min-w-[640px]">
              <thead>
                <tr className="text-left text-mute border-b border-ink/10">
                  <th className="font-normal px-4 py-1.5">Время</th>
                  <th className="font-normal px-2 py-1.5">Тип</th>
                  <th className="font-normal px-2 py-1.5">Запуск</th>
                  <th className="font-normal px-2 py-1.5">Результат</th>
                  <th className="font-normal px-4 py-1.5">Сообщение</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => (
                  <tr key={l.id} className="border-b border-ink/5 align-top">
                    <td className="px-4 py-1.5 whitespace-nowrap">{fmtDateTime(l.started_at)}</td>
                    <td className="px-2 py-1.5">{KIND[l.kind] ?? l.kind}</td>
                    <td className="px-2 py-1.5">{l.trigger === 'cron' ? 'авто' : 'вручную'}</td>
                    <td className={`px-2 py-1.5 ${l.ok === false ? 'text-burgundy' : l.ok ? 'text-[#1E7B45]' : 'text-mute'}`}>
                      {l.ok == null ? (l.finished_at ? '—' : 'идёт…') : l.ok ? 'успешно' : 'ошибка'}
                    </td>
                    <td className="px-4 py-1.5 break-words">{l.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3">
          <SourceTag>Индивидуальные данные посетителей в таблицу не выгружаются — только суммы</SourceTag>
        </div>
      </Section>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-ink/10 px-3 py-2">
      <p className="text-mute">{label}</p>
      <p className="text-ink mt-0.5">{value}</p>
    </div>
  );
}
