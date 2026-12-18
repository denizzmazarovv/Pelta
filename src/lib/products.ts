export type Category = 'cardholder' | 'keychain' | 'bag' | 'belt' | 'exclusive';

export type Spec = {
  material: string;
  dimensions: string;
  weight: string;
  handmade: boolean;
};

/**
 * Цвет изделия. swatch — образец на странице товара: первый цвет основной (большая часть),
 * остальные — отделка (строчка, деним, роспись). name — подпись на трёх языках (иначе colorKey из i18n).
 */
export type ColorOption = {
  id: string;
  colorKey: string;
  swatch?: string[];
  name?: { ru: string; uz: string; en: string };
};

/** Подпись цвета на нужном языке */
export function colorName(c: ColorOption, lang: 'ru' | 'uz' | 'en', t: (k: string) => string): string {
  return c.name?.[lang] ?? t(c.colorKey);
}

/** CSS-фон образца: основной цвет — 60%, отделка делит остаток */
export function swatchBackground(c: ColorOption): string {
  const cols = c.swatch?.length ? c.swatch : ['#777777'];
  if (cols.length === 1) return cols[0];
  const rest = cols.slice(1);
  const step = 40 / rest.length;
  const stops = [`${cols[0]} 0 60%`, ...rest.map((x, i) => `${x} ${60 + i * step}% ${60 + (i + 1) * step}%`)];
  return `linear-gradient(135deg, ${stops.join(', ')})`;
}

export type Product = {
  id: string;
  category: Category;
  name_ru: string;
  name_uz: string;
  name_en: string;
  desc_ru: string;
  desc_uz: string;
  desc_en: string;
  /** Цена в сумах (UZS). Настоящая цена берётся из базы (pn_products.price), здесь — запасная. */
  price: number;
  image: string;
  gallery: string[];
  colors: ColorOption[];
  specs: Spec;
  featured: boolean;
  /** Закрытый товар: виден только клиентам с нужным уровнем или ролью. */
  exclusive?: boolean;
  /** Нет в наличии (Sold out): виден в каталоге, но купить нельзя. В базе у товара active = false. */
  soldOut?: boolean;
  /** Фото на прозрачном/светлом фоне: кнопки поверх фото — тёмно-синие. */
  onLight?: boolean;
  /** Отдельные фото на прозрачном/светлом фоне (кнопки на них тоже тёмно-синие). */
  lightImages?: string[];
  /**
   * Вариант одного изделия. Товары с одинаковым group — одно изделие с выбором
   * (например, с росписью / без). values — выбранные опции этого варианта.
   * hidden — не показывать отдельной плиткой в каталоге (выбирается на странице товара).
   */
  variant?: Variant;
};


export type Variant = { group: string; values: Record<string, string>; hidden?: boolean };

/** Порядок кнопок выбора. Подписи — в i18n.ts: opt.<опция> и opt.<опция>.<значение> */
export const OPTION_ORDER: Record<string, string[]> = {
  paint: ['none', 'splash'],
  denim: ['outside', 'inside'],
  leather: ['navy', 'brown'],
};

/** Все разделы сайта. В меню и каталоге показываются только те, где есть товары (CATEGORIES ниже). */
const ALL_CATEGORIES: Category[] = ['cardholder', 'keychain', 'bag', 'belt'];
export const DEFAULT_COLOR: ColorOption = { id: 'default', colorKey: 'product.color_default' };

export function findProduct(id: string): Product | undefined {
  return products.find((p) => p.id === id);
}

