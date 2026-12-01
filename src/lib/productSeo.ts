import type { Lang } from './i18n';

/**
 * Поисковые заголовки, описания и подписи к фото (ALT) для каждого товара.
 *
 * title — заголовок в Google (до ~60 символов, без повторов между товарами).
 * description — описание в Google (до ~155 символов). Цена добавляется сама, если помещается.
 * alts — подпись к каждому фото по порядку gallery в products.ts: что именно на фото.
 *
 * Новый товар без записи здесь получит заголовок и описание из своих name_/desc_ автоматически.
 * Пишите только правду о товаре: материал, назначение, размеры — как в products.ts.
 */
export type ProductSeoText = { title: string; description: string; alts?: string[] };

export const PRODUCT_SEO: Record<string, Partial<Record<Lang, ProductSeoText>>> = {
  'ch-01': {
    ru: {
      title: 'Кардхолдер Nera Denim ручной работы — Pelta Nera',
      description:
        'Кардхолдер Nera Denim на шесть карт от Pelta Nera: компактный кожаный аксессуар ручной работы и удобный подарок. Ташкент, доставка по Узбекистану.',
      alts: [
        'Два кардхолдера Nera Denim в подарочной коробке Pelta Nera',
        'Кардхолдер Nera Denim, вид спереди',
        'Кардхолдер Nera Denim сбоку: отделения для карт',
      ],
    },
    uz: {
      title: 'Nera Denim kartxolderi, qo‘lda ishlangan — Pelta Nera',
      description:
        'Oltita karta uchun Nera Denim kartxolderi: qo‘lda ishlangan ixcham charm aksessuar va sovg‘a. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: [
        'Pelta Nera sovg‘a qutisidagi ikkita Nera Denim kartxolderi',
        'Nera Denim kartxolderi, old tomondan',
        'Nera Denim kartxolderi yon tomondan: karta bo‘limlari',
      ],
    },
    en: {
      title: 'Nera Denim Cardholder, Handmade — Pelta Nera',
      description:
        'The Nera Denim six-card holder by Pelta Nera: a compact handmade leather accessory and a thoughtful gift. Tashkent, delivery across Uzbekistan.',
      alts: [
        'Two Nera Denim cardholders in a Pelta Nera gift box',
        'Nera Denim cardholder, front view',
        'Nera Denim cardholder, side view of the card slots',
      ],
    },
  },
  'ch-02': {
    ru: {
      title: 'Кардхолдер Pelta из натуральной кожи — Pelta Nera',
      description:
        'Минималистичный кардхолдер Pelta из кожи растительного дубления с отделением для купюр. Ручная работа, Ташкент, доставка по Узбекистану.',
    },
    uz: {
      title: 'Pelta kartxolderi, tabiiy charm — Pelta Nera',
      description:
        'Banknot bo‘limli minimalistik Pelta kartxolderi, o‘simlik bilan oshlangan charmdan. Qo‘l mehnati, Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
    },
    en: {
      title: 'Pelta Leather Cardholder with Note Pocket — Pelta Nera',
      description:
        'A minimal vegetable-tanned leather cardholder with a note compartment, handmade by Pelta Nera in Tashkent. Delivery across Uzbekistan.',
    },
  },
  'ch-03': {
    ru: {
      title: 'Кардхолдер Paint H с ручной росписью — Pelta Nera',
      description:
        'Кардхолдер Paint H в форме буквы H из натуральной кожи, вручную расписанный брызгами краски. Каждый экземпляр уникален. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Paint H в форме буквы H, расписанный брызгами красной, синей, белой и коричневой краски'],
    },
    uz: {
      title: 'Paint H kartxolderi, qo‘lda bo‘yalgan — Pelta Nera',
      description:
        'H harfi shaklidagi tabiiy charm Paint H kartxolderi, qo‘lda bo‘yalgan. Har bir nusxa betakror. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Qizil, ko‘k, oq va jigarrang bo‘yoq sachratqilari bilan bo‘yalgan H shaklidagi Paint H kartxolderi'],
    },
    en: {
      title: 'Paint H Hand-Painted Leather Cardholder — Pelta Nera',
      description:
        'An H-shaped genuine leather cardholder, hand-painted with splashes of colour. Every piece is one of a kind. Tashkent, delivery across Uzbekistan.',
      alts: ['H-shaped Paint H cardholder hand-painted with red, blue, white and brown splashes'],
    },
  },
  'ch-04': {
    ru: {
      title: 'Бирюзовый кардхолдер Firuza из натуральной кожи — Pelta Nera',
      description:
        'Бирюзовый кардхолдер Firuza из натуральной кожи с золотым знаком Pelta Nera и ручной прострочкой. Ташкент, доставка по Узбекистану.',
      alts: ['Бирюзовый кожаный кардхолдер Firuza с золотым знаком, вид спереди', 'Кардхолдер Firuza сбоку: отделения для карт'],
    },
    uz: {
      title: 'Firuza kartxolderi, tabiiy charm — Pelta Nera',
      description:
        'Oltin rangli Pelta Nera belgisi bilan firuza rangli tabiiy charm kartxolder, qo‘lda tikilgan. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Oltin belgili firuza rangli charm Firuza kartxolderi, old tomondan', 'Firuza kartxolderi yon tomondan: karta bo‘limlari'],
    },
    en: {
      title: 'Firuza Turquoise Leather Cardholder — Pelta Nera',
      description:
        'A turquoise genuine leather cardholder with a gold Pelta Nera mark and hand stitching. Tashkent, delivery across Uzbekistan.',
      alts: ['Turquoise leather Firuza cardholder with a gold mark, front view', 'Firuza cardholder, side view of the card slots'],
    },
  },
  'ch-05': {
    ru: {
      title: 'Кардхолдер Indigo из денима и кожи — Pelta Nera',
      description:
        'Кардхолдер Indigo из тёмного денима и коричневой натуральной кожи: компактный аксессуар для карт. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Indigo из тёмного денима с коричневым кожаным верхом, вид спереди', 'Кардхолдер Indigo сбоку: отделения для карт'],
    },
    uz: {
      title: 'Indigo kartxolderi, denim va charm — Pelta Nera',
      description:
        'To‘q indigo denim va jigarrang tabiiy charmdan Indigo kartxolderi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['To‘q denim va jigarrang charmdan Indigo kartxolderi, old tomondan', 'Indigo kartxolderi yon tomondan: karta bo‘limlari'],
    },
    en: {
      title: 'Indigo Denim and Leather Cardholder — Pelta Nera',
      description:
        'The Indigo cardholder in dark denim and brown genuine leather: a compact card holder. Tashkent, delivery across Uzbekistan.',
      alts: ['Indigo cardholder in dark denim with a brown leather top, front view', 'Indigo cardholder, side view of the card slots'],
    },
  },
  'ch-06': {
    ru: {
      title: 'Кардхолдер Pure H из светлой кожи — Pelta Nera',
      description:
        'Кардхолдер Pure H в форме буквы H из светлой натуральной кожи с красными торцами. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Pure H в форме буквы H из светлой кожи с красной строчкой', 'Кардхолдер Pure H сбоку'],
    },
    uz: {
      title: 'Pure H kartxolderi, och rangli charm — Pelta Nera',
      description:
        'Qizil qirrali, och rangli tabiiy charmdan H shaklidagi Pure H kartxolderi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Qizil chokli och rangli charmdan H shaklidagi Pure H kartxolderi', 'Pure H kartxolderi yon tomondan'],
    },
    en: {
      title: 'Pure H Light Leather Cardholder — Pelta Nera',
      description:
        'The H-shaped Pure H cardholder in light genuine leather with red edges. Tashkent, delivery across Uzbekistan.',
      alts: ['H-shaped Pure H cardholder in light leather with red stitching', 'Pure H cardholder, side view'],
    },
  },
  'ch-07': {
    ru: {
      title: 'Чёрный кожаный кардхолдер Nera Blu — Pelta Nera',
      description:
        'Чёрный кардхолдер Nera Blu из натуральной кожи с синей строчкой и золотым знаком Pelta Nera. Ташкент, доставка по Узбекистану.',
      alts: ['Чёрный кожаный кардхолдер Nera Blu с синей строчкой и золотым знаком', 'Кардхолдер Nera Blu сбоку: синий торец'],
    },
    uz: {
      title: 'Nera Blu qora charm kartxolderi — Pelta Nera',
      description:
        'Ko‘k chokli va oltin belgili qora tabiiy charm Nera Blu kartxolderi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Ko‘k chokli va oltin belgili qora charm Nera Blu kartxolderi', 'Nera Blu kartxolderi yon tomondan: ko‘k qirra'],
    },
    en: {
      title: 'Nera Blu Black Leather Cardholder — Pelta Nera',
      description:
        'A black genuine leather cardholder with blue stitching and a gold Pelta Nera mark. Tashkent, delivery across Uzbekistan.',
      alts: ['Black leather Nera Blu cardholder with blue stitching and a gold mark', 'Nera Blu cardholder, side view of the blue edge'],
    },
  },
  'ch-08': {
    ru: {
      title: 'Кардхолдер Paxta из светлой кожи — Pelta Nera',
      description:
        'Кардхолдер Paxta из светлой натуральной кожи с красной ручной строчкой — подарок из кожи. Ташкент, доставка по Узбекистану.',
      alts: [
        'Кардхолдер Paxta из светлой кожи с красной строчкой, вид спереди',
        'Кардхолдер Paxta сбоку: отделения для карт',
        'Кардхолдер Paxta, красный торец и строчка крупным планом',
      ],
    },
    uz: {
      title: 'Paxta kartxolderi, och rangli charm — Pelta Nera',
      description:
        'Qizil qo‘lda tikilgan chokli och rangli tabiiy charm Paxta kartxolderi — charm sovg‘a. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: [
        'Qizil chokli och rangli charm Paxta kartxolderi, old tomondan',
        'Paxta kartxolderi yon tomondan: karta bo‘limlari',
        'Paxta kartxolderi: qizil qirra va chok yaqindan',
      ],
    },
    en: {
      title: 'Paxta Ivory Leather Cardholder — Pelta Nera',
      description:
        'An ivory genuine leather cardholder with red hand stitching, a lasting leather gift. Tashkent, delivery across Uzbekistan.',
      alts: [
        'Ivory leather Paxta cardholder with red stitching, front view',
        'Paxta cardholder, side view of the card slots',
        'Paxta cardholder, close-up of the red edge and stitching',
      ],
    },
  },
  'ch-09': {
    ru: {
      title: 'Кардхолдер Vintage Denim из денима и кожи — Pelta Nera',
      description:
        'Кардхолдер Vintage Denim: выбеленный деним, коричневая натуральная кожа и тиснёный знак Pelta Nera. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Vintage Denim из выбеленного денима с коричневым кожаным верхом и тиснёным знаком'],
    },
    uz: {
      title: 'Vintage Denim kartxolderi, denim va charm — Pelta Nera',
      description:
        'Oqartirilgan denim, jigarrang tabiiy charm va bo‘rttirilgan Pelta Nera belgisi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Oqartirilgan denim va jigarrang charmdan, bo‘rttirilgan belgili Vintage Denim kartxolderi'],
    },
    en: {
      title: 'Vintage Denim and Leather Cardholder — Pelta Nera',
      description:
        'Washed denim, brown genuine leather and an embossed Pelta Nera mark. Tashkent, delivery across Uzbekistan.',
      alts: ['Vintage Denim cardholder in washed denim with a brown leather top and an embossed mark'],
    },
  },
  'kc-01': {
    ru: {
      title: 'Кожаный брелок для ключей Nera — Pelta Nera',
      description:
        'Брелок для ключей Nera из кожи растительного дубления, ручная работа. Небольшой кожаный аксессуар и подарок. Ташкент, доставка по Узбекистану.',
    },
    uz: {
      title: 'Nera charm kalit breloki — Pelta Nera',
      description:
        'O‘simlik bilan oshlangan charmdan qo‘lda ishlangan Nera kalit breloki: kichik charm aksessuar va sovg‘a. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
    },
    en: {
      title: 'Nera Leather Key Chain, Handmade — Pelta Nera',
      description:
        'The Nera key chain in vegetable-tanned leather, made by hand: a small leather accessory and a gift. Tashkent, delivery across Uzbekistan.',
    },
  },
  'bag-01': {
    ru: {
      title: 'Кожаная сумка через плечо Tashkent — Pelta Nera',
      description:
        'Городская сумка через плечо Tashkent из кожи растительного дубления, ручная работа. Со временем кожа приобретает патину. Доставка по Узбекистану.',
    },
    uz: {
      title: 'Tashkent charm yelka sumkasi — Pelta Nera',
      description:
        'O‘simlik bilan oshlangan charmdan qo‘lda ishlangan Tashkent shahar yelka sumkasi; vaqt o‘tib patina kasb etadi. O‘zbekiston bo‘ylab yetkazib berish.',
    },
    en: {
      title: 'Tashkent Leather Shoulder Bag, Handmade — Pelta Nera',
      description:
        'A handmade city shoulder bag in vegetable-tanned leather that develops a rich patina over time. By Pelta Nera, delivery across Uzbekistan.',
    },
  },
  'bag-02': {
    ru: {
      title: 'Кожаный портфель Amir для документов — Pelta Nera',
      description:
        'Вместительный портфель Amir для документов из натуральной кожи. Структурный силуэт, ручная работа. Ташкент, доставка по Узбекистану.',
    },
    uz: {
      title: 'Amir charm portfeli hujjatlar uchun — Pelta Nera',
      description:
        'Hujjatlar uchun tabiiy charmdan keng Amir portfeli: qat’iy siluet, qo‘l mehnati. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
    },
    en: {
      title: 'Amir Leather Portfolio for Documents — Pelta Nera',
      description:
        'The Amir portfolio in genuine leather: a generous, structured case for documents, made by hand. Tashkent, delivery across Uzbekistan.',
    },
  },
  'belt-01': {
    ru: {
      title: 'Кожаный ремень Classic — Pelta Nera, Ташкент',
      description:
        'Классический ремень Classic из плотной натуральной кожи с лаконичной пряжкой. Купить кожаный ремень в Ташкенте, доставка по Узбекистану.',
    },
    uz: {
      title: 'Classic charm kamari — Pelta Nera, Toshkent',
      description:
        'Zich tabiiy charmdan ixcham to‘qali klassik Classic kamari. Toshkentda charm kamar, O‘zbekiston bo‘ylab yetkazib berish.',
    },
    en: {
      title: 'Classic Leather Belt — Pelta Nera, Tashkent',
      description:
        'A classic belt in firm genuine leather with an understated buckle. Order in Tashkent with delivery across Uzbekistan.',
    },
  },
  'belt-02': {
    ru: {
      title: 'Кожаный ремень Heritage с ручной прострочкой — Pelta Nera',
      description:
        'Ремень Heritage из натуральной кожи с фигурной пряжкой и ручной прострочкой. Ташкент, доставка по Узбекистану.',
    },
    uz: {
      title: 'Heritage charm kamari, qo‘lda tikilgan — Pelta Nera',
      description:
        'Shakldor to‘qali, qo‘lda tikilgan tabiiy charm Heritage kamari. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
    },
    en: {
      title: 'Heritage Hand-Stitched Leather Belt — Pelta Nera',
      description:
        'The Heritage belt in genuine leather with a sculpted buckle and hand stitching. Tashkent, delivery across Uzbekistan.',
    },
  },
};
