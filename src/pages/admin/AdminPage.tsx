import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../../lib/supabase';
import { useProfile } from '../../context/ProfileContext';
import { call, type Status } from './api';
import { Loading, Notice } from './ui';
import { LiveTab } from './LiveTab';
import { HeatmapTab } from './HeatmapTab';
import { GaTab } from './GaTab';
import { YmTab } from './YmTab';
import { CompareTab } from './CompareTab';
import { ConnectionsTab } from './ConnectionsTab';

/**
 * /admin — панель владельца. Доступ: вход на сайте + номер в таблице pn_admins (проверяет база).
 * Страница не индексируется (noindex, robots.txt), в меню сайта ссылки на неё нет.
 */

type Tab = 'live' | 'heatmap' | 'ga' | 'ym' | 'compare' | 'connections';
const TABS: { id: Tab; label: string }[] = [
  { id: 'live', label: 'Онлайн' },
  { id: 'heatmap', label: 'Тепловая карта' },
  { id: 'ga', label: 'Google Analytics' },
  { id: 'ym', label: 'Яндекс Метрика' },
  { id: 'compare', label: 'Сравнение' },
  { id: 'connections', label: 'Подключения' },
];

export default function AdminPage() {
  const { session, ready, openRegister } = useProfile();
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get('tab') as Tab | null;
    if (q.get('connected') || q.get('oauth_error')) return 'connections';
    return t && TABS.some((x) => x.id === t) ? t : 'live';
  });
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState('');
  const [flash, setFlash] = useState<{ tone: 'info' | 'error'; text: string } | null>(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('connected')) return { tone: 'info', text: `Подключено: ${q.get('connected') === 'google' ? 'Google Analytics 4' : 'Яндекс Метрика'}` };
    if (q.get('oauth_error')) return { tone: 'error', text: `Подключение не удалось: ${q.get('oauth_error')}` };
    return null;
  });

  // Кто вошёл: админ или нет (решает база)
  useEffect(() => {
    if (!supabase || !session) {
      setAdmin(null);
      return;
    }
    supabase.rpc('pn_is_admin').then(({ data }) => setAdmin(data === true));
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
      {tab === 'ga' && <GaTab status={status} onConnect={goConnections} />}
      {tab === 'ym' && <YmTab status={status} onConnect={goConnections} />}
      {tab === 'compare' && <CompareTab status={status} />}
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
