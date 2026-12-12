import { useEffect, useRef, useState, FormEvent } from 'react';
import { useLang } from '../context/LangContext';
import { CONTACTS, SOCIALS } from '../lib/config';
import { href } from '../lib/router';
import { useCatalog } from '../context/CatalogContext';
import { sanitizeEmail } from '../lib/sanitize';
import { isRateLimited, markAccountSubscribed, RateLimitError, rememberSubscribed, subscribe, subscribedEmail } from '../lib/forms';
import { useProfile } from '../context/ProfileContext';
import { isTouch, resetPageZoom } from '../lib/zoom';
import { Mark } from './Logo';
import { useConsent } from '../context/ConsentContext';

export function Arrow({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size * 1.4} viewBox="0 0 10 14" aria-hidden="true">
      <path d="M2 1.5 L8 7 L2 12.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
    </svg>
  );
}

/** Чекбокс-лепесток: контур — не выбрано, заливка знаком — выбрано. Цвет берётся от текста вокруг. */
export function Check({ checked, size = 14 }: { checked: boolean; size?: number }) {
  // Пустой круг → при отметке превращается в логотип
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }} aria-hidden="true">
      <span
        className={`absolute inset-0 rounded-full border-[1.5px] border-current bg-transparent transition-[opacity,transform] duration-200 ${
          checked ? 'opacity-0 scale-75' : 'opacity-100 scale-100'
        }`}
      />
      <Mark
        size={size}
        className={`absolute inset-0 transition-[opacity,transform] duration-200 ${
          checked ? 'opacity-100 scale-100 rotate-0' : 'opacity-0 scale-50 -rotate-45'
        }`}
      />
    </span>
  );
}

/** Интересы: «Все» = женское и мужское вместе. */
export function PrefsPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { t } = useLang();
  const all = value.includes('women') && value.includes('men');
  const opts: { key: 'all' | 'women' | 'men'; on: boolean; next: () => string[] }[] = [
    { key: 'all', on: all, next: () => (all ? [] : ['women', 'men']) },
    { key: 'women', on: value.includes('women'), next: () => (value.includes('women') ? value.filter((x) => x !== 'women') : [...value, 'women']) },
    { key: 'men', on: value.includes('men'), next: () => (value.includes('men') ? value.filter((x) => x !== 'men') : [...value, 'men']) },
  ];
  return (
    <div className="flex flex-wrap gap-x-10 gap-y-2 font-mono text-[11.5px] font-medium">
      {opts.map((o) => (
        <button key={o.key} type="button" onClick={() => onChange(o.next())} className="flex items-center gap-2" aria-pressed={o.on}>
          <Check checked={o.on} />
          {t(`news.${o.key}`)}
        </button>
      ))}
    </div>
  );
}

