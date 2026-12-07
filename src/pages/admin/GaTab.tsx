import { useCallback, useEffect, useState } from 'react';
import { call, type GaRealtime, type GaReport, type Range, type Status } from './api';
import { Bars, Loading, Notice, RangePicker, Section, Stat, fmt, fmtTime } from './ui';

/**
 * Google Analytics 4: отчёты (Data API, runReport) и реальное время (Realtime API).
 * Все данные — только через серверную функцию pn-analytics; токены в браузер не попадают.
 */
export function GaTab({ status, onConnect }: { status: Status | null; onConnect: () => void }) {
  const conn = status?.google;
  const ready = !!conn?.connected && !!conn.resource_id;
  if (!status) return <Loading />;
  if (!ready)
    return (
      <Notice tone="warn">
        Google Analytics 4 ещё не подключён{conn?.connected ? ': укажите GA4 Property ID' : ''}.{' '}
        <button onClick={onConnect} className="underline underline-offset-2">
          Открыть «Подключения»
        </button>
      </Notice>
    );
  return (
    <div className="space-y-4">
      <Realtime />
      <Report />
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
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">Страницы (по заголовку, 30 мин)</h3>
              <Bars rows={rt.pages} empty="Сейчас просмотров нет" />
            </div>
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">События (30 мин)</h3>
              <Bars rows={rt.events} empty="Событий нет" />
            </div>
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">Устройства</h3>
              <Bars rows={rt.devices} empty="—" />
            </div>
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">Страны</h3>
              <Bars rows={rt.countries} empty="—" />
            </div>
          </div>
          <Notice>
            Источники трафика в реальном времени GA4 не отдаёт — они есть в отчёте ниже. Данные реального времени GA4 — это число
            пользователей, от которых пришли события за последние минуты, а не точный список тех, кто сейчас на сайте: для этого есть
            вкладка «Онлайн».
          </Notice>
        </div>
      )}
    </Section>
  );
}

function Report() {
  const [range, setRange] = useState<Range>('7d');
  const [r, setR] = useState<GaReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setR(null);
    setError('');
    call<GaReport>('ga_report', { range })
      .then(setR)
      .catch((e) => setError(e.message));
  }, [range]);

  return (
    <Section title="Отчёт за период" source="GA4 Data API" right={<RangePicker value={range} onChange={setRange} />}>
      {error && <Notice tone="error">{error}</Notice>}
      {!r && !error && <Loading />}
      {r && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
            <Stat label="Активные пользователи" value={fmt(r.totals.activeUsers)} />
            <Stat label="Новые пользователи" value={fmt(r.totals.newUsers)} />
            <Stat label="Сеансы" value={fmt(r.totals.sessions)} />
            <Stat label="Просмотры страниц" value={fmt(r.totals.screenPageViews)} />
            <Stat label="Ключевые события" value={fmt(r.totals.keyEvents)} />
          </div>
          <div className="grid lg:grid-cols-2 gap-5">
            <Block title="Источники трафика (сеансы)" rows={r.sources} />
            <Block title="Каналы (сеансы)" rows={r.channels} />
            <Block title="Популярные страницы (просмотры)" rows={r.pages} />
            <Block title="Устройства (пользователи)" rows={r.devices} />
            <Block title="Страны (пользователи)" rows={r.countries} />
            <Block title="Города (пользователи)" rows={r.cities} />
            <Block title="События" rows={r.events} />
            <Block title="Ключевые события (конверсии)" rows={r.keyEvents} empty="Ключевые события не настроены или ещё не срабатывали" />
          </div>
          <p className="font-mono text-[10px] text-mute">
            GA4 обрабатывает данные с задержкой: за сегодня и вчера цифры могут меняться до 24–48 часов. Обновлено {fmtTime(r.fetched_at)}
            {r.cached ? ' (из кэша, обновляется раз в 10 минут ради квот API)' : ''}.
          </p>
        </div>
      )}
    </Section>
  );
}

function Block({ title, rows, empty }: { title: string; rows: GaReport['pages']; empty?: string }) {
  return (
    <div>
      <h3 className="font-mono text-[12px] text-mute mb-2">{title}</h3>
      <Bars rows={rows} empty={empty} />
    </div>
  );
}
