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
      title: 'Кардхолдер Denimé ручной работы — Pelta Nera',
      description:
        'Кардхолдер Denimé на шесть карт от Pelta Nera: компактный кожаный аксессуар ручной работы и удобный подарок. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Denimé из денима с тёмно-синим кожаным верхом, вид спереди'],
    },
    uz: {
      title: 'Denimé kartxolderi, qo‘lda ishlangan — Pelta Nera',
      description:
        'Oltita karta uchun Denimé kartxolderi: qo‘lda ishlangan ixcham charm aksessuar va sovg‘a. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Denim va to‘q ko‘k charm ustli Denimé kartxolderi, old tomondan'],
    },
    en: {
      title: 'Denimé Cardholder, Handmade — Pelta Nera',
      description:
        'The Denimé six-card holder by Pelta Nera: a compact handmade leather accessory and a thoughtful gift. Tashkent, delivery across Uzbekistan.',
      alts: ['Denimé cardholder in denim with a dark blue leather top, front view'],
    },
  },
  'ch-03': {
    ru: {
      title: 'Кардхолдер Pinturá с ручной росписью — Pelta Nera',
      description:
        'Кардхолдер Pinturá в форме буквы H из натуральной кожи, вручную расписанный брызгами краски. Каждый экземпляр уникален. Ташкент, доставка по Узбекистану.',
      alts: [
        'Кардхолдер Pinturá в форме буквы H, расписанный брызгами красной, синей, белой и коричневой краски',
        'Кардхолдер Pinturá: открытый кармашек с тёмно-синей подкладкой и красная строчка',
      ],
    },
    uz: {
      title: 'Pinturá kartxolderi, qo‘lda bo‘yalgan — Pelta Nera',
      description:
        'H harfi shaklidagi tabiiy charm Pinturá kartxolderi, qo‘lda bo‘yalgan. Har bir nusxa betakror. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: [
        'Qizil, ko‘k, oq va jigarrang bo‘yoq sachratqilari bilan bo‘yalgan H shaklidagi Pinturá kartxolderi',
        'Pinturá kartxolderi: to‘q ko‘k astarli ochiq cho‘ntak va qizil chok',
      ],
    },
    en: {
      title: 'Pinturá Hand-Painted Leather Cardholder — Pelta Nera',
      description:
        'An H-shaped genuine leather cardholder, hand-painted with splashes of colour. Every piece is one of a kind. Tashkent, delivery across Uzbekistan.',
      alts: [
        'H-shaped Pinturá cardholder hand-painted with red, blue, white and brown splashes',
        'Pinturá cardholder: open pocket with a navy lining and red stitching',
      ],
    },
  },
  'ch-04': {
    ru: {
      title: 'Бирюзовый кардхолдер Tiffaniá из натуральной кожи — Pelta Nera',
      description:
        'Бирюзовый кардхолдер Tiffaniá из натуральной кожи с золотым знаком Pelta Nera и ручной прострочкой. Ташкент, доставка по Узбекистану.',
      alts: ['Бирюзовый кожаный кардхолдер Tiffaniá с золотым знаком, вид спереди', 'Кардхолдер Tiffaniá сверху: отделения для карт'],
    },
    uz: {
      title: 'Tiffaniá kartxolderi, tabiiy charm — Pelta Nera',
      description:
        'Oltin rangli Pelta Nera belgisi bilan firuza rangli tabiiy charm kartxolder, qo‘lda tikilgan. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Oltin belgili firuza rangli charm Tiffaniá kartxolderi, old tomondan', 'Tiffaniá kartxolderi yuqoridan: karta bo‘limlari'],
    },
    en: {
      title: 'Tiffaniá Turquoise Leather Cardholder — Pelta Nera',
      description:
        'A turquoise genuine leather cardholder with a gold Pelta Nera mark and hand stitching. Tashkent, delivery across Uzbekistan.',
      alts: ['Turquoise leather Tiffaniá cardholder with a gold mark, front view', 'Tiffaniá cardholder, top view of the card slots'],
    },
  },
  'ch-05': {
    ru: {
      title: 'Кардхолдер Indigó из денима и кожи — Pelta Nera',
      description:
        'Кардхолдер Indigó из тёмного денима и коричневой натуральной кожи: компактный аксессуар для карт. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Indigó из тёмного денима с коричневым кожаным верхом, вид спереди', 'Кардхолдер Indigó сверху: отделения для карт'],
    },
    uz: {
      title: 'Indigó kartxolderi, denim va charm — Pelta Nera',
      description:
        'To‘q indigo denim va jigarrang tabiiy charmdan Indigó kartxolderi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['To‘q denim va jigarrang charmdan Indigó kartxolderi, old tomondan', 'Indigó kartxolderi yuqoridan: karta bo‘limlari'],
    },
    en: {
      title: 'Indigó Denim and Leather Cardholder — Pelta Nera',
      description:
        'The Indigó cardholder in dark denim and brown genuine leather: a compact card holder. Tashkent, delivery across Uzbekistan.',
      alts: ['Indigó cardholder in dark denim with a brown leather top, front view', 'Indigó cardholder, top view of the card slots'],
    },
  },
  'ch-06': {
    ru: {
      title: 'Кардхолдер Accentó из светлой кожи — Pelta Nera',
      description:
        'Кардхолдер Accentó в форме буквы H из светлой натуральной кожи с красными торцами. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Accentó в форме буквы H из светлой кожи с красной строчкой', 'Кардхолдер Accentó с раскрытым карманом'],
    },
    uz: {
      title: 'Accentó kartxolderi, och rangli charm — Pelta Nera',
      description:
        'Qizil qirrali, och rangli tabiiy charmdan H shaklidagi Accentó kartxolderi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Qizil chokli och rangli charmdan H shaklidagi Accentó kartxolderi', 'Ochiq cho‘ntakli Accentó kartxolderi'],
    },
    en: {
      title: 'Accentó Light Leather Cardholder — Pelta Nera',
      description:
        'The H-shaped Accentó cardholder in light genuine leather with red edges. Tashkent, delivery across Uzbekistan.',
      alts: ['H-shaped Accentó cardholder in light leather with red stitching', 'Accentó cardholder with the pocket open'],
    },
  },
  'ch-07': {
    ru: {
      title: 'Коричневый кожаный кардхолдер Principá — Pelta Nera',
      description:
        'Кардхолдер Principá из коричневой натуральной кожи с синей строчкой и фирменным тиснением. Ташкент, доставка по Узбекистану.',
      alts: ['Коричневый кожаный кардхолдер Principá с синей строчкой и тиснёным знаком', 'Кардхолдер Principá крупным планом: синий торец и строчка'],
    },
    uz: {
      title: 'Principá jigarrang charm kartxolderi — Pelta Nera',
      description:
        'Ko‘k chokli va brend bo‘rtma belgili jigarrang tabiiy charm Principá kartxolderi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Ko‘k chokli va bo‘rtma belgili jigarrang charm Principá kartxolderi', 'Principá kartxolderi yaqindan: ko‘k qirra va chok'],
    },
    en: {
      title: 'Principá Brown Leather Cardholder — Pelta Nera',
      description:
        'A brown genuine leather cardholder with blue stitching and signature embossing. Tashkent, delivery across Uzbekistan.',
      alts: ['Brown leather Principá cardholder with blue stitching and an embossed mark', 'Principá cardholder close-up of the blue edge and stitching'],
    },
  },
  'ch-08': {
    ru: {
      title: 'Кардхолдер Atrevidó из светлой кожи — Pelta Nera',
      description:
        'Кардхолдер Atrevidó из светлой натуральной кожи с красной ручной строчкой — подарок из кожи. Ташкент, доставка по Узбекистану.',
      alts: [
        'Кардхолдер Atrevidó из светлой кожи с красной строчкой, вид спереди',
        'Кардхолдер Atrevidó сбоку: отделения для карт',
        'Кардхолдер Atrevidó, красный торец и строчка крупным планом',
      ],
    },
    uz: {
      title: 'Atrevidó kartxolderi, och rangli charm — Pelta Nera',
      description:
        'Qizil qo‘lda tikilgan chokli och rangli tabiiy charm Atrevidó kartxolderi — charm sovg‘a. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: [
        'Qizil chokli och rangli charm Atrevidó kartxolderi, old tomondan',
        'Atrevidó kartxolderi yon tomondan: karta bo‘limlari',
        'Atrevidó kartxolderi: qizil qirra va chok yaqindan',
      ],
    },
    en: {
      title: 'Atrevidó Ivory Leather Cardholder — Pelta Nera',
      description:
        'An ivory genuine leather cardholder with red hand stitching, a lasting leather gift. Tashkent, delivery across Uzbekistan.',
      alts: [
        'Ivory leather Atrevidó cardholder with red stitching, front view',
        'Atrevidó cardholder, side view of the card slots',
        'Atrevidó cardholder, close-up of the red edge and stitching',
      ],
    },
  },
  'ch-09': {
    ru: {
      title: 'Кардхолдер Venitagé из денима и кожи — Pelta Nera',
      description:
        'Кардхолдер Venitagé: выбеленный деним, коричневая натуральная кожа и тиснёный знак Pelta Nera. Ташкент, доставка по Узбекистану.',
      alts: ['Кардхолдер Venitagé из выбеленного денима с коричневым кожаным верхом и тиснёным знаком'],
    },
    uz: {
      title: 'Venitagé kartxolderi, denim va charm — Pelta Nera',
      description:
        'Oqartirilgan denim, jigarrang tabiiy charm va bo‘rttirilgan Pelta Nera belgisi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: ['Oqartirilgan denim va jigarrang charmdan, bo‘rttirilgan belgili Venitagé kartxolderi'],
    },
    en: {
      title: 'Venitagé and Leather Cardholder — Pelta Nera',
      description:
        'Washed denim, brown genuine leather and an embossed Pelta Nera mark. Tashkent, delivery across Uzbekistan.',
      alts: ['Venitagé cardholder in washed denim with a brown leather top and an embossed mark'],
    },
  },
  'ch-10': {
    ru: {
      title: 'Кардхолдер Tricolór из бирюзовой кожи — Pelta Nera',
      description:
        'Кардхолдер Tricolór ручной работы: три слоя натуральной кожи — чёрный, светлый и бирюзовый, тиснение Pelta Nera. Ташкент, доставка по Узбекистану.',
      alts: [
        'Кардхолдер Tricolór из бирюзовой, светлой и чёрной кожи с тиснением Pelta Nera, вид спереди',
        'Кардхолдер Tricolór открыт: отделения для карт',
      ],
    },
    uz: {
      title: 'Tricolór kartxolderi, feruza charm — Pelta Nera',
      description:
        'Qo‘lda ishlangan Tricolór kartxolderi: uch qatlam tabiiy charm — qora, och rangli va feruza, Pelta Nera bo‘rtma belgisi. Toshkent, O‘zbekiston bo‘ylab yetkazib berish.',
      alts: [
        'Feruza, och rangli va qora charmdan Pelta Nera belgili Tricolór kartxolderi, old tomondan',
        'Tricolór kartxolderi ochiq: karta bo‘limlari',
      ],
    },
    en: {
      title: 'Tricolór Turquoise Leather Cardholder — Pelta Nera',
      description:
        'A handmade Tricolór cardholder: three layers of genuine leather in black, cream and turquoise with an embossed Pelta Nera mark. Tashkent, delivery across Uzbekistan.',
      alts: [
        'Tricolór cardholder in turquoise, cream and black leather with an embossed Pelta Nera mark, front view',
        'Tricolór cardholder open, showing the card slots',
      ],
    },
  },
};
