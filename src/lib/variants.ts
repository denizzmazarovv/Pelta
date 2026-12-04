import { OPTION_ORDER, type Product } from './products';

/**
 * Варианты одного изделия (products.ts → variant).
 * В каталоге — одна плитка (варианты с hidden не показываются), на странице товара — кнопки выбора.
 * Каждый вариант — отдельный товар со своим id и ценой: так корзина и база работают как раньше.
 */

/** Показывать отдельной плиткой в каталоге */
export const isListed = (p: Product) => !p.variant?.hidden;

/** Все варианты того же изделия (включая сам товар) */
export function siblings(p: Product, all: Product[]): Product[] {
  const g = p.variant?.group;
  return g ? all.filter((x) => x.variant?.group === g) : [];
}

/** Опции для кнопок: [{ key: 'denim', values: ['outside', 'inside'] }, …] */
export function optionsOf(p: Product, all: Product[]): { key: string; values: string[] }[] {
  const sibs = siblings(p, all);
  if (sibs.length < 2) return [];
  const keys: string[] = [];
  for (const s of sibs) for (const k of Object.keys(s.variant!.values)) if (!keys.includes(k)) keys.push(k);
  return keys
    .map((key) => {
      const vals = [...new Set(sibs.map((s) => s.variant!.values[key]).filter(Boolean))];
      const order = OPTION_ORDER[key] ?? [];
      vals.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
      return { key, values: vals };
    })
    .filter((o) => o.values.length > 1);
}

/** Вариант с нужным значением опции; остальные опции — как можно ближе к текущему */
export function pick(p: Product, all: Product[], key: string, value: string): Product | undefined {
  const cur = p.variant?.values ?? {};
  let best: Product | undefined;
  let bestScore = -1;
  for (const s of siblings(p, all)) {
    const v = s.variant!.values;
    if (v[key] !== value) continue;
    const score = Object.keys(cur).filter((k) => k !== key && v[k] === cur[k]).length;
    if (score > bestScore) {
      best = s;
      bestScore = score;
    }
  }
  return best;
}
