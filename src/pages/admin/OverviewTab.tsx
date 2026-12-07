import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { addDays, call, delta, type GaRealtime, type GaReport, type Period, type Status, type YmReport } from './api';
import { Delta, Loading, Notice, PeriodPicker, Section, fmt, fmtPct, fmtSec, ruDate } from './ui';

/**
 * Обзор: главные показатели GA4, Яндекс Метрики и своего мониторинга за период и изменение к предыдущему.
 * Системы не складываются: сравниваются только сопоставимые показатели, у каждой своя методика.
 */

type Own = { visits: number; visitors: number; views: number };
type Val = number | null | 'err' | 'off';
type Pair = [Val, Val];

export function OverviewTab({ status, period, setPeriod }: { status: Status | null; period: Period; setPeriod: (p: Period) => void }) {
  const [ga, setGa] = useState<GaReport | null | 'err'>(null);
  const [ym, setYm] = useState<YmReport | null | 'err'>(null);
  const [own, setOwn] = useState<[Own, Own] | null | 'err'>(null);
  const [rt, setRt] = useState<{ ga5: Val; own: Val }>({ ga5: null, own: null });
  const gaOn = !!status?.google.connected && !!status.google.resource_id;
  const ymOn = !!status?.yandex.connected && !!status.yandex.resource_id;
  const days = Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86400000) + 1;
  const prevFrom = addDays(period.from, -days);
  const prevTo = addDays(period.from, -1);

  useEffect(() => {
    setGa(null);
    setYm(null);
    setOwn(null);
    if (gaOn) call<GaReport>('ga_report', period).then(setGa).catch(() => setGa('err'));
    if (ymOn) call<YmReport>('ym_report', period).then(setYm).catch(() => setYm('err'));
    if (supabase)
      Promise.all([
        supabase.rpc('pn_live_summary', { p_from: period.from, p_to: period.to }),
        supabase.rpc('pn_live_summary', { p_from: prevFrom, p_to: prevTo }),
      ]).then(([a, b]) => setOwn(a.error || b.error ? 'err' : [a.data as Own, b.data as Own]));
  }, [period, gaOn, ymOn, prevFrom, prevTo]);

  useEffect(() => {
    const load = () => {
      if (gaOn) call<GaRealtime>('ga_realtime').then((d) => setRt((r) => ({ ...r, ga5: d.users5 }))).catch(() => setRt((r) => ({ ...r, ga5: 'err' })));
      supabase?.rpc('pn_live_online').then(({ data, error }) => setRt((r) => ({ ...r, own: error ? 'err' : (data as { online: unknown[] }).online.length })));
    };
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [gaOn]);

  if (!status) return <Loading />;

  const pick = <T,>(x: T | null | 'err', on: boolean, f: (d: T) => Pair): Pair => (!on ? ['off', 'off'] : x === 'err' ? ['err', 'err'] : x ? f(x) : [null, null]);
  const G = (f: (d: GaReport) => Pair) => pick(ga, gaOn, f);
  const Y = (f: (d: YmReport) => Pair) => pick(ym, ymOn, f);
  const O = (f: (d: [Own, Own]) => Pair) => pick(own, true, f);
  const none: Pair = ['off', 'off'];
  type Line = { label: string; ga: Pair; ym: Pair; own: Pair; f?: (n: number) => string; note: string };
  const rows: Line[] = [
    { label: 'Посетители', ga: G((d) => [d.totals.cur.activeUsers, d.totals.prev.activeUsers]), ym: Y((d) => [d.totals.cur.users, d.totals.prev.users]), own: O((d) => [d[0].visitors, d[1].visitors]), note: 'GA4: активные пользователи · Метрика: посетители · свой: уникальные браузеры' },
    { label: 'Сеансы / визиты', ga: G((d) => [d.totals.cur.sessions, d.totals.prev.sessions]), ym: Y((d) => [d.totals.cur.visits, d.totals.prev.visits]), own: O((d) => [d[0].visits, d[1].visits]), note: 'Сеанс и визит заканчиваются после 30 минут бездействия' },
    { label: 'Просмотры страниц', ga: G((d) => [d.totals.cur.screenPageViews, d.totals.prev.screenPageViews]), ym: Y((d) => [d.totals.cur.pageviews, d.totals.prev.pageviews]), own: O((d) => [d[0].views, d[1].views]), note: 'Сопоставимо напрямую' },
    { label: 'Новые посетители', ga: G((d) => [d.totals.cur.newUsers, d.totals.prev.newUsers]), ym: Y((d) => [d.totals.cur.newUsers, d.totals.prev.newUsers]), own: none, note: 'Свой мониторинг не различает новых и вернувшихся' },
    { label: 'Возвращающиеся', ga: G((d) => [d.totals.cur.returningUsers, d.totals.prev.returningUsers]), ym: Y((d) => [d.totals.cur.returningUsers, d.totals.prev.returningUsers]), own: none, note: 'Метрика: посетители − новые (расчёт)' },
    { label: 'Конверсии', ga: G((d) => [d.totals.cur.keyEvents, d.totals.prev.keyEvents]), ym: Y((d) => [d.totals.cur.goalReaches, d.totals.prev.goalReaches]), own: none, note: 'GA4: ключевые события · Метрика: достижения целей' },
    { label: 'Процент конверсии', ga: G((d) => [d.totals.cur.sessionKeyEventRate, d.totals.prev.sessionKeyEventRate]), ym: Y((d) => [d.totals.cur.conversionRate / 100, d.totals.prev.conversionRate / 100]), own: none, f: fmtPct, note: 'GA4: доля сеансов с ключевым событием · Метрика: конверсия в любую цель' },
    { label: 'Среднее время', ga: G((d) => [d.totals.cur.avgEngagementTime, d.totals.prev.avgEngagementTime]), ym: Y((d) => [d.totals.cur.avgDuration, d.totals.prev.avgDuration]), own: none, f: fmtSec, note: 'GA4: вовлечение на пользователя · Метрика: длительность визита' },
  ];

  const cell = (v: Val, f: (n: number) => string = fmt) =>
    v === 'off' ? <span className="text-mute">—</span> : v === 'err' ? <span className="text-burgundy">ошибка</span> : v == null ? <span className="text-mute">…</span> : f(v);
  const dl = (p: Pair) => (typeof p[0] === 'number' && typeof p[1] === 'number' ? <Delta value={delta(p[0], p[1])} /> : null);
  const group = (p: Pair, f?: (n: number) => string) => (
    <td className="px-2 py-2 text-right tabular-nums align-top">
      <div>{cell(p[0], f)}</div>
      {p[0] !== 'off' && (
        <div className="text-[10px] text-mute">
          было {cell(p[1], f)} {dl(p)}
        </div>
      )}
    </td>
  );

  return (
    <div className="space-y-4">
      <Section title="Сейчас на сайте" source="GA4 Realtime · свой мониторинг">
        <div className="grid grid-cols-2 gap-2 font-mono">
          <div className="border border-ink/10 px-3 py-3">
            <p className="text-[11px] text-mute">Свой мониторинг: открыт сайт</p>
            <p className="text-[22px] tabular-nums">{cell(rt.own)}</p>
          </div>
          <div className="border border-ink/10 px-3 py-3">
            <p className="text-[11px] text-mute">GA4: активные за 5 минут</p>
            <p className="text-[22px] tabular-nums">{gaOn ? cell(rt.ga5) : <span className="text-mute text-[14px]">не подключено</span>}</p>
          </div>
        </div>
        <p className="font-mono text-[10px] text-mute mt-2">У Яндекс Метрики нет API «посетители сейчас», поэтому её здесь нет.</p>
      </Section>

      <Section title="За период" source="Три системы отдельно" right={<PeriodPicker value={period} onChange={setPeriod} />}>
        <p className="font-mono text-[11px] text-mute mb-3">
          {ruDate(period.from)} – {ruDate(period.to)} · сравнение с {ruDate(prevFrom)} – {ruDate(prevTo)}
        </p>
        <div className="overflow-x-auto -mx-4">
          <table className="w-full font-mono text-[12px] min-w-[680px]">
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
                <tr key={r.label} className="border-b border-ink/5">
                  <td className="px-4 py-2 align-top">
                    {r.label}
                    <p className="text-mute text-[10px] mt-0.5">{r.note}</p>
                  </td>
                  {group(r.ga, r.f)}
                  {group(r.ym, r.f)}
                  {group(r.own, r.f)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3">
          <Notice>
            Цифры систем не складываются и не должны совпадать точно: разные способы отличать людей, блокировщики рекламы и задержка
            обработки (GA4 — до 24–48 ч). Все три учитывают только посетителей, разрешивших аналитику. Свой мониторинг хранит визиты 30
            дней.
            {!gaOn || !ymOn ? ' Неподключённые системы показаны прочерком.' : ''}
          </Notice>
        </div>
      </Section>
    </div>
  );
}
