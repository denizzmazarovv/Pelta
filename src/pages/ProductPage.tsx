import { useEffect, useRef, useState, ReactNode } from 'react';
import { useLang } from '../context/LangContext';
import { colorName, swatchBackground } from '../lib/products';
import { Lightbox } from '../components/Lightbox';
import { FadeImg } from '../components/FadeImg';
import { useCart } from '../context/CartContext';
import { useCatalog } from '../context/CatalogContext';
import { Price } from '../components/Price';
import { href } from '../lib/router';
import { CONTACTS } from '../lib/config';
import { ProductCard } from '../components/ProductCard';
import { useHeaderHidden } from '../lib/useHeaderHidden';
import { altFor, PAGE_SIZES, srcSetFor } from '../lib/images';
import { isListed, optionsOf, pick, siblings } from '../lib/variants';
import { navigate } from '../lib/router';


function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-8 lg:mt-5">
      <h2 className="font-mono text-[17px] text-ink/85">{title}</h2>
      <div className="pl-[14px] mt-1 font-mono text-[13px] text-ink/70 leading-[1.7]">{children}</div>
    </div>
  );
}

/**
 * Характеристика: при наведении (компьютер) приоткрывается, по нажатию — закрепляется открытой,
 * пока не нажмут ещё раз или не уйдут со страницы товара.
 */
