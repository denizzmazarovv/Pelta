export type Category = 'cardholder' | 'keychain' | 'bag' | 'belt' | 'exclusive';

export type Spec = {
  material: string;
  dimensions: string;
  weight: string;
  handmade: boolean;
};

export type ColorOption = { id: string; colorKey: string };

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
    name_ru: 'Кардхолдер Denimé',
    name_uz: 'Denimé kartxolderi',
    name_en: 'Denimé Cardholder',
    desc_ru: '• Внутренняя часть кармана выполнена из денима.\n• Открытая задняя часть дополнена кожей.',
    desc_uz: '• Cho‘ntakning ichki qismi denimdan ishlangan.\n• Ochiq orqa qismi charm bilan to‘ldirilgan.',
    desc_en: '• The inside of the pocket is made of denim.\n• The open back is finished with leather.',
    price: 777000,
    image: '/images/products/nera-denim-cardholder-studio.webp',
    gallery: ['/images/products/nera-denim-cardholder-studio.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '48 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-03',
    category: 'cardholder',
    name_ru: 'Кардхолдер Pinturá',
    name_uz: 'Pinturá kartxolderi',
    name_en: 'Pinturá Cardholder',
    desc_ru: '• Двухслойная конструкция из кожи.\n• Декоративная роспись с разноцветными акцентами.',
    desc_uz: '• Ikki qatlamli charm konstruksiya.\n• Rang-barang urg‘uli bezak bo‘yoq.',
    desc_en: '• Two-layer leather construction.\n• Decorative painting with multicoloured accents.',
    price: 666000,
    image: '/images/products/paint-h-cardholder.webp',
    gallery: ['/images/products/paint-h-cardholder.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    specs: { material: 'product.material_value', dimensions: '110 × 65 × 8 mm', weight: '45 g', handmade: true },
    variant: { group: 'h', values: { paint: 'splash' } },
    featured: true,
  },
  {
    id: 'ch-05',
    category: 'cardholder',
    name_ru: 'Кардхолдер Indigó',
    name_uz: 'Indigó kartxolderi',
    name_en: 'Indigó Cardholder',
    desc_ru: '• Сочетание денима и натуральной кожи.\n• Контрастная отделка и аккуратная строчка.',
    desc_uz: '• Denim va tabiiy charm uyg‘unligi.\n• Kontrast pardoz va puxta chok.',
    desc_en: '• Denim combined with genuine leather.\n• Contrasting trim and neat stitching.',
    price: 777000,
    image: '/images/products/indigo-denim-cardholder-front.webp',
    gallery: ['/images/products/indigo-denim-cardholder-front.webp', '/images/products/indigo-denim-cardholder-open.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_denim', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-06',
    category: 'cardholder',
    name_ru: 'Кардхолдер Accentó',
    name_uz: 'Accentó kartxolderi',
    name_en: 'Accentó Cardholder',
    desc_ru: '• Двухслойная конструкция из кожи.\n• Минималистичный дизайн с контрастной красной строчкой.',
    desc_uz: '• Ikki qatlamli charm konstruksiya.\n• Qizil kontrast chokli minimalistik dizayn.',
    desc_en: '• Two-layer leather construction.\n• Minimalist design with contrasting red stitching.',
    price: 555000,
    image: '/images/products/pure-h-cream-leather-cardholder-front.webp',
    gallery: ['/images/products/pure-h-cream-leather-cardholder-front.webp', '/images/products/pure-h-cream-leather-cardholder-open.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '110 × 65 × 8 mm', weight: '45 g', handmade: true },
    variant: { group: 'h', values: { paint: 'none' } },
    featured: true,
  },
  {
    id: 'ch-04',
    category: 'cardholder',
    name_ru: 'Кардхолдер Tiffaniá',
    name_uz: 'Tiffaniá kartxolderi',
    name_en: 'Tiffaniá Cardholder',
    desc_ru: '• Однослойная конструкция из кожи.\n• Лаконичный дизайн в цвете Tiffany.',
    desc_uz: '• Bir qatlamli charm konstruksiya.\n• Tiffany rangidagi lakonik dizayn.',
    desc_en: '• Single-layer leather construction.\n• A clean, simple design in Tiffany blue.',
    price: 777777,
    image: '/images/products/firuza-turquoise-leather-cardholder-front.webp',
    gallery: ['/images/products/firuza-turquoise-leather-cardholder-front.webp', '/images/products/firuza-turquoise-leather-cardholder-open.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-09',
    category: 'cardholder',
    name_ru: 'Кардхолдер Venitagé',
    name_uz: 'Venitagé kartxolderi',
    name_en: 'Venitagé Cardholder',
    desc_ru: '• Однослойная конструкция из кожи.\n• Лицевая сторона сочетает натуральную кожу и деним.',
    desc_uz: '• Bir qatlamli charm konstruksiya.\n• Old tomoni tabiiy charm va denimni uyg‘unlashtiradi.',
    desc_en: '• Single-layer leather construction.\n• The front combines genuine leather and denim.',
    price: 707000,
    image: '/images/products/vintage-denim-cardholder-front.webp',
    gallery: ['/images/products/vintage-denim-cardholder-front.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_denim', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-08',
    category: 'cardholder',
    name_ru: 'Кардхолдер Atrevidó',
    name_uz: 'Atrevidó kartxolderi',
    name_en: 'Atrevidó Cardholder',
    desc_ru: '• Светлая кожа.\n• Контрастная красная строчка по периметру.',
    desc_uz: '• Och rangli charm.\n• Perimetr bo‘ylab qizil kontrast chok.',
    desc_en: '• Light leather.\n• Contrasting red stitching around the edge.',
    price: 666000,
    image: '/images/products/paxta-ivory-leather-cardholder-front.webp',
    gallery: ['/images/products/paxta-ivory-leather-cardholder-front.webp', '/images/products/paxta-ivory-leather-cardholder-angle.webp', '/images/products/paxta-ivory-leather-cardholder-side.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-07',
    category: 'cardholder',
    name_ru: 'Кардхолдер Principá',
    name_uz: 'Principá kartxolderi',
    name_en: 'Principá Cardholder',
    desc_ru: '• Коричневая кожа.\n• Контрастная синяя строчка.\n• Фирменное тиснение на лицевой стороне.',
    desc_uz: '• Jigarrang charm.\n• Ko‘k kontrast chok.\n• Old tomonida brend bo‘rtma belgisi.',
    desc_en: '• Brown leather.\n• Contrasting blue stitching.\n• Signature embossing on the front.',
    price: 888000,
    image: '/images/products/principa-brown-leather-cardholder-front.webp',
    gallery: ['/images/products/principa-brown-leather-cardholder-front.webp', '/images/products/principa-brown-leather-cardholder-angle.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
];

/** Разделы, в которых есть товары: пустые разделы не показываются в меню, каталоге и поиске Google */
export const CATEGORIES: Category[] = ALL_CATEGORIES.filter((c) => products.some((p) => p.category === c));