function Newsletter() {
  const { t, lang } = useLang();
  const { session, profile, refreshProfile } = useProfile();
  // Уже подписан: у вошедшего — галочка в профиле (одна подписка на сайте и в профиле),
  // у гостя — email, подписанный в этом браузере
  const [known, setKnown] = useState(() => subscribedEmail());
  const [other, setOther] = useState(false); // «Другой email» — показать форму, даже если подписан
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [prefs, setPrefs] = useState<string[]>([]);
  const [agree, setAgree] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');
  const [consentError, setConsentError] = useState('');
  const [doneText, setDoneText] = useState('');
  const [trap, setTrap] = useState('');
  const [openedAt] = useState(() => Date.now());

  const subscribed = state !== 'done' && !other && (session ? (profile ? profile.marketing : !!known) : !!known);

  /*
    Телефон: при нажатии на поле iPhone приближает его (шрифт поля нарочно меньше 16px), чтобы был виден email.
    Нажали в любое место вне подписки — убираем клавиатуру и возвращаем обычный масштаб (даже если email уже ввели).
    Если email пустой — ещё и сворачиваем подписку до одного поля.
  */
  const formRef = useRef<HTMLFormElement>(null);
  const downInside = useRef(false);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const inside = !!formRef.current?.contains(e.target as Node);
      downInside.current = inside;
      if (inside) return;
      const focused = formRef.current?.contains(document.activeElement);
      if (focused) (document.activeElement as HTMLElement).blur();
      if (isTouch()) resetPageZoom();
      if (email.trim()) return;
      setOpen(false);
      setError('');
      setConsentError('');
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, email]);

  // Клавиатуру закрыли кнопкой «Готово» — тоже вернуть масштаб (но не при нажатии на «Все/Женское/Мужское»)
  function onEmailBlur() {
    setTimeout(() => {
      if (!downInside.current && isTouch()) resetPageZoom();
      downInside.current = false;
    }, 0);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const clean = sanitizeEmail(email);
    if (!clean) return setError(t('news.error_email'));
    setError('');
    if (!agree) return setConsentError(t('news.error_consent'));
    setConsentError('');
    if (isRateLimited('newsletter')) return setError(t('common.rate_limit'));
    setError('');
    setState('busy');
    try {
      const res = await subscribe(clean, prefs, lang, trap, openedAt);
      rememberSubscribed(clean);
      if (session) {
        await markAccountSubscribed(session.user.id).catch(() => undefined);
        refreshProfile();
      }
      setKnown(clean);
      setDoneText(res === 'exists' ? t('news.already') : t('news.done'));
      setOther(false);
      setState('done');
      setEmail('');
    } catch (err) {
      setState('idle');
      setError(err instanceof RateLimitError ? t('common.rate_limit') : t('contact.error'));
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} className="w-full max-w-[400px] relative" noValidate>
      {/* Ловушка для ботов: человек это поле не видит */}
      <div className="hp" aria-hidden="true">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </label>
      </div>
      <p className="font-sans text-[15px] lg:text-[13px] mb-4 text-paper">{t('news.title')}</p>
      {state === 'done' || subscribed ? (
        <div className="font-mono text-[12px] border-b border-mist/60 pb-3 text-paper flex items-center gap-2">
          <Check checked size={13} />
          <span className="flex-1 min-w-0">
            {state === 'done' ? doneText : t('news.subscribed')}
            {known && <span className="text-mist"> · {known}</span>}
          </span>
          <button
            type="button"
            onClick={() => {
              rememberSubscribed('');
              setKnown('');
              setOther(true);
              setState('idle');
              setOpen(true);
            }}
            className="text-[10.5px] text-mist underline underline-offset-2 hover:text-paper shrink-0"
          >
            {t('news.other')}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3 border-b border-mist/60 focus-within:border-paper pb-2 transition-colors">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={onEmailBlur}
            placeholder={t('news.placeholder')}
            className="flex-1 bg-transparent font-mono text-[16px] lg:text-[12.5px] text-paper placeholder:text-mist focus:outline-none min-w-0 py-1 lg:py-0"
            aria-label="Email"
            maxLength={120}
          />
          <button
            type="submit"
            disabled={state === 'busy'}
            className="w-9 h-9 lg:w-6 lg:h-6 shrink-0 bg-burgundy border border-burgundy text-white flex items-center justify-center hover:bg-burgundy-deep hover:border-burgundy-deep transition-colors disabled:opacity-50"
            aria-label={t('contact.send')}
          >
            <span className="lg:hidden"><Arrow size={11} /></span>
            <span className="hidden lg:inline"><Arrow size={9} /></span>
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="font-mono text-[11px] mt-2 text-burgundy-light">
          {error}
        </p>
      )}

      {/* Интересы и согласие — когда начали вводить email */}
      {open && state !== 'done' && !subscribed && (
      <>
      <div className="mt-3">
        <PrefsPicker value={prefs} onChange={setPrefs} />
      </div>

      <label className="flex items-start gap-2 mt-3 font-mono text-[9.5px] leading-[1.5] text-mist/90 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={agree}
          onChange={(e) => {
            setAgree(e.target.checked);
            if (e.target.checked) setConsentError('');
          }}
          className="sr-only peer"
        />
        <span className="peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 rounded-full mt-[2px]">
          <Check checked={agree} />
        </span>
        <span>
          {t('consent.pre')}{' '}
          <a href={href.privacy} className="font-medium underline underline-offset-2 text-paper">
            {t('consent.link')}
          </a>{' '}
          {t('consent.post')}
        </span>
      </label>
      {consentError && (
        <p role="alert" className="font-mono text-[11px] mt-1.5 pl-[22px] text-burgundy-light">
          {consentError}
        </p>
      )}
      </>
      )}
    </form>
  );
}

