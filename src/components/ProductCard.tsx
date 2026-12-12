import { useEffect, useRef, useState } from 'react';
import { useLang } from '../context/LangContext';
import { useCart } from '../context/CartContext';
import { useCatalog } from '../context/CatalogContext';
import { Price } from './Price';
import { href } from '../lib/router';
import type { Product } from '../lib/products';
import { Mark } from './Logo';
import { altFor, CARD_SIZES, srcSetFor } from '../lib/images';

function SlideArrow({ dir }: { dir: 'l' | 'r' }) {
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
      <path
        d={dir === 'r' ? 'M2 1.5 L8 7 L2 12.5' : 'M8 1.5 L2 7 L8 12.5'}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
      />
    </svg>
  );
}

export function ProductCard({ product, eager = false }: { product: Product; eager?: boolean }) {
  const { t, lang } = useLang();
  const { priceOf } = useCatalog();
  const { add } = useCart();
  const [slide, setSlide] = useState(0);
  const [added, setAdded] = useState(false);
  const startX = useRef<number | null>(null);
  // Фото проявляются, когда загрузилось первое (как у Maison Margiela); из кэша — сразу
  const firstImg = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (firstImg.current?.complete && firstImg.current.naturalWidth > 0) setReady(true);
  }, []);
  const name = product[`name_${lang}`];
  const n = product.gallery.length;
  // На светлом фото кнопки тёмно-синие, на тёмном — светлые
  const light = product.onLight || !!product.lightImages?.includes(product.gallery[slide]);
  const fg = light ? 'text-ink' : 'text-[#f3ece4]';
  const line = light ? 'text-ink' : 'text-white';
  const dot = light ? 'border-ink' : 'border-white';
  const dotOn = light ? 'bg-ink' : 'bg-white';

  function go(e: React.MouseEvent, d: number) {
    e.preventDefault();
    e.stopPropagation();
    setSlide((s) => (s + d + n) % n);
  }

  function quickAdd(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    add(product, 0);
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
  }

  return (
    <div
      className="group relative bg-paper"
      // Мышь навели на товар — показываем второе фото (если есть), увели — снова первое.
      // Только мышь: на телефоне касание открывает товар, фото листаются свайпом.
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse' && n > 1) setSlide((s) => (s === 0 ? 1 : s));
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setSlide(0);
      }}
    >
    <a href={href.product(product.id)} className="block" aria-label={name}>
      <div
        className="relative aspect-[7/9] bg-photo overflow-hidden"
        onTouchStart={(e) => (startX.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (startX.current === null) return;
          const dx = e.changedTouches[0].clientX - startX.current;
          if (Math.abs(dx) > 40) setSlide((s) => (s + (dx < 0 ? 1 : -1) + n) % n);
          startX.current = null;
        }}
      >
        <div className={`absolute inset-0 pn-fade ${ready ? 'is-loaded' : ''}`}>
        {product.gallery.map((src, i) => (
          <img
            key={src + i}
            ref={i === 0 ? firstImg : undefined}
            onLoad={i === 0 ? () => setReady(true) : undefined}
            src={src}
            srcSet={srcSetFor(src)}
            sizes={srcSetFor(src) ? CARD_SIZES : undefined}
            alt={altFor(product, lang, i)}
            loading={eager && i === 0 ? 'eager' : 'lazy'}
            decoding="async"
            {...(eager && i === 0 ? { fetchpriority: 'high' } : {})}
            draggable={false}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ease-mm ${
              i === slide ? 'opacity-100' : 'opacity-0'
            } ${n === 1 ? 'lg:group-hover:opacity-60' : ''}`}
          />
        ))}
        </div>

      </div>

      <div className="px-[15px] pt-[14px] pb-[34px] min-h-[96px]">
        <h3 className="font-display font-semibold uppercase text-[13px] sm:text-[14px] leading-tight tracking-[0.02em] text-ink">
          {name}
        </h3>
        <p className="font-mono text-[12px] text-mute mt-[3px]">
          {product.soldOut ? <span className="uppercase tracking-[0.06em]">{t('product.sold_out')}</span> : <Price {...priceOf(product)} />}
        </p>
      </div>
    </a>
      <div className="absolute inset-x-0 top-0 aspect-[7/9] pointer-events-none [&>*]:pointer-events-auto">
        {!product.soldOut && (
        <button
          onClick={quickAdd}
          className={`absolute top-3 right-3 w-8 h-8 flex items-center justify-center ${fg} transition-transform duration-300 hover:rotate-45 ${
            added ? 'rotate-45' : ''
          }`}
          aria-label={t('product.quick_add')}
          title={added ? t('product.added') : t('product.quick_add')}
        >
          <Mark size={18} />
        </button>
        )}

        {n > 1 && (
          <>
            <button
              onClick={(e) => go(e, -1)}
              className={`absolute left-0 top-1/2 -translate-y-1/2 w-11 h-16 flex items-center justify-center ${line} opacity-0 group-hover:opacity-100 transition-opacity`}
              aria-label="Previous"
            >
              <SlideArrow dir="l" />
            </button>
            <button
              onClick={(e) => go(e, 1)}
              className={`absolute right-0 top-1/2 -translate-y-1/2 w-11 h-16 flex items-center justify-center ${line} opacity-0 group-hover:opacity-100 transition-opacity`}
              aria-label="Next"
            >
              <SlideArrow dir="r" />
            </button>
            <div className="absolute left-4 bottom-3 flex gap-[3px] opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
              {product.gallery.map((_, i) => (
                <span
                  key={i}
                  className={`w-[6px] h-[4px] rounded-full border ${dot} ${i === slide ? dotOn : ''}`}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
