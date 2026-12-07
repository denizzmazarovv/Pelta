import { useEffect, useState } from 'react';
import { call, type Range, type Status, type YmReport } from './api';
import { Bars, Loading, Notice, RangePicker, Section, Stat, fmt, fmtDuration, fmtTime } from './ui';

/** Яндекс Метрика: отчёт за период (API отчётов Метрики через серверную функцию) */
export function YmTab({ status, onConnect }: { status: Status | null; onConnect: () => void }) {
  const conn = status?.yandex;
  const ready = !!conn?.connected && !!conn.resource_id;
  const [range, setRange] = useState<Range>('7d');
  const [r, setR] = useState<YmReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!ready) return;
    setR(null);
    setError('');
    call<YmReport>('ym_report', { range })
      .then(setR)
      .catch((e) => setError(e.message));
  }, [range, ready]);

  if (!status) return <Loading />;
  if (!ready)
    return (
      <Notice tone="warn">
        Яндекс Метрика ещё не подключена{conn?.connected ? ': укажите номер счётчика' : ''}.{' '}
        <button onClick={onConnect} className="underline underline-offset-2">
          Открыть «Подключения»
        </button>
      </Notice>
    );

  return (
    <Section title="Отчёт за период" source="Яндекс Метрика · API отчётов" right={<RangePicker value={range} onChange={setRange} />}>
      {error && <Notice tone="error">{error}</Notice>}
      {!r && !error && <Loading />}
      {r && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-2">
            <Stat label="Визиты" value={fmt(r.totals.visits)} />
            <Stat label="Посетители" value={fmt(r.totals.users)} />
            <Stat label="Новые посетители" value={fmt(r.totals.newUsers)} />
            <Stat label="Просмотры" value={fmt(r.totals.pageviews)} />
            <Stat label="Отказы" value={`${(r.totals.bounceRate || 0).toFixed(1)} %`} />
            <Stat label="Время на сайте" value={fmtDuration((r.totals.avgDuration || 0) * 1000)} />
          </div>
          <div className="grid lg:grid-cols-2 gap-5">
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">Источники трафика (визиты)</h3>
              <Bars rows={r.sources} />
            </div>
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">Популярные страницы (просмотры)</h3>
              <Bars rows={r.pages} />
            </div>
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">Устройства (визиты)</h3>
              <Bars rows={r.devices} />
            </div>
            <div>
              <h3 className="font-mono text-[12px] text-mute mb-2">Страны (визиты)</h3>
              <Bars rows={r.countries} />
            </div>
          </div>
          <p className="font-mono text-[10px] text-mute">
            Метрика обновляет отчёты с небольшой задержкой (обычно несколько минут). Обновлено {fmtTime(r.fetched_at)}
            {r.cached ? ' (из кэша, обновляется раз в 10 минут)' : ''}.
          </p>
        </div>
      )}
    </Section>
  );
}