/** Разделы меню — только на больших экранах, чтобы левая часть подвала не пустовала. */
function FooterNav() {
  const { t } = useLang();
  const { categories } = useCatalog();
  const col = (title: string, links: { label: string; to: string; external?: boolean }[]) => (
    <div>
      <h3 className="font-display font-semibold uppercase tracking-[0.02em] text-[15px] lg:text-[13px] leading-none mb-1.5 lg:mb-4 text-paper">{title}</h3>
      <ul className="lg:space-y-[7px] font-display uppercase text-[14px] lg:text-[11.5px] leading-tight text-mist">
        {links.map((l) => (
          <li key={l.label} className="pl-4 lg:pl-1 py-[5px] lg:py-0">
            {/* Стрелка внутри ссылки: при наведении на текст или стрелку светлеют оба */}
            <a
              href={l.to}
              className="group inline-flex items-center lg:items-start gap-2.5 lg:gap-2 hover:text-paper transition-colors"
              {...(l.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            >
              <span className="opacity-60 group-hover:opacity-100 group-hover:text-burgundy-light shrink-0 lg:mt-[1px] flex transition-[opacity,color]">
                <span className="lg:hidden"><Arrow size={7} /></span>
                <span className="hidden lg:inline"><Arrow size={6} /></span>
              </span>
              <span className="underline-offset-4 decoration-1 group-hover:underline">{l.label}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <nav aria-label={t('nav.menu')} className="flex flex-col gap-5 lg:grid lg:grid-cols-4 lg:gap-10 xl:gap-16 pt-1">
      {col(t('menu.collection'), [
        { label: t('cat.all'), to: href.category('all') },
        ...categories.map((c) => ({ label: t(`cat.${c}`), to: href.category(c) })),
      ])}
      {col(t('menu.house'), [
        { label: t('nav.about'), to: href.about },
        { label: t('nav.contact'), to: href.contact },
        { label: t('footer.terms'), to: href.terms },
        { label: t('footer.privacy'), to: href.privacy },
      ])}
      {col(t('menu.contacts'), [
        { label: t('menu.email'), to: `mailto:${CONTACTS.email}` },
        { label: t('menu.phone'), to: CONTACTS.phoneHref },
        { label: t('menu.telegram'), to: CONTACTS.telegramHref, external: true },
      ])}
      {col(
        t('menu.socials'),
        SOCIALS.map((x) => ({ label: x.label, to: x.href, external: true }))
      )}
    </nav>
  );
}

export function Footer() {
  const { t } = useLang();
  const { openSettings } = useConsent();
  const year = new Date().getFullYear();

  const items: { label: string; value: string; to?: string }[] = [
    { label: t('footer.company'), value: CONTACTS.company },
    { label: t('footer.founder'), value: CONTACTS.founder },
    { label: t('footer.phone'), value: CONTACTS.phone, to: CONTACTS.phoneHref },
    { label: t('footer.mail'), value: CONTACTS.email, to: `mailto:${CONTACTS.email}` },
  ];

  return (
    <footer className="bg-ink text-mist border-t-[3px] border-burgundy">
      <div className="flex flex-col-reverse lg:flex-row lg:justify-between gap-7 lg:gap-10 px-4 sm:px-5 pt-6 pb-6 lg:pb-9">
        <FooterNav />
        <div className="w-full sm:w-[400px] shrink-0">
          <Newsletter />
        </div>
      </div>
      <div className="bg-navy px-4 sm:px-5 pb-safe">
        {/* Телефон: как у Maison Margiela — ©, ссылки через запятую с подчёркиванием, реквизиты строками */}
        <div className="lg:hidden pt-5 pb-7 space-y-3 font-sans text-[12.5px] leading-[1.6] text-mist">
          <p>
            © {year} Pelta Nera. {t('footer.rights')}
          </p>
          <p>
            <a href={href.terms} className="underline underline-offset-4 decoration-1">
              {t('footer.terms')}
            </a>
            ,{' '}
            <a href={href.privacy} className="underline underline-offset-4 decoration-1">
              {t('footer.privacy')}
            </a>
            ,{' '}
            <button onClick={openSettings} className="underline underline-offset-4 decoration-1">
              {t('cookie.settings')}
            </button>
            .
          </p>
          <p>
            {items.map((i) => (
              <span key={i.label} className="block">
                {i.label}:{' '}
                {i.to ? (
                  <a href={i.to} className="underline underline-offset-4 decoration-1">
                    {i.value}
                  </a>
                ) : (
                  i.value
                )}
              </span>
            ))}
          </p>
        </div>
        <div className="hidden lg:flex pt-5 pb-8 flex-wrap gap-x-4 gap-y-1.5 font-sans text-[10px] sm:text-[11px] text-mist">
          {items.map((i) => (
            <span key={i.label} className="whitespace-nowrap">
              {i.label}:{' '}
              {i.to ? (
                <a href={i.to} className="link-u">
                  {i.value}
                </a>
              ) : (
                i.value
              )}
            </span>
          ))}
          <span className="whitespace-nowrap">
            © {year} Pelta Nera. {t('footer.rights')}
          </span>
          <a href={href.terms} className="whitespace-nowrap link-u">
            {t('footer.terms')}
          </a>
          <a href={href.privacy} className="whitespace-nowrap link-u">
            {t('footer.privacy')}
          </a>
          <button onClick={openSettings} className="whitespace-nowrap link-u text-left">
            {t('cookie.settings')}
          </button>
        </div>
      </div>
    </footer>
  );
}
