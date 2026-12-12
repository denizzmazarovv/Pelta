import { ImgHTMLAttributes, useEffect, useRef, useState } from 'react';

/**
 * Фото, которое плавно проявляется после загрузки (как у Maison Margiela):
 * прозрачность 0 → 1 и едва заметное уменьшение 101% → 100% за 0,3 с.
 * Уже загруженное (из кэша) показывается сразу, без мигания.
 */
export function FadeImg({ className = '', onLoad, ...rest }: ImgHTMLAttributes<HTMLImageElement>) {
  const ref = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth > 0) setLoaded(true);
  }, []);
  return (
    <img
      ref={ref}
      {...rest}
      onLoad={(e) => {
        setLoaded(true);
        onLoad?.(e);
      }}
      className={`${className} pn-fade ${loaded ? 'is-loaded' : ''}`}
    />
  );
}
