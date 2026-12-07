import type { ReactNode } from 'react';
import type { Range, Row } from './api';
import { RANGE_LABEL } from './api';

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

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="flex gap-1">
      {(['today', '7d', '28d'] as Range[]).map((r) => (
        <button
          key={r}
          onClick={() => onChange(r)}
          className={`px-2 py-1 border font-mono text-[11px] ${
            value === r ? 'border-burgundy text-burgundy' : 'border-ink/20 text-ink/70 hover:border-ink/50'
          }`}
        >
          {RANGE_LABEL[r]}
        </button>
      ))}
    </div>
  );
}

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
