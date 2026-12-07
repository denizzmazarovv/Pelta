import { useEffect, useMemo, useState } from 'react';
import { publicRoutes, seoFor, SITE } from '../../lib/seo';
import { pathFor } from '../../lib/paths';
import { LANG_CODES } from '../../lib/paths';
import { findPublicProduct } from '../../lib/seo';
import { METRIKA_ID } from '../../lib/metrika';
import { call, type Status, type YmReport } from './api';
import { Loading, Notice, Section, SourceTag, fmt } from './ui';

/**
 * Тепловые карты — в интерфейсе Яндекс Метрики (своего API для карт у Метрики нет, поэтому
 * здесь — список страниц и переход к нужной карте выбранной страницы). Ничего не имитируем.
 */

type MapKind = 'click' | 'scroll' | 'link' | 'form' | 'webvisor';
const MAP_LABEL: Record<MapKind, string> = {
  click: 'Карта кликов',
  scroll: 'Карта скроллинга',
  link: 'Карта ссылок',
  form: 'Аналитика форм',
  webvisor: 'Записи (Вебвизор)',
};

/**
 * Интерфейс Метрики. Аккаунт владельца открыт на домене .uz — тот же Яндекс ID,
 * разделы те же, что на metrika.yandex.ru.
 */
const METRIKA_UI = 'https://metrika.yandex.uz';

/**
 * Адрес отчёта Метрики (пути взяты из меню «Поведение» в интерфейсе Метрики).
 * Карта открывается на нужной странице через параметр url; если Метрика его не примет,
 * страницу можно выбрать в самой карте.
 */
export function metrikaMapUrl(kind: MapKind, counter: string, pageUrl: string) {
  const u = encodeURIComponent(pageUrl);
  switch (kind) {
    case 'click':
      return `${METRIKA_UI}/inpage/click_map?id=${counter}&url=${u}`;
    case 'scroll':
      return `${METRIKA_UI}/inpage/scroll_map?id=${counter}&url=${u}`;
    case 'link':
      return `${METRIKA_UI}/inpage/link_map?id=${counter}&url=${u}`;
    case 'form':
      return `${METRIKA_UI}/inpage/form_analysis?id=${counter}&url=${u}`;
    case 'webvisor':
      return `${METRIKA_UI}/stat/visor?id=${counter}`;
  }
}

