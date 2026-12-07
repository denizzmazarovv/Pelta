import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../../lib/supabase';
import { useProfile } from '../../context/ProfileContext';
import { call, presetPeriod, type Period, type Status } from './api';
import { Loading, Notice } from './ui';
import { LiveTab } from './LiveTab';
import { HeatmapTab } from './HeatmapTab';
import { GaTab } from './GaTab';
import { YmTab } from './YmTab';
import { OverviewTab } from './OverviewTab';
import { SheetsTab } from './SheetsTab';
import { ConnectionsTab } from './ConnectionsTab';

/**
 * /admin — панель владельца. Доступ: вход на сайте + номер в таблице pn_admins (проверяет база).
 * Страница не индексируется (noindex, robots.txt), в меню сайта ссылки на неё нет.
 */

type Tab = 'overview' | 'live' | 'heatmap' | 'ym' | 'ga' | 'sheets' | 'connections';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Обзор' },
  { id: 'live', label: 'Пользователи онлайн' },
  { id: 'heatmap', label: 'Тепловые карты' },
  { id: 'ym', label: 'Яндекс Метрика' },
  { id: 'ga', label: 'Google Analytics' },
  { id: 'sheets', label: 'Google Sheets' },
  { id: 'connections', label: 'Настройки интеграций' },
];
const CONNECTED: Record<string, string> = { google: 'Google Analytics 4', yandex: 'Яндекс Метрика', sheets: 'Google Таблицы' };
/** Текст ошибки из адреса показываем только как короткий простой текст (без ссылок и разметки) */
const safeText = (s: string | null) => (s ?? '').replace(/[<>"'`]/g, '').replace(/https?:\/\/\S+/gi, '').slice(0, 200);

export default function AdminPage() {
  const { session, ready, openRegister } = useProfile();
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get('tab') as Tab | null;
    if (q.get('connected') === 'sheets') return 'sheets';
    if (q.get('connected') || q.get('oauth_error')) return 'connections';
    return t && TABS.some((x) => x.id === t) ? t : 'overview';
  });
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState('');
  // Один период на вкладки «Обзор», «Метрика», «GA4»
  const [period, setPeriod] = useState<Period>(() => presetPeriod('28d'));
  const [flash, setFlash] = useState<{ tone: 'info' | 'error'; text: string } | null>(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('connected'))
      return {
        tone: 'info',
        text: `Подключено: ${CONNECTED[q.get('connected') ?? ''] ?? 'сервис'}${q.get('created') ? '. Таблица «Website Analytics Dashboard» создана, данные загружаются (до минуты)' : ''}`,
      };
    if (q.get('oauth_error')) return { tone: 'error', text: `Подключение не удалось: ${safeText(q.get('oauth_error'))}` };
    return null;
  });

  // Кто вошёл: админ или нет (решает база; отказ записывается в журнал безопасности).
  // Это только выбор экрана: все данные админки отдаются сервером после своей проверки прав.
  useEffect(() => {
    if (!supabase || !session) {
      setAdmin(null);
      return;
    }
    const sb = supabase;
    sb.rpc('pn_admin_check').then(({ data, error }) => {
      if (!error) return setAdmin(data === true);
      // База ещё без миграции 20261209 — старая проверка
      sb.rpc('pn_is_admin').then(({ data: d }) => setAdmin(d === true));
    });
  }, [session]);

  const loadStatus = useCallback(() => {
    call<Status>('status')
      .then((s) => {
        setStatus(s);
        setStatusError('');
      })
      .catch((e) => setStatusError(e.message));
  }, []);

  useEffect(() => {
    if (admin) loadStatus();
  }, [admin, loadStatus]);

  // Убрать служебные параметры из адреса после возврата из OAuth
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  useEffect(() => {
    document.title = 'Админка — Pelta Nera';
  }, [tab]);

  if (!ready)
    return (
      <Shell>
        <Loading text="Проверка входа…" />
      </Shell>
    );
  if (!session)
    return (
      <Shell>
        <Notice>
          Войдите в аккаунт, чтобы открыть админку.{' '}
          <button onClick={openRegister} className="underline underline-offset-2">
            Войти
          </button>
        </Notice>
      </Shell>
    );
  if (admin === null)
    return (
      <Shell>
        <Loading text="Проверка доступа…" />
      </Shell>
    );
  if (!admin)
    return (
      <Shell>
        <Notice tone="error">Нет доступа. Админка открыта только для номера владельца.</Notice>
      </Shell>
    );

  const goConnections = () => setTab('connections');

  return (
    <Shell>
      <p className="nav-caps text-[12px] text-mute mb-2">Аналитика</p>
      <nav className="flex gap-1 overflow-x-auto hide-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 mb-4">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`nav-caps text-[13px] px-2.5 py-1.5 border whitespace-nowrap ${
              tab === t.id ? 'border-burgundy text-burgundy' : 'border-transparent hover:border-ink/30'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {flash && (
        <div className="mb-4">
          <Notice tone={flash.tone}>
            {flash.text}{' '}
            <button onClick={() => setFlash(null)} className="underline underline-offset-2 ml-2">
              скрыть
            </button>
          </Notice>
        </div>
      )}
      {statusError && tab !== 'live' && tab !== 'connections' && (
        <div className="mb-4">
          <Notice tone="error">{statusError}</Notice>
        </div>
      )}
      {tab === 'live' && <LiveTab />}
      {tab === 'heatmap' && <HeatmapTab status={status} onConnect={goConnections} />}
      {tab === 'overview' && <OverviewTab status={status} period={period} setPeriod={setPeriod} />}
      {tab === 'ga' && <GaTab status={status} onConnect={goConnections} period={period} setPeriod={setPeriod} />}
      {tab === 'ym' && <YmTab status={status} onConnect={goConnections} period={period} setPeriod={setPeriod} />}
      {tab === 'sheets' && <SheetsTab status={status} reload={loadStatus} />}
      {tab === 'connections' && <ConnectionsTab status={status} error={statusError} reload={loadStatus} />}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="bg-paper min-h-[calc(100vh-50px)] px-4 sm:px-6 lg:px-10 py-6 lg:py-8">
      <div className="max-w-[1280px] mx-auto">
        <h1 className="font-display uppercase text-[26px] leading-none mb-5">Админка</h1>
        {children}
      </div>
    </div>
  );
}
