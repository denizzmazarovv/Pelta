import { useEffect, useRef, useState } from 'react';
import { useLang } from '../context/LangContext';
import { srcSetFor } from '../lib/images';

const WORD = { ru: 'Фото', uz: 'Surat', en: 'Image' } as const;

/**
 * Фото товара на весь экран: слева узкая полоса с точками и подписью «Название — Фото 2»,
 * фото во всю ширину листаются вниз, справа вверху — закрыть. Esc тоже закрывает, стрелки листают.
 */
export function Lightbox({
  images,
  alts,
  name,
  start,
  onClose,
}: {
  images: string[];
  alts: string[];
  name: string;
  start: number;
  onClose: () => void;
}) {
  const { lang } = useLang();
  const [current, setCurrent] = useState(start);
  const scroller = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLDivElement | null)[]>([]);
  const top = (i: number) => items.current[i]?.offsetTop ?? 0;
  const scrollToIndex = (i: number, smooth = true) =>
    scroller.current?.scrollTo({ top: top(i), behavior: smooth ? 'smooth' : 'auto' });
  const closeBtn = useRef<HTMLButtonElement>(null);

  // Открыть на нужном фото, заблокировать прокрутку страницы, Esc — закрыть
  useEffect(() => {
    scrollToIndex(start, false);
    closeBtn.current?.focus({ preventScroll: true });
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') go(-1);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Текущее фото — то, что занимает середину экрана
  function indexAtScroll(): number {
    const el = scroller.current;
    if (!el) return 0;
    const mid = el.scrollTop + el.clientHeight / 2;
    let i = 0;
    for (let k = 0; k < images.length; k++) if (top(k) <= mid) i = k;
    return i;
  }

  function go(step: number) {
    scrollToIndex(Math.min(images.length - 1, Math.max(0, indexAtScroll() + step)));
  }

  function onScroll() {
    setCurrent(indexAtScroll());
  }

  return (
    <div className="fixed inset-0 z-[150] bg-paper animate-fade-in" role="dialog" aria-modal="true" aria-label={name}>
      {/* Левая полоса: точки и подпись */}
      <div className="absolute left-0 top-0 bottom-0 w-10 flex flex-col items-center justify-between py-4 select-none">
        <div className="flex flex-col gap-1.5" aria-hidden={images.length < 2}>
          {images.length > 1 &&
            images.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => scrollToIndex(i)}
                className={`w-[3px] transition-all ${i === current ? 'h-4 bg-ink' : 'h-2 bg-ink/30 hover:bg-ink/60'}`}
                aria-label={`${WORD[lang]} ${i + 1}`}
              />
            ))}
        </div>
        <p
          className="font-mono italic text-[12px] text-ink whitespace-nowrap"
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
        >
          {name} — {WORD[lang]} {current + 1}
        </p>
      </div>

      {/* Фото: по одному на экран, листаются вниз */}
      <div
        ref={scroller}
        onScroll={onScroll}
        className="absolute left-10 right-0 top-0 bottom-0 overflow-y-auto overscroll-contain hide-scrollbar"
      >
        {images.map((src, i) => (
          <div
            key={src + i}
            ref={(el) => {
              items.current[i] = el;
            }}
            className="w-full aspect-[4/5]"
          >
            <img
              src={src}
              srcSet={srcSetFor(src)}
              sizes="100vw"
              alt={alts[i] ?? ''}
              decoding="async"
              className="w-full h-full object-contain"
            />
          </div>
        ))}
      </div>

      <button
        ref={closeBtn}
        type="button"
        onClick={onClose}
        className="absolute top-3 right-3 w-9 h-9 flex items-center justify-center text-ink hover:text-burgundy transition-colors focus:outline-none focus-visible:outline focus-visible:outline-1"
        aria-label="Close"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 2 L12 12 M12 2 L2 12" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
    </div>
  );
}

/** Кнопка «+»: на компьютере по центру фото при наведении, на телефоне — маленькая в углу */
export function ZoomHint() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute right-3 bottom-3 w-8 h-8 lg:w-10 lg:h-10 lg:right-auto lg:bottom-auto lg:left-1/2 lg:top-1/2 lg:-translate-x-1/2 lg:-translate-y-1/2 rounded-full flex items-center justify-center border border-ink/40 bg-paper/80 text-ink
        opacity-60 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity"
    >
      <svg width="12" height="12" viewBox="0 0 12 12">
        <path d="M6 1 V11 M1 6 H11" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    </span>
  );
}