export function HeatmapTab({ status, onConnect }: { status: Status | null; onConnect: () => void }) {
  const counter = status?.yandex.resource_id || METRIKA_ID;
  const apiReady = !!status?.yandex.connected && !!status.yandex.resource_id;
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [views, setViews] = useState<Map<string, number> | null>(null);
  const [viewsError, setViewsError] = useState('');

  // Все страницы сайта на трёх языках
  const pages = useMemo(
    () =>
      publicRoutes().flatMap((route) =>
        LANG_CODES.map((lang) => {
          const path = pathFor(route, lang);
          const product = route.name === 'product' ? findPublicProduct(route.id) : undefined;
          return { url: SITE + path, path, title: seoFor(route, lang, product).title, lang };
        })
      ),
    []
  );

  // Есть ли уже данные: просмотры страниц за 28 дней из Метрики
  useEffect(() => {
    if (!apiReady) return;
    call<YmReport>('ym_report', { range: '28d', pages: 200 })
      .then((r) => setViews(new Map(r.pages.map((p) => [p.name, p.value]))))
      .catch((e) => setViewsError(e.message));
  }, [apiReady]);

  const list = pages.filter((p) => {
    const n = q.trim().toLowerCase();
    return !n || p.path.toLowerCase().includes(n) || p.title.toLowerCase().includes(n);
  });
  const current = pages.find((p) => p.url === selected);

  if (!status) return <Loading />;

  return (
    <div className="space-y-4">
      <Section title="Яндекс Метрика" source="Статус подключения">
        {!/^\d+$/.test(counter) ? (
          <Notice tone="warn">
            Счётчик Метрики не указан. Тепловые карты появятся после установки счётчика на сайт и накопления посещений.{' '}
            <button onClick={onConnect} className="underline underline-offset-2">
              Открыть «Настройки интеграций»
            </button>
          </Notice>
        ) : (
          <div className="font-mono text-[12px] space-y-1.5">
            <p>
              Счётчик: <b>{counter}</b> ·{' '}
              {status.yandex.connected ? (status.yandex.check_ok === false ? 'API: ошибка проверки' : 'API подключён') : 'API не подключён (переходы к картам работают и без него)'}
            </p>
            {status.yandex.check_message && <p className="text-mute">{status.yandex.check_message}</p>}
            {!/^\d+$/.test(METRIKA_ID) && (
              <p className="text-burgundy">Код счётчика ещё не установлен на сайт (src/lib/metrika.ts) — данные не собираются.</p>
            )}
            <p className="text-burgundy">
              Сейчас Яндекс Метрика работает в режиме ограниченной функциональности: записи Вебвизора и отчёты группы
              «Поведение» с 11 октября 2026 могут отсутствовать. Счётчик данные собирает; когда Яндекс вернёт штатный режим,
              карты станут доступны.{' '}
              <a href="https://yandex.ru/support/metrica/ru/special-mode" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                Подробнее у Яндекса ↗
              </a>
            </p>
            <p className="text-mute">
              Карты строятся только по посетителям, разрешившим аналитику в окне cookies. Данные появляются через несколько часов после
              первых посещений.
            </p>
          </div>
        )}
      </Section>

      <Section title="Страницы сайта" source="Переход в Яндекс Метрику">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Поиск страницы"
          className="w-full border border-ink/20 bg-transparent px-2.5 py-1.5 font-mono text-[12px] outline-none focus:border-ink/60 mb-3"
        />
        {viewsError && <Notice tone="error">Не удалось узнать, есть ли данные: {viewsError}</Notice>}
        <div className="grid lg:grid-cols-[1fr_320px] gap-4">
          <ul className="max-h-[520px] overflow-y-auto divide-y divide-ink/5 border border-ink/10">
            {list.map((p) => {
              const v = views?.get(p.path);
              return (
                <li key={p.url}>
                  <button
                    onClick={() => setSelected(p.url)}
                    className={`w-full text-left px-3 py-2 font-mono text-[12px] flex justify-between gap-3 ${
                      selected === p.url ? 'bg-ink/[0.06]' : 'hover:bg-ink/[0.03]'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-ink">{p.title}</span>
                      <span className="block truncate text-mute text-[11px]">{p.path}</span>
                    </span>
                    {views && <span className="shrink-0 text-mute tabular-nums">{v ? `${fmt(v)} просм.` : 'нет данных'}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="border border-ink/10 p-3 font-mono text-[12px] self-start">
            {!current ? (
              <p className="text-mute">Выберите страницу слева.</p>
            ) : (
              <>
                <p className="text-ink break-words">{current.title}</p>
                <p className="text-mute text-[11px] break-all mt-1">{current.url}</p>
                {views && !views.get(current.path) && (
                  <p className="mt-3 text-burgundy">
                    По этой странице в Метрике пока нет данных за 28 дней — карта может быть пустой.
                  </p>
                )}
                <div className="mt-3 space-y-2">
                  {(Object.keys(MAP_LABEL) as MapKind[]).map((k) =>
                    /^\d+$/.test(counter) ? (
                      <a
                        key={k}
                        href={metrikaMapUrl(k, counter, current.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-line !h-9 !text-[12px] w-full"
                      >
                        {MAP_LABEL[k]} ↗
                      </a>
                    ) : null
                  )}
                </div>
                <div className="mt-3">
                  <SourceTag>Открывается в Яндекс Метрике</SourceTag>
                </div>
              </>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}