function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const open = pinned || hover;
  const ref = useRef<HTMLDivElement>(null);
  // Раскрыли — показываем целиком, если панель невысокая
  useEffect(() => {
    if (open) setTimeout(() => ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 320);
  }, [open]);
  return (
    <div
      ref={ref}
      className="mt-6 lg:mt-4"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(false)}
    >
      <button
        type="button"
        onClick={() => {
          // Закреплённую — открепить и закрыть (даже если курсор ещё над ней)
          if (pinned) {
            setPinned(false);
            setHover(false);
          } else setPinned(true);
        }}
        aria-expanded={open}
        className="flex items-center gap-2 font-mono text-[15px] text-ink/85"
      >
        {title}
        <svg
          width="8"
          height="8"
          viewBox="0 0 8 8"
          aria-hidden="true"
          className={`transition-transform duration-300 ${open ? 'rotate-90' : ''}`}
        >
          <path d="M2 1 L6 4 L2 7" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      </button>
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden">
          <div className="pl-[14px] pt-1 font-mono text-[13px] text-ink/70 leading-[1.7]">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function ProductPage({ id }: { id: string }) {
  const { t, lang } = useLang();
  const headerHidden = useHeaderHidden();
  const { add } = useCart();
  const { find, products, priceOf } = useCatalog();
  const product = find(id);
  const [color, setColor] = useState(0);
  const [added, setAdded] = useState(false);
  // Открытое на весь экран фото (номер в галерее)
  const [zoom, setZoom] = useState<number | null>(null);
  useEffect(() => setZoom(null), [id]);

  useEffect(() => {
    setColor(0);
    setAdded(false);
  }, [id]);


  if (!product) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-6 px-6">
        <p className="font-mono text-[14px]">{t('product.notfound')}</p>
        <a href={href.home} className="nav-caps link-u">
          {t('product.back')}
        </a>
      </div>
    );
  }

  const name = product[`name_${lang}`];
  const desc = product[`desc_${lang}`];
  // Похожие: без других вариантов этого же изделия и без скрытых вариантов
  const sameItem = new Set(siblings(product, products).map((p) => p.id));
  // Список начинается со следующего за текущим товара (по кругу), чтобы у каждого товара были свои «похожие»
  const at = products.findIndex((p) => p.id === product.id);
  const ring = at < 0 ? products : [...products.slice(at + 1), ...products.slice(0, at)];
  const listed = ring.filter((p) => isListed(p) && p.id !== product.id && !sameItem.has(p.id));
  const related = listed.filter((p) => p.category === product.category)
    .concat(listed.filter((p) => p.category !== product.category))
    .slice(0, 4);
  const options = optionsOf(product, products);

  function addToBag() {
    add(product!, color);
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  }

  const [first, ...rest] = product.gallery;
  const alts = product.gallery.map((_, i) => altFor(product, lang, i));

  const actions = (
    <div className="mt-8 lg:mt-0 space-y-2 max-w-[360px]">
      {product.soldOut ? (
        <button type="button" disabled aria-disabled="true" className="btn-ink !h-9 !text-[12px] opacity-45 cursor-not-allowed">
          {t('product.sold_out')}
        </button>
      ) : (
        <button onClick={addToBag} className="btn-ink !h-9 !text-[12px]">
          {added ? t('product.added') : t('product.add')}
        </button>
      )}
      <a href={CONTACTS.telegramHref} target="_blank" rel="noopener noreferrer" className="btn-line !h-9 !text-[12px]">
        {t('product.ask')}
      </a>
    </div>
  );

  return (
    <div>
      <div className="grid lg:grid-cols-2">
        {/* Галерея */}
        <div>
          {/* Мобильная лента */}
          <div className="lg:hidden flex overflow-x-auto snap-x snap-mandatory hide-scrollbar bg-paper">
            {product.gallery.map((src, i) => (
              <button
                key={src + i}
                type="button"
                onClick={() => setZoom(i)}
                className="w-full shrink-0 snap-center"
                aria-label={alts[i]}
              >
                <FadeImg
                  src={src}
                  srcSet={srcSetFor(src)}
                  sizes={srcSetFor(src) ? PAGE_SIZES : undefined}
                  alt={alts[i]}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  decoding="async"
                  {...(i === 0 ? { fetchpriority: 'high' } : {})}
                  className="w-full aspect-[4/5] object-cover bg-photo"
                />
              </button>
            ))}
          </div>

          {/* Десктоп: фото столбцом */}
          <div className="hidden lg:flex flex-col gap-[3px] bg-paper">
            {[first, ...rest].map((src, i) => (
              <button
                key={src + i}
                type="button"
                onClick={() => setZoom(i)}
                className="block w-full cursor-pn-zoom"
                aria-label={alts[i]}
              >
                <FadeImg
                  src={src}
                  srcSet={srcSetFor(src)}
                  sizes={srcSetFor(src) ? PAGE_SIZES : undefined}
                  alt={alts[i]}
                  loading="lazy"
                  decoding="async"
                  className="w-full aspect-[4/5] object-cover bg-photo"
                />
              </button>
            ))}
          </div>
        </div>

        {/* Информация. На компьютере — панель во всю высоту экрана: стоит на месте, пока
            листают фото, кнопки внизу панели. Когда фото закончились, уезжает вместе со страницей. */}
        <div className="px-5 sm:px-7 pt-10 pb-16 lg:p-0">
          <div
            className={`lg:sticky lg:flex lg:flex-col lg:px-7 lg:pt-6 lg:pb-6 transition-[top,height] duration-300 ease-out ${
              headerHidden ? 'lg:top-0 lg:h-[100dvh]' : 'lg:top-[50px] lg:h-[calc(100dvh-50px)]'
            }`}
          >
            <div className="max-w-[500px] lg:flex-1 lg:min-h-0 lg:overflow-y-auto hide-scrollbar">
              <h1 className="font-mono font-semibold text-[20px] text-ink">{name}</h1>
              <p className="pl-[14px] mt-6 lg:mt-3 font-mono text-[13px] leading-[1.7] text-ink/85 whitespace-pre-line">{desc}</p>

              <Block title={t('product.price')}>
                <p>
                  <Price {...priceOf(product)} />
                </p>
              </Block>

              {/* Варианты изделия: роспись, деним, цвет кожи. Каждый вариант — своя страница и цена */}
              {options.map((o) => (
                <Block key={o.key} title={t(`opt.${o.key}`)}>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {o.values.map((v) => {
                      const target = pick(product, products, o.key, v);
                      const active = product.variant?.values[o.key] === v;
                      if (!target) return null;
                      return (
                        <a
                          key={v}
                          href={href.product(target.id)}
                          onClick={(e) => {
                            e.preventDefault();
                            if (!active) navigate(href.product(target.id), { replace: true });
                          }}
                          aria-current={active ? 'true' : undefined}
                          className={`px-2.5 py-1 border font-mono text-[12px] transition-colors ${
                            active ? 'border-burgundy text-burgundy' : 'border-ink/25 text-ink/80 hover:border-ink/60'
                          }`}
                        >
                          {t(`opt.${o.key}.${v}`)}
                        </a>
                      );
                    })}
                  </div>
                </Block>
              ))}

            {product.colors.length > 0 && (
              <Block title={t('product.color')}>
                <div className="flex gap-2 mt-1.5">
                  {product.colors.map((c, i) => (
                    <button
                      key={c.id}
                      onClick={() => setColor(i)}
                      className={`w-7 h-7 p-[3px] border ${color === i ? 'border-burgundy' : 'border-transparent hover:border-ink/30'}`}
                      aria-label={colorName(c, lang, t)}
                      aria-pressed={color === i}
                      title={colorName(c, lang, t)}
                    >
                      <span className="block w-full h-full" style={{ background: swatchBackground(c) }} />
                    </button>
                  ))}
                </div>
                <p className="mt-1">{colorName(product.colors[color], lang, t)}</p>
              </Block>
            )}

              {/* Телефон: кнопки сразу после цвета */}
              <div className="lg:hidden">{actions}</div>

            <Fold key={`m-${product.id}`} title={t('product.material')}>
              <p>{t(product.specs.material)}</p>
              <p>
                {t('product.handmade')}: {product.specs.handmade ? t('product.handmade_yes') : t('product.handmade_no')}
              </p>
            </Fold>

            <Fold key={`s-${product.id}`} title={t('product.size_guide')}>
              <p>
                {t('product.dimensions')}: {product.specs.dimensions}
              </p>
              <p>
                {t('product.weight')}: {product.specs.weight}
              </p>
            </Fold>

            </div>

            {/* Компьютер: кнопки прижаты к низу панели */}
            <div className="hidden lg:block pt-4 shrink-0">{actions}</div>
          </div>
        </div>
      </div>

      {zoom !== null && (
        <Lightbox images={product.gallery} alts={alts} name={name} start={zoom} onClose={() => setZoom(null)} />
      )}

      {/* Похожие */}
      {related.length > 0 && (
        <section className="bg-paper border-t-[3px] border-navy">
          <h2 className="nav-caps px-5 py-5">{t('product.related')}</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
