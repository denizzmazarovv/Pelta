import { useEffect, useState } from 'react';
import { call, type Period, type Status, type YmReport } from './api';
import { Bars, Loading, Notice, PeriodPicker, Section, StatCmp, fmtSec, fmtTime, ruDate } from './ui';

/** Яндекс Метрика: отчёт за любой период со сравнением с предыдущим, цели (API отчётов Метрики через серверную функцию) */
export function YmTab({ status, onConnect, period, setPeriod }: { status: Status | null; onConnect: () => void; period: Period; setPeriod: (p: Period) => void }) {
  const conn = status?.yandex;
  const ready = !!conn?.connected && !!conn.resource_id;
  const [r, setR] = useState<YmReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!ready) return;
    setR(null);
    setError('');
    call<YmReport>('ym_report', period)
      .then(setR)
      .catch((e) => setError(e.message));
  }, [period, ready]);

  if (!status) return <Loading />;
  if (!ready)
    return (
      <Notice tone="warn">
        Яндекс Метрика ещё не подключена{conn?.connected ? ': укажите номер счётчика' : ''}.{' '}
        <button onClick={onConnect} className="underline underline-offset-2">
          Открыть «Настройки интеграций»
        </button>
      </Notice>
    );

  const c = r?.totals.cur;
  const p = r?.totals.prev;
  const pct = (n: number) => `${n.toFixed(1)} %`;
  return (
    <Section title="Отчёт за период" source="Яндекс Метрика · API отчётов" right={<PeriodPicker value={period} onChange={setPeriod} />}>
      {error && <Notice tone="error">{error}</Notice>}
      {!r && !error && <Loading />}
      {r && c && p && (
        <div className="space-y-5">
          <p className="font-mono text-[11px] text-mute">
            {ruDate(r.period.from)} – {ruDate(r.period.to)} · сравнение с {ruDate(r.period.prevFrom)} – {ruDate(r.period.prevTo)}
          </p>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
            <StatCmp label="Посетители" cur={c.users} prev={p.users} />
            <StatCmp label="Новые посетители" cur={c.newUsers} prev={p.newUsers} />
            <StatCmp label="Возвращающиеся" cur={c.returningUsers} prev={p.returningUsers} hint="посетители − новые" />
            <StatCmp label="Визиты" cur={c.visits} prev={p.visits} />
            <StatCmp label="Просмотры" cur={c.pageviews} prev={p.pageviews} />
            <StatCmp label="Отказы" cur={c.bounceRate} prev={p.bounceRate} format={pct} />
            <StatCmp label="Время на сайте" cur={c.avgDuration} prev={p.avgDuration} format={fmtSec} hint="средний визит" />
            <StatCmp label="Достижения целей" cur={c.goalReaches} prev={p.goalReaches} />
            <StatCmp label="Конверсия в цели" cur={c.conversionRate} prev={p.conversionRate} format={pct} />
          </div>
          <div className="grid lg:grid-cols-2 gap-5">
            <Block title="Источники трафика (визиты)" rows={r.sources} />
            <Block title="Популярные страницы (просмотры)" rows={r.pages.slice(0, 15)} />
            <Block title="Устройства (визиты)" rows={r.devices} />
            <Block title="Страны (визиты)" rows={r.countries.slice(0, 15)} />
            <Block title="Города (визиты)" rows={r.cities.slice(0, 15)} />
            <Block title="Активность по часам (визиты, Ташкент)" rows={r.hours.map((h) => ({ name: `${h.name.padStart(2, '0')}:00`, value: h.value }))} />
            <div className="lg:col-span-2">
              <h3 className="font-mono text-[12px] text-mute mb-2">Цели и конверсии</h3>
              {r.goals.length ? (
                <table className="w-full font-mono text-[12px]">
                  <thead>
                    <tr className="text-left text-mute border-b border-ink/10">
                      <th className="font-normal py-1.5">Цель</th>
                      <th className="font-normal py-1.5 text-right">Достижения</th>
                      <th className="font-normal py-1.5 text-right">Конверсия</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.goals.map((g) => (
                      <tr key={g.name} className="border-b border-ink/5">
                        <td className="py-1.5">{g.name}</td>
                        <td className="py-1.5 text-right tabular-nums">{g.value}</td>
                        <td className="py-1.5 text-right tabular-nums">{pct(g.conversion)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="font-mono text-[12px] text-mute">Цели в счётчике ещё не созданы или не срабатывали.</p>
              )}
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

function Block({ title, rows }: { title: string; rows: { name: string; value: number }[] }) {
  return (
    <div>
      <h3 className="font-mono text-[12px] text-mute mb-2">{title}</h3>
      <Bars rows={rows} />
    </div>
  );
}
