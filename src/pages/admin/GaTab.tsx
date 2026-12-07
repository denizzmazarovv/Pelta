import { useCallback, useEffect, useState } from 'react';
import { call, type GaRealtime, type GaReport, type Period, type Status } from './api';
import { Bars, Loading, Notice, PeriodPicker, Section, Stat, StatCmp, fmt, fmtPct, fmtSec, fmtTime, ruDate } from './ui';

/**
 * Google Analytics 4: отчёты (Data API) за любой период со сравнением с предыдущим и реальное время (Realtime API).
 * Все данные — только через серверную функцию pn-analytics; токены в браузер не попадают.
 */
export function GaTab({ status, onConnect, period, setPeriod }: { status: Status | null; onConnect: () => void; period: Period; setPeriod: (p: Period) => void }) {
  const conn = status?.google;
  const ready = !!conn?.connected && !!conn.resource_id;
  if (!status) return <Loading />;
  if (!ready)
    return (
      <Notice tone="warn">
        Google Analytics 4 ещё не подключён{conn?.connected ? ': укажите GA4 Property ID' : ''}.{' '}
        <button onClick={onConnect} className="underline underline-offset-2">
          Открыть «Настройки интеграций»
        </button>
      </Notice>
    );
  return (
    <div className="space-y-4">
      <Realtime />
      <Report period={period} setPeriod={setPeriod} />
    </div>
  );
}

function Realtime() {
  const [rt, setRt] = useState<GaRealtime | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    call<GaRealtime>('ga_realtime')
      .then((d) => {
        setRt(d);
        setError('');
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <Section title="Реальное время" source="GA4 Realtime API" right={rt && <span className="font-mono text-[10px] text-mute">обновлено {fmtTime(rt.fetched_at)}</span>}>
      {error && <Notice tone="error">{error}</Notice>}
      {!rt && !error && <Loading />}
      {rt && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Активные за 5 минут" value={fmt(rt.users5)} />
            <Stat label="Активные за 30 минут" value={fmt(rt.users30)} />
            <Stat label="Просмотры за 30 минут" value={fmt(rt.views30)} />
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <Block title="Страницы (по заголовку, 30 мин)" rows={rt.pages} empty="Сейчас просмотров нет" />
            <Block title="События (30 мин)" rows={rt.events} empty="Событий нет" />
            <Block title="Устройства" rows={rt.devices} empty="—" />
            <Block title="Страны" rows={rt.countries} empty="—" />
          </div>
          <Notice>
            Реальное время GA4 — это число пользователей, от которых пришли события за последние минуты, а не точный список тех, кто сейчас
            на сайте: для этого есть вкладка «Онлайн». Источники трафика в реальном времени GA4 не отдаёт — они в отчёте ниже.
          </Notice>
        </div>
      )}
    </Section>
  );
}

function Report({ period, setPeriod }: { period: Period; setPeriod: (p: Period) => void }) {
  const [r, setR] = useState<GaReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setR(null);
    setError('');
    call<GaReport>('ga_report', period)
      .then(setR)
      .catch((e) => setError(e.message));
  }, [period]);

  const c = r?.totals.cur;
  const p = r?.totals.prev;
  return (
    <Section title="Отчёт за период" source="GA4 Data API" right={<PeriodPicker value={period} onChange={setPeriod} />}>
      {error && <Notice tone="error">{error}</Notice>}
      {!r && !error && <Loading />}
      {r && c && p && (
        <div className="space-y-5">
          <p className="font-mono text-[11px] text-mute">
            {ruDate(r.period.from)} – {ruDate(r.period.to)} · сравнение с {ruDate(r.period.prevFrom)} – {ruDate(r.period.prevTo)}
          </p>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
            <StatCmp label="Активные пользователи" cur={c.activeUsers} prev={p.activeUsers} />
            <StatCmp label="Всего пользователей" cur={c.totalUsers} prev={p.totalUsers} />
            <StatCmp label="Новые пользователи" cur={c.newUsers} prev={p.newUsers} />
            <StatCmp label="Возвращающиеся" cur={c.returningUsers} prev={p.returningUsers} />
            <StatCmp label="Сеансы" cur={c.sessions} prev={p.sessions} />
            <StatCmp label="Просмотры" cur={c.screenPageViews} prev={p.screenPageViews} />
            <StatCmp label="Вовлечённость" cur={c.engagementRate} prev={p.engagementRate} format={fmtPct} />
            <StatCmp label="Ср. время вовлечения" cur={c.avgEngagementTime} prev={p.avgEngagementTime} format={fmtSec} hint="на пользователя" />
            <StatCmp label="Ключевые события" cur={c.keyEvents} prev={p.keyEvents} />
            <StatCmp label="Конверсия сеансов" cur={c.sessionKeyEventRate} prev={p.sessionKeyEventRate} format={fmtPct} />
          </div>
          <div className="grid lg:grid-cols-2 gap-5">
            <Block title="Каналы трафика (сеансы)" rows={r.channels} />
            <Block title="Источники (сеансы)" rows={r.sources} />
            <Block title="Популярные страницы (просмотры)" rows={r.pages.slice(0, 15)} />
            <Block title="Страницы входа (сеансы)" rows={r.landing.slice(0, 15)} />
            <Block title="Устройства (пользователи)" rows={r.devices} />
            <Block title="Страны (пользователи)" rows={r.countries.slice(0, 15)} />
            <Block title="Города (пользователи)" rows={r.cities.slice(0, 15)} />
            <Block title="Активность по часам (пользователи, Ташкент)" rows={r.hours.map((h) => ({ name: `${h.name.padStart(2, '0')}:00`, value: h.value }))} />
            <Block title="События" rows={r.events} />
            <Block title="Ключевые события (конверсии)" rows={r.keyEvents} empty="Ключевые события не настроены или ещё не срабатывали" />
          </div>
          <p className="font-mono text-[10px] text-mute">
            GA4 обрабатывает данные с задержкой: за сегодня и вчера цифры могут меняться до 24–48 часов. Обновлено {fmtTime(r.fetched_at)}
            {r.cached ? ' (из кэша, обновляется раз в 10 минут ради квот API)' : ''}
            {r.quota_left != null ? ` · остаток квоты API: ${fmt(r.quota_left)} токенов в час` : ''}.
          </p>
        </div>
      )}
    </Section>
  );
}

function Block({ title, rows, empty }: { title: string; rows: { name: string; value: number }[]; empty?: string }) {
  return (
    <div>
      <h3 className="font-mono text-[12px] text-mute mb-2">{title}</h3>
      <Bars rows={rows} empty={empty} />
    </div>
  );
}
