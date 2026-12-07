import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../../lib/supabase';
import type { LiveCard, LiveOnline, LiveVisit } from './api';
import { Loading, Notice, Section, SourceTag, Stat, fmt, fmtDateTime, fmtDuration, fmtTime } from './ui';

/**
 * «Пользователи онлайн» — своя система (heartbeat с сайта → таблицы pn_live_* в Supabase).
 * Обновление: по WebSocket (Supabase Realtime: любое изменение визита) + раз в 15 секунд
 * (чтобы убирать тех, от кого перестали приходить сигналы).
 */

type Status = 'active' | 'idle' | 'background';
const STATUS_LABEL: Record<Status, string> = { active: 'активен', idle: 'неактивен', background: 'вкладка в фоне' };
const STATUS_DOT: Record<Status, string> = { active: 'bg-[#2f8f4e]', idle: 'bg-[#c9a227]', background: 'bg-ink/30' };
const DEVICE_LABEL: Record<string, string> = { mobile: 'Телефон', tablet: 'Планшет', desktop: 'Компьютер' };

function statusOf(v: LiveVisit, now: number): Status {
  if (!v.visible) return 'background';
  return now - new Date(v.last_active).getTime() < 90_000 ? 'active' : 'idle';
}

export function LiveTab() {
  const [data, setData] = useState<LiveOnline | null>(null);
  const [error, setError] = useState('');
  const [live, setLive] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [q, setQ] = useState('');
  const [device, setDevice] = useState('all');
  const [status, setStatus] = useState<'all' | Status>('all');
  const [open, setOpen] = useState<string | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc('pn_live_online');
    if (error) setError(error.message);
    else {
      setError('');
      setData(data as LiveOnline);
    }
  }, []);

  // Первая загрузка, опрос раз в 15 секунд и часы для «длительности»
  useEffect(() => {
    load();
    const poll = setInterval(load, 15_000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [load]);

  // WebSocket: изменения визитов приходят сразу (не чаще одного обновления в 1,5 секунды)
  useEffect(() => {
    if (!supabase) return;
    const ch = supabase
      .channel('pn-live-admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pn_live_visits' }, () => {
        if (pending.current) return;
        pending.current = setTimeout(() => {
          pending.current = null;
          load();
        }, 1500);
      })
      .subscribe((s) => setLive(s === 'SUBSCRIBED'));
    return () => {
      supabase?.removeChannel(ch);
    };
  }, [load]);

  const list = useMemo(() => {
    const all = data?.online ?? [];
    const needle = q.trim().toLowerCase();
    return all.filter((v) => {
      if (device !== 'all' && v.device !== device) return false;
      if (status !== 'all' && statusOf(v, now) !== status) return false;
      if (!needle) return true;
      return [v.visitor, v.path, v.title, v.browser, v.os, v.referrer, v.source]
        .filter(Boolean)
        .some((s) => String(s).toLowerCase().includes(needle));
    });
  }, [data, q, device, status, now]);

  if (error) return <Notice tone="error">Не удалось загрузить список: {error}</Notice>;
  if (!data) return <Loading />;

  const counts = { active: 0, idle: 0, background: 0 };
  data.online.forEach((v) => counts[statusOf(v, now)]++);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        <Stat label="Сейчас на сайте" value={fmt(data.online.length)} hint={`активны ${counts.active} · в фоне ${counts.background}`} />
        <Stat label="Визитов сегодня" value={fmt(data.today.visits)} />
        <Stat label="Посетителей сегодня" value={fmt(data.today.visitors)} />
        <Stat label="Просмотров сегодня" value={fmt(data.today.views)} />
        <Stat
          label="Обновление"
          value={
            <span className="flex items-center gap-2 text-[14px]">
              <span className={`w-2 h-2 rounded-full ${live ? 'bg-[#2f8f4e] animate-pulse' : 'bg-ink/30'}`} />
              {live ? 'в реальном времени' : 'каждые 15 с'}
            </span>
          }
        />
      </div>

      <Section title="Посетители онлайн" source="Свой мониторинг · Supabase">
        <div className="flex flex-wrap gap-2 mb-3">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Поиск: страница, ID, браузер, источник"
            className="flex-1 min-w-[220px] border border-ink/20 bg-transparent px-2.5 py-1.5 font-mono text-[12px] outline-none focus:border-ink/60"
          />
          <select value={device} onChange={(e) => setDevice(e.target.value)} className="border border-ink/20 bg-paper px-2 py-1.5 font-mono text-[12px]">
            <option value="all">Все устройства</option>
            <option value="mobile">Телефоны</option>
            <option value="desktop">Компьютеры</option>
            <option value="tablet">Планшеты</option>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
            className="border border-ink/20 bg-paper px-2 py-1.5 font-mono text-[12px]"
          >
            <option value="all">Любая активность</option>
            <option value="active">Активны</option>
            <option value="idle">Неактивны</option>
            <option value="background">Вкладка в фоне</option>
          </select>
        </div>

        {list.length === 0 ? (
          <p className="font-mono text-[12px] text-mute py-6 text-center">
            {data.online.length ? 'Никто не подходит под фильтр' : 'Сейчас на сайте никого нет (учитываются посетители, разрешившие аналитику)'}
          </p>
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="w-full font-mono text-[12px] min-w-[760px]">
              <thead>
                <tr className="text-left text-mute border-b border-ink/10">
                  <th className="font-normal px-4 py-2">Посетитель</th>
                  <th className="font-normal px-2 py-2">Страница сейчас</th>
                  <th className="font-normal px-2 py-2">На сайте</th>
                  <th className="font-normal px-2 py-2">Активность</th>
                  <th className="font-normal px-2 py-2 text-right">Стр.</th>
                  <th className="font-normal px-2 py-2">Устройство</th>
                  <th className="font-normal px-4 py-2">Откуда</th>
                </tr>
              </thead>
              <tbody>
                {list.map((v) => {
                  const st = statusOf(v, now);
                  return (
                    <tr
                      key={v.id}
                      onClick={() => setOpen(v.id)}
                      className="border-b border-ink/5 hover:bg-ink/[0.03] cursor-pointer align-top"
                    >
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span className={`inline-block w-2 h-2 rounded-full mr-2 ${STATUS_DOT[st]}`} title={STATUS_LABEL[st]} />
                        {v.visitor}
                        {v.tabs > 1 && <span className="text-mute"> · {v.tabs} вкл.</span>}
                      </td>
                      <td className="px-2 py-2 max-w-[260px]">
                        <p className="truncate text-ink">{v.title || v.path}</p>
                        <p className="truncate text-mute text-[11px]">{v.path}</p>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        {fmtDuration(now - new Date(v.started_at).getTime())}
                        <p className="text-mute text-[11px]">с {fmtTime(v.started_at)}</p>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        {STATUS_LABEL[st]}
                        <p className="text-mute text-[11px]">{fmtDuration(now - new Date(v.last_active).getTime())} назад</p>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{v.pages}</td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        {DEVICE_LABEL[v.device ?? ''] ?? '—'}
                        <p className="text-mute text-[11px]">{[v.browser, v.os].filter(Boolean).join(' · ')}</p>
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap text-ink/80">{v.source || v.referrer || 'прямой заход'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="font-mono text-[10px] text-mute mt-3 leading-[1.6]">
          Считаются только посетители, нажавшие «Разрешить все» в окне cookies. Вкладка сообщает «я здесь» раз в 30 с (в фоне — раз в
          60 с); без сигнала 75 с (в фоне — 150 с) посетитель убирается из списка. Несколько вкладок одного браузера — один посетитель.
        </p>
      </Section>

      {open && <VisitorCard id={open} now={now} onClose={() => setOpen(null)} />}
    </div>
  );
}

function VisitorCard({ id, now, onClose }: { id: string; now: number; onClose: () => void }) {
  const [card, setCard] = useState<LiveCard | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!supabase) return;
      const { data, error } = await supabase.rpc('pn_live_visit', { p_visit: id });
      if (!alive) return;
      if (error) setError(error.message);
      else setCard(data as LiveCard);
    };
    load();
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const row = (label: string, value: ReactNode) => (
    <div className="flex justify-between gap-4 py-1.5 border-b border-ink/5">
      <span className="text-mute">{label}</span>
      <span className="text-right text-ink break-all">{value}</span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[130] flex justify-end" role="dialog" aria-modal="true" aria-label="Карточка посетителя">
      <div className="absolute inset-0 bg-ink/30" onClick={onClose} />
      <aside className="relative w-full sm:w-[460px] h-full bg-paper overflow-y-auto p-5 font-mono text-[12px] animate-slide-right">
        <div className="flex items-center justify-between mb-4">
          <h2 className="nav-caps text-[15px]">Посетитель</h2>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center text-[20px]" aria-label="Закрыть">
            ×
          </button>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        {!card && !error && <Loading />}
        {card && (
          <>
            <SourceTag>Свой мониторинг</SourceTag>
            <div className="mt-3">
              {row('Анонимный ID', card.visitor)}
              {row('Текущая страница', card.title ? `${card.title} (${card.path})` : card.path)}
              {row('Первое посещение', fmtDateTime(card.first_visit))}
              {row('Визитов всего', card.visits_total)}
              {row('Начало этого визита', fmtDateTime(card.started_at))}
              {row('Последняя активность', `${fmtTime(card.last_active)} (${fmtDuration(now - new Date(card.last_active).getTime())} назад)`)}
              {row('Длительность визита', fmtDuration(now - new Date(card.started_at).getTime()))}
              {row('Просмотрено страниц', card.pages)}
              {row('Устройство', DEVICE_LABEL[card.device ?? ''] ?? '—')}
              {row('Браузер', [card.browser, card.os].filter(Boolean).join(' · ') || '—')}
              {row('Источник перехода', card.source || card.referrer || 'прямой заход')}
              {row('Язык сайта', card.lang || '—')}
              {row('Открытых вкладок', card.tabs.length ? card.tabs.map((t) => `${t.path}${t.hidden ? ' (фон)' : ''}`).join(', ') : 'нет — посетитель ушёл')}
            </div>
            <h3 className="nav-caps text-[13px] mt-6 mb-2">История переходов</h3>
            <ol className="space-y-1.5">
              {card.history.map((h, i) => (
                <li key={i} className="flex gap-3">
                  <span className="text-mute tabular-nums shrink-0">{fmtTime(h.at)}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-ink">{h.title || h.path}</span>
                    <span className="block truncate text-mute text-[11px]">{h.path}</span>
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
      </aside>
    </div>
  );
}