export const products: Product[] = [
  {
    id: 'ch-01',
    category: 'cardholder',
    name_ru: 'Denimé',
    name_uz: 'Denimé',
    name_en: 'Denimé',
    desc_ru: '• Внутренняя часть кармана выполнена из денима.\n• Открытая задняя часть дополнена кожей.',
    desc_uz: '• Cho‘ntakning ichki qismi denimdan ishlangan.\n• Ochiq orqa qismi charm bilan to‘ldirilgan.',
    desc_en: '• The inside of the pocket is made of denim.\n• The open back is finished with leather.',
    price: 777000,
    image: '/images/products/nera-denim-cardholder-studio.webp',
    gallery: ['/images/products/nera-denim-cardholder-studio.webp', '/images/products/nera-denim-cardholder-front.webp'],
    onLight: true,
    colors: [
      {
        id: 'denim-navy',
        colorKey: 'product.color_default',
        swatch: ['#4a667b', '#1f3247'],
        name: { ru: 'Деним и тёмно-синяя кожа', uz: 'Denim va to‘q ko‘k charm', en: 'Denim and navy leather' },
      },
    ],
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '48 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-03',
    category: 'cardholder',
    name_ru: 'Pinturá',
    name_uz: 'Pinturá',
    name_en: 'Pinturá',
    desc_ru: '• Двухслойная конструкция из кожи.\n• Декоративная роспись с разноцветными акцентами.',
    desc_uz: '• Ikki qatlamli charm konstruksiya.\n• Rang-barang urg‘uli bezak bo‘yoq.',
    desc_en: '• Two-layer leather construction.\n• Decorative painting with multicoloured accents.',
    price: 666000,
    image: '/images/products/paint-h-cardholder-front.webp',
    gallery: ['/images/products/paint-h-cardholder-front.webp', '/images/products/paint-h-cardholder-open.webp'],
    onLight: true,
    colors: [
      {
        id: 'cream-paint',
        colorKey: 'product.color_default',
        swatch: ['#dcd6c0', '#b23a3a', '#2f5fae'],
        name: { ru: 'Светлая кожа с росписью', uz: 'Bo‘yalgan och rangli charm', en: 'Light leather, hand-painted' },
      },
    ],
    specs: { material: 'product.material_value', dimensions: '110 × 65 × 8 mm', weight: '45 g', handmade: true },
    variant: { group: 'h', values: { paint: 'splash' } },
    featured: true,
  },
  {
    id: 'ch-05',
    category: 'cardholder',
    name_ru: 'Indigó',
    name_uz: 'Indigó',
    name_en: 'Indigó',
    desc_ru: '• Сочетание денима и натуральной кожи.\n• Контрастная отделка и аккуратная строчка.',
    desc_uz: '• Denim va tabiiy charm uyg‘unligi.\n• Kontrast pardoz va puxta chok.',
    desc_en: '• Denim combined with genuine leather.\n• Contrasting trim and neat stitching.',
    price: 777000,
    image: '/images/products/indigo-denim-cardholder-front.webp',
    gallery: ['/images/products/indigo-denim-cardholder-front.webp', '/images/products/indigo-denim-cardholder-open.webp'],
    onLight: true,
    colors: [
      {
        id: 'indigo-brown',
        colorKey: 'product.color_default',
        swatch: ['#33425a', '#3a2a24'],
        name: { ru: 'Деним индиго и тёмно-коричневая кожа', uz: 'Indigo denim va to‘q jigarrang charm', en: 'Indigo denim and dark brown leather' },
      },
    ],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_denim', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-06',
    category: 'cardholder',
    name_ru: 'Accentó',
    name_uz: 'Accentó',
    name_en: 'Accentó',
    desc_ru: '• Двухслойная конструкция из кожи.\n• Минималистичный дизайн с контрастной красной строчкой.',
    desc_uz: '• Ikki qatlamli charm konstruksiya.\n• Qizil kontrast chokli minimalistik dizayn.',
    desc_en: '• Two-layer leather construction.\n• Minimalist design with contrasting red stitching.',
    price: 555000,
    image: '/images/products/pure-h-cream-leather-cardholder-front.webp',
    gallery: ['/images/products/pure-h-cream-leather-cardholder-front.webp', '/images/products/pure-h-cream-leather-cardholder-open.webp'],
    onLight: true,
    colors: [
      {
        id: 'cream-red',
        colorKey: 'product.color_default',
        swatch: ['#ded4b6', '#b3262b'],
        name: { ru: 'Светлая кожа, красная строчка', uz: 'Och rangli charm, qizil chok', en: 'Light leather, red stitching' },
      },
    ],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '110 × 65 × 8 mm', weight: '45 g', handmade: true },
    variant: { group: 'h', values: { paint: 'none' } },
    featured: true,
  },
  {
    id: 'ch-04',
    category: 'cardholder',
    name_ru: 'Tiffaniá',
    name_uz: 'Tiffaniá',
    name_en: 'Tiffaniá',
    desc_ru: '• Однослойная конструкция из кожи.\n• Лаконичный дизайн в цвете Tiffany.',
    desc_uz: '• Bir qatlamli charm konstruksiya.\n• Tiffany rangidagi lakonik dizayn.',
    desc_en: '• Single-layer leather construction.\n• A clean, simple design in Tiffany blue.',
    price: 777777,
    image: '/images/products/firuza-turquoise-leather-cardholder-front.webp',
    gallery: ['/images/products/firuza-turquoise-leather-cardholder-front.webp', '/images/products/firuza-turquoise-leather-cardholder-open.webp'],
    onLight: true,
    colors: [
      {
        id: 'tiffany',
        colorKey: 'product.color_default',
        swatch: ['#449aa5'],
        name: { ru: 'Цвет Tiffany', uz: 'Tiffany rangi', en: 'Tiffany blue' },
      },
    ],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-09',
    category: 'cardholder',
    name_ru: 'Venitagé',
    name_uz: 'Venitagé',
    name_en: 'Venitagé',
    desc_ru: '• Однослойная конструкция из кожи.\n• Лицевая сторона сочетает натуральную кожу и деним.',
    desc_uz: '• Bir qatlamli charm konstruksiya.\n• Old tomoni tabiiy charm va denimni uyg‘unlashtiradi.',
    desc_en: '• Single-layer leather construction.\n• The front combines genuine leather and denim.',
    price: 707000,
    image: '/images/products/vintage-denim-cardholder-front.webp',
    gallery: ['/images/products/vintage-denim-cardholder-front.webp'],
    onLight: true,
    colors: [
      {
        id: 'denim-brown',
        colorKey: 'product.color_default',
        swatch: ['#52616e', '#3b2a22'],
        name: { ru: 'Выбеленный деним и коричневая кожа', uz: 'Oqartirilgan denim va jigarrang charm', en: 'Washed denim and brown leather' },
      },
    ],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_denim', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-08',
    category: 'cardholder',
    name_ru: 'Atrevidó',
    name_uz: 'Atrevidó',
    name_en: 'Atrevidó',
    desc_ru: '• Светлая кожа.\n• Контрастная красная строчка по периметру.',
    desc_uz: '• Och rangli charm.\n• Perimetr bo‘ylab qizil kontrast chok.',
    desc_en: '• Light leather.\n• Contrasting red stitching around the edge.',
    price: 666000,
    image: '/images/products/paxta-ivory-leather-cardholder-front.webp',
    gallery: ['/images/products/paxta-ivory-leather-cardholder-front.webp', '/images/products/paxta-ivory-leather-cardholder-open.webp', '/images/products/paxta-ivory-leather-cardholder-angle.webp', '/images/products/paxta-ivory-leather-cardholder-side.webp'],
    onLight: true,
    colors: [
      {
        id: 'ivory-red',
        colorKey: 'product.color_default',
        swatch: ['#cdcaa5', '#b3262b'],
        name: { ru: 'Светлая кожа, красная строчка', uz: 'Och rangli charm, qizil chok', en: 'Light leather, red stitching' },
      },
    ],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-10',
    category: 'cardholder',
    name_ru: 'Tricolór',
    name_uz: 'Tricolór',
    name_en: 'Tricolór',
    desc_ru: '• Три слоя кожи: чёрный, светлый и бирюзовый.\n• Светлая контрастная строчка и тиснение Pelta Nera.',
    desc_uz: '• Uch qatlam charm: qora, och rangli va feruza.\n• Och rangli kontrast chok va Pelta Nera bo‘rtma belgisi.',
    desc_en: '• Three layers of leather: black, cream and turquoise.\n• Light contrast stitching and an embossed Pelta Nera mark.',
    price: 666000,
    image: '/images/products/tricolor-turquoise-leather-cardholder-front.webp',
    gallery: ['/images/products/tricolor-turquoise-leather-cardholder-front.webp', '/images/products/tricolor-turquoise-leather-cardholder-open.webp'],
    onLight: true,
    colors: [
      {
        id: 'turquoise-cream-black',
        colorKey: 'product.color_default',
        swatch: ['#2a9a98', '#ddd0a4', '#141416'],
        name: { ru: 'Бирюзовая, светлая и чёрная кожа', uz: 'Feruza, och rangli va qora charm', en: 'Turquoise, cream and black leather' },
      },
    ],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-07',
    category: 'cardholder',
    name_ru: 'Principá',
    name_uz: 'Principá',
    name_en: 'Principá',
    desc_ru: '• Коричневая кожа.\n• Контрастная синяя строчка.\n• Фирменное тиснение на лицевой стороне.',
    desc_uz: '• Jigarrang charm.\n• Ko‘k kontrast chok.\n• Old tomonida brend bo‘rtma belgisi.',
    desc_en: '• Brown leather.\n• Contrasting blue stitching.\n• Signature embossing on the front.',
    price: 888000,
    image: '/images/products/principa-brown-leather-cardholder-front.webp',
    gallery: ['/images/products/principa-brown-leather-cardholder-front.webp', '/images/products/principa-brown-leather-cardholder-angle.webp'],
    onLight: true,
    colors: [
      {
        id: 'brown-blue',
        colorKey: 'product.color_default',
        swatch: ['#2d1b15', '#2f6fd0'],
        name: { ru: 'Коричневая кожа, синяя строчка', uz: 'Jigarrang charm, ko‘k chok', en: 'Brown leather, blue stitching' },
      },
    ],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
    soldOut: true,
  },
];

/** Разделы, в которых есть товары: пустые разделы не показываются в меню, каталоге и поиске Google */
export const CATEGORIES: Category[] = ALL_CATEGORIES.filter((c) => products.some((p) => p.category === c));
