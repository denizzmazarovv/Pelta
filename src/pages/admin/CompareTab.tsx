import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { call, rangeDates, type GaRealtime, type GaReport, type Range, type Status, type YmReport } from './api';
import { Loading, Notice, RangePicker, Section, fmt } from './ui';

/**
 * Сравнение основных показателей: GA4, Яндекс Метрика и свой мониторинг.
 * Сравниваются только сопоставимые показатели; методики подсчёта у систем разные.
 */

type Own = { visits: number; visitors: number; views: number };
type Cell = number | null | 'err';

export function CompareTab({ status }: { status: Status | null }) {
  const [range, setRange] = useState<Range>('7d');
  const [ga, setGa] = useState<GaReport | null | 'err'>(null);
  const [ym, setYm] = useState<YmReport | null | 'err'>(null);
  const [own, setOwn] = useState<Own | null | 'err'>(null);
  const [rt, setRt] = useState<{ ga5: Cell; own: Cell }>({ ga5: null, own: null });
  const gaOn = !!status?.google.connected && !!status.google.resource_id;
  const ymOn = !!status?.yandex.connected && !!status.yandex.resource_id;

  useEffect(() => {
    setGa(null);
    setYm(null);
    setOwn(null);
    if (gaOn) call<GaReport>('ga_report', { range }).then(setGa).catch(() => setGa('err'));
    if (ymOn) call<YmReport>('ym_report', { range }).then(setYm).catch(() => setYm('err'));
    const [from, to] = rangeDates(range);
    supabase
      ?.rpc('pn_live_summary', { p_from: from, p_to: to })
      .then(({ data, error }) => setOwn(error ? 'err' : (data as Own)));
  }, [range, gaOn, ymOn]);

  useEffect(() => {
    const load = () => {
      if (gaOn) call<GaRealtime>('ga_realtime').then((d) => setRt((r) => ({ ...r, ga5: d.users5 }))).catch(() => setRt((r) => ({ ...r, ga5: 'err' })));
      supabase?.rpc('pn_live_online').then(({ data, error }) =>
        setRt((r) => ({ ...r, own: error ? 'err' : ((data as { online: unknown[] }).online.length) }))
      );
    };
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [gaOn]);

  if (!status) return <Loading />;

  const v = (x: unknown, pick: (d: never) => number): Cell => (x === 'err' ? 'err' : x ? pick(x as never) : null);
  const rows: { label: string; ga: Cell; ym: Cell; own: Cell; note: string }[] = [
    {
      label: 'Посетители',
      ga: v(ga, (d: GaReport) => d.totals.activeUsers),
      ym: v(ym, (d: YmReport) => d.totals.users),
      own: v(own, (d: Own) => d.visitors),
      note: 'GA4: активные пользователи; Метрика: посетители; свой: уникальные браузеры',
    },
    {
      label: 'Визиты / сеансы',
      ga: v(ga, (d: GaReport) => d.totals.sessions),
      ym: v(ym, (d: YmReport) => d.totals.visits),
      own: v(own, (d: Own) => d.visits),
      note: 'Сеанс GA4 и визит Метрики заканчиваются после 30 минут бездействия; свой визит — тоже',
    },
    {
      label: 'Просмотры страниц',
      ga: v(ga, (d: GaReport) => d.totals.screenPageViews),
      ym: v(ym, (d: YmReport) => d.totals.pageviews),
      own: v(own, (d: Own) => d.views),
      note: 'Сопоставимо напрямую',
    },
    {
      label: 'Новые посетители',
      ga: v(ga, (d: GaReport) => d.totals.newUsers),
      ym: v(ym, (d: YmReport) => d.totals.newUsers),
      own: null,
      note: 'Своя система не различает новых и вернувшихся за период',
    },
  ];

  const cell = (c: Cell, on: boolean) =>
    !on ? <span className="text-mute">не подкл.</span> : c === 'err' ? <span className="text-burgundy">ошибка</span> : c == null ? <span className="text-mute">…</span> : fmt(c);

  return (
    <div className="space-y-4">
      <Section title="Сейчас на сайте" source="GA4 Realtime · свой мониторинг">
        <table className="w-full font-mono text-[12px]">
          <tbody>
            <tr className="border-b border-ink/5">
              <td className="py-2">GA4: активные пользователи за 5 минут</td>
              <td className="py-2 text-right tabular-nums">{cell(rt.ga5, gaOn)}</td>
            </tr>
            <tr>
              <td className="py-2">Свой мониторинг: открыт сайт прямо сейчас</td>
              <td className="py-2 text-right tabular-nums">{cell(rt.own, true)}</td>
            </tr>
          </tbody>
        </table>
        <p className="font-mono text-[10px] text-mute mt-2">
          У Яндекс Метрики нет API «посетители сейчас», поэтому в сравнении реального времени её нет.
        </p>
      </Section>

      <Section title="За период" source="Три системы" right={<RangePicker value={range} onChange={setRange} />}>
        <div className="overflow-x-auto -mx-4">
          <table className="w-full font-mono text-[12px] min-w-[620px]">
            <thead>
              <tr className="text-left text-mute border-b border-ink/10">
                <th className="font-normal px-4 py-2">Показатель</th>
                <th className="font-normal px-2 py-2 text-right">Google Analytics 4</th>
                <th className="font-normal px-2 py-2 text-right">Яндекс Метрика</th>
                <th className="font-normal px-4 py-2 text-right">Свой мониторинг</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-b border-ink/5 align-top">
                  <td className="px-4 py-2">
                    {r.label}
                    <p className="text-mute text-[10px] mt-0.5">{r.note}</p>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{cell(r.ga, gaOn)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{cell(r.ym, ymOn)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{r.label === 'Новые посетители' ? <span className="text-mute">—</span> : cell(r.own, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3">
          <Notice>
            Цифры систем не совпадают и не должны совпадать точно: у них разные способы отличать людей, разные блокировщики рекламы и
            разная задержка обработки (GA4 — до 24–48 ч). Все три считают только посетителей, разрешивших аналитику. Свой мониторинг
            хранит данные 30 дней.
          </Notice>
        </div>
      </Section>
    </div>
  );
}
