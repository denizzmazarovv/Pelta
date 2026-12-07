import { useState, type ReactNode } from 'react';
import type { Period, Preset, Row } from './api';
import { PRESET_LABEL, presetPeriod, todayTz } from './api';

/** Небольшие элементы админки — в стиле сайта: моноширинный шрифт, тонкие линии, бордовый акцент */

export function Section({ title, source, children, right }: { title: string; source?: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border border-ink/15 bg-paper">
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 border-b border-ink/10">
        <h2 className="nav-caps text-[14px]">{title}</h2>
        <div className="flex items-center gap-3">
          {source && <SourceTag>{source}</SourceTag>}
          {right}
        </div>
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function SourceTag({ children }: { children: ReactNode }) {
  return <span className="font-mono text-[10px] uppercase tracking-wide text-mute border border-ink/15 px-1.5 py-0.5">{children}</span>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="border border-ink/10 px-3 py-3 min-w-0">
      <p className="font-mono text-[11px] text-mute truncate">{label}</p>
      <p className="font-mono text-[22px] text-ink mt-1 tabular-nums">{value}</p>
      {hint && <p className="font-mono text-[10px] text-mute mt-1">{hint}</p>}
    </div>
  );
}

export function Bars({ rows, empty = 'Нет данных за период', unit }: { rows: Row[]; empty?: string; unit?: string }) {
  if (!rows.length) return <p className="font-mono text-[12px] text-mute">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.name} className="font-mono text-[12px]">
          <div className="flex justify-between gap-3">
            <span className="truncate text-ink/85" title={r.name}>
              {r.name || '(не указано)'}
            </span>
            <span className="tabular-nums text-ink shrink-0">
              {fmt(r.value)}
              {unit ? ` ${unit}` : ''}
            </span>
          </div>
          <div className="h-[3px] bg-ink/10 mt-1">
            <div className="h-full bg-ink/70" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Период: быстрые варианты и свои даты. Сервер сравнивает с предыдущим периодом такой же длины. */
export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const [custom, setCustom] = useState(false);
  const presets: Preset[] = ['today', 'yesterday', '7d', '28d', '90d'];
  const active = presets.find((p) => {
    const x = presetPeriod(p);
    return x.from === value.from && x.to === value.to;
  });
  const today = todayTz();
  const btn = (on: boolean) =>
    `px-2 py-1 border font-mono text-[11px] ${on ? 'border-burgundy text-burgundy' : 'border-ink/20 text-ink/70 hover:border-ink/50'}`;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {presets.map((p) => (
        <button key={p} onClick={() => (setCustom(false), onChange(presetPeriod(p)))} className={btn(!custom && active === p)}>
          {PRESET_LABEL[p]}
        </button>
      ))}
      <button onClick={() => setCustom((c) => !c)} className={btn(custom || !active)}>
        Свои даты
      </button>
      {(custom || !active) && (
        <span className="flex items-center gap-1 font-mono text-[11px]">
          <input
            type="date"
            value={value.from}
            max={value.to}
            onChange={(e) => e.target.value && onChange({ from: e.target.value, to: value.to })}
            className="border border-ink/20 bg-transparent px-1.5 py-0.5"
          />
          —
          <input
            type="date"
            value={value.to}
            min={value.from}
            max={today}
            onChange={(e) => e.target.value && onChange({ from: value.from, to: e.target.value })}
            className="border border-ink/20 bg-transparent px-1.5 py-0.5"
          />
        </span>
      )}
    </div>
  );
}

/** Изменение к предыдущему периоду: зелёный рост, бордовый спад */
export function Delta({ value }: { value: number | null }) {
  if (value == null || !Number.isFinite(value)) return <span className="text-mute">—</span>;
  const pct = `${value > 0 ? '+' : ''}${(value * 100).toFixed(1)} %`;
  return <span className={value > 0 ? 'text-[#1E7B45]' : value < 0 ? 'text-burgundy' : 'text-mute'}>{pct}</span>;
}

/** Показатель с предыдущим периодом */
export function StatCmp({ label, cur, prev, format = fmt, hint }: { label: string; cur: number | null | undefined; prev: number | null | undefined; format?: (n: number) => string; hint?: string }) {
  const d = cur == null || prev == null || !prev ? null : cur / prev - 1;
  return (
    <div className="border border-ink/10 px-3 py-3 min-w-0">
      <p className="font-mono text-[11px] text-mute truncate" title={label}>
        {label}
      </p>
      <p className="font-mono text-[22px] text-ink mt-1 tabular-nums">{cur == null ? '—' : format(cur)}</p>
      <p className="font-mono text-[10px] text-mute mt-1 tabular-nums">
        было {prev == null ? '—' : format(prev)} · <Delta value={d} />
      </p>
      {hint && <p className="font-mono text-[10px] text-mute mt-0.5">{hint}</p>}
    </div>
  );
}

export const fmtPct = (n: number) => `${(n * 100).toFixed(1)} %`;
export const fmtSec = (n: number) => fmtDuration(n * 1000);
export const ruDate = (s: string) => `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }) {
  const cls =
    tone === 'error' ? 'border-burgundy/50 text-burgundy' : tone === 'warn' ? 'border-ink/30 text-ink' : 'border-ink/15 text-ink/75';
  return <div className={`border px-3 py-2.5 font-mono text-[12px] leading-[1.6] ${cls}`}>{children}</div>;
}

export function Loading({ text = 'Загрузка…' }: { text?: string }) {
  return <p className="font-mono text-[12px] text-mute animate-pulse">{text}</p>;
}

export const fmt = (n: number | null | undefined) =>
  n == null || Number.isNaN(n) ? '—' : Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');

export const fmtTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Tashkent' }) : '—';

export const fmtDateTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' })
    : '—';

/** 1 ч 05 мин / 4 мин 12 с */
export function fmtDuration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h} ч ${String(m).padStart(2, '0')} мин`;
  if (m) return `${m} мин ${String(sec).padStart(2, '0')} с`;
  return `${sec} с`;
}
