/**
 * Вернуть обычный масштаб страницы на телефоне (iPhone приближает поле ввода при нажатии и сам не отдаляет).
 * На мгновение запрещаем приближение через meta viewport — Safari возвращается к масштабу 1,
 * затем возвращаем как было, чтобы пальцами приближать можно было и дальше.
 */
export function resetPageZoom() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const original = meta.content;
  if (/maximum-scale/.test(original)) return;
  meta.content = `${original}, maximum-scale=1`;
  setTimeout(() => {
    meta.content = original;
  }, 350);
}

/** Сенсорный экран (телефон, планшет) */
export const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
