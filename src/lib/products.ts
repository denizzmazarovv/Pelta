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
    name_ru: 'Кардхолдер Nera Denim',
    name_uz: 'Nera Denim kartxolderi',
    name_en: 'Nera Denim Cardholder',
    desc_ru: 'Компактный кардхолдер на шесть карт из кожи растительного дубления. Лаконичный силуэт, выполненный вручную.',
    desc_uz: 'O‘simlik bilan oshlangan charmdan oltita karta uchun ixcham kartxolder. Qo‘lda ishlangan lakonik siluet.',
    desc_en: 'A compact six-card holder in vegetable-tanned leather. A pared-back silhouette, made by hand.',
    price: 710000,
    image: '/images/products/nera-denim-cardholder-studio.webp',
    gallery: ['/images/products/nera-denim-cardholder-studio.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '48 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-09',
    category: 'cardholder',
    name_ru: 'Кардхолдер Vintage Denim',
    name_uz: 'Vintage Denim kartxolderi',
    name_en: 'Vintage Denim Cardholder',
    desc_ru: 'Кардхолдер из выбеленного денима с верхом из коричневой натуральной кожи и тиснёным знаком Pelta Nera. Синяя строчка по краю.',
    desc_uz: 'Oqartirilgan denimdan, ustki qismi jigarrang tabiiy charmdan kartxolder, bo‘rttirilgan Pelta Nera belgisi bilan. Chetida ko‘k chok.',
    desc_en: 'A cardholder in washed denim with a brown genuine leather top and an embossed Pelta Nera mark. Blue stitching along the edge.',
    // Примерная цена — поменяйте здесь и в базе (pn_products)
    price: 710000,
    image: '/images/products/vintage-denim-cardholder-front.webp',
    gallery: ['/images/products/vintage-denim-cardholder-front.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_denim', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    variant: { group: 'denim', values: { denim: 'outside' } },
    featured: true,
  },
  {
    id: 'ch-05',
    category: 'cardholder',
    name_ru: 'Кардхолдер Indigo',
    name_uz: 'Indigo kartxolderi',
    name_en: 'Indigo Cardholder',
    desc_ru: 'Кардхолдер из тёмного денима цвета индиго с верхом из тёмно-коричневой натуральной кожи. Несколько отделений для карт, декоративная строчка.',
    desc_uz: 'To‘q indigo denimdan, ustki qismi to‘q jigarrang tabiiy charmdan kartxolder. Bir nechta karta bo‘limi, bezakli chok.',
    desc_en: 'A cardholder in dark indigo denim with a top panel of dark brown genuine leather. Several card slots, decorative stitching.',
    // Примерная цена — поменяйте здесь и в базе (pn_products)
    price: 690000,
    image: '/images/products/indigo-denim-cardholder-front.webp',
    gallery: ['/images/products/indigo-denim-cardholder-front.webp', '/images/products/indigo-denim-cardholder-open.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_denim', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    variant: { group: 'denim', values: { denim: 'inside' }, hidden: true },
    featured: true,
  },
  {
    id: 'ch-03',
    category: 'cardholder',
    name_ru: 'Кардхолдер Paint H',
    name_uz: 'Paint H kartxolderi',
    name_en: 'Paint H Cardholder',
    desc_ru: 'Кардхолдер в форме буквы H из кожи растительного дубления, вручную расписанный брызгами красного, синего, белого и шоколадного. Каждый экземпляр уникален.',
    desc_uz: 'O‘simlik bilan oshlangan charmdan H harfi shaklidagi kartxolder, qizil, ko‘k, oq va shokolad rang sachratqilari bilan qo‘lda bo‘yalgan. Har bir nusxa betakror.',
    desc_en: 'An H-shaped cardholder in vegetable-tanned leather, hand-painted with splashes of red, blue, white and chocolate. No two are alike.',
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
    id: 'ch-06',
    category: 'cardholder',
    name_ru: 'Кардхолдер Pure H',
    name_uz: 'Pure H kartxolderi',
    name_en: 'Pure H Cardholder',
    desc_ru: 'Кардхолдер в форме буквы H из светлой натуральной кожи с красными торцами и строчкой. Чистая версия модели Paint H — без росписи.',
    desc_uz: 'Och rangli tabiiy charmdan H harfi shaklidagi kartxolder, qizil qirralar va chok bilan. Paint H modelining bo‘yoqsiz, toza varianti.',
    desc_en: 'An H-shaped cardholder in light genuine leather with red edges and stitching. The clean, unpainted version of the Paint H.',
    // Примерная цена — поменяйте здесь и в базе (pn_products)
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
    name_ru: 'Кардхолдер Firuza',
    name_uz: 'Firuza kartxolderi',
    name_en: 'Firuza Cardholder',
    desc_ru: 'Кардхолдер из натуральной кожи насыщенного бирюзового цвета с золотым знаком Pelta Nera. Несколько отделений для карт, ручная прострочка.',
    desc_uz: 'Tabiiy charmdan to‘q firuza rangli kartxolder, oltin rangli Pelta Nera belgisi bilan. Bir nechta karta bo‘limi, qo‘lda tikilgan.',
    desc_en: 'A cardholder in rich turquoise genuine leather with a gold Pelta Nera mark. Several card slots, hand-stitched.',
    // Примерная цена — поменяйте здесь и в базе (pn_products)
    price: 650000,
    image: '/images/products/firuza-turquoise-leather-cardholder-front.webp',
    gallery: ['/images/products/firuza-turquoise-leather-cardholder-front.webp', '/images/products/firuza-turquoise-leather-cardholder-open.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-07',
    category: 'cardholder',
    name_ru: 'Кардхолдер Nera Blu',
    name_uz: 'Nera Blu kartxolderi',
    name_en: 'Nera Blu Cardholder',
    desc_ru: 'Кардхолдер из чёрной натуральной кожи с синими торцами и строчкой и золотым знаком Pelta Nera. Несколько отделений для карт.',
    desc_uz: 'Qora tabiiy charmdan kartxolder, ko‘k qirralar va chok, oltin rangli Pelta Nera belgisi bilan. Bir nechta karta bo‘limi.',
    desc_en: 'A black genuine leather cardholder with blue edges and stitching and a gold Pelta Nera mark. Several card slots.',
    // Примерная цена — поменяйте здесь и в базе (pn_products)
    price: 690000,
    image: '/images/products/nera-blu-black-leather-cardholder-front.webp',
    gallery: ['/images/products/nera-blu-black-leather-cardholder-front.webp', '/images/products/nera-blu-black-leather-cardholder-angle.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
  {
    id: 'ch-08',
    category: 'cardholder',
    name_ru: 'Кардхолдер Paxta',
    name_uz: 'Paxta kartxolderi',
    name_en: 'Paxta Cardholder',
    desc_ru: 'Кардхолдер из светлой натуральной кожи цвета хлопка с красной ручной строчкой и красными торцами. Несколько отделений для карт.',
    desc_uz: 'Paxta rangidagi och tabiiy charmdan kartxolder, qizil qo‘lda tikilgan chok va qizil qirralar bilan. Bir nechta karta bo‘limi.',
    desc_en: 'A cardholder in cotton-white genuine leather with red hand stitching and red edges. Several card slots.',
    // Примерная цена — поменяйте здесь и в базе (pn_products)
    price: 650000,
    image: '/images/products/paxta-ivory-leather-cardholder-front.webp',
    gallery: ['/images/products/paxta-ivory-leather-cardholder-front.webp', '/images/products/paxta-ivory-leather-cardholder-angle.webp', '/images/products/paxta-ivory-leather-cardholder-side.webp'],
    onLight: true,
    colors: [DEFAULT_COLOR],
    // Размеры и вес примерные — уточните
    specs: { material: 'product.material_value', dimensions: '105 × 75 × 8 mm', weight: '45 g', handmade: true },
    featured: true,
  },
];

/** Разделы, в которых есть товары: пустые разделы не показываются в меню, каталоге и поиске Google */
export const CATEGORIES: Category[] = ALL_CATEGORIES.filter((c) => products.some((p) => p.category === c));
