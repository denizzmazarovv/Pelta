import { href } from '../lib/router';
import { useEffect, useState, FormEvent } from 'react';
import { useLang } from '../context/LangContext';
import { useProfile } from '../context/ProfileContext';
import { CONTACTS, SOCIALS } from '../lib/config';
import { MAX_MESSAGE, MAX_NAME, sanitizeEmail } from '../lib/sanitize';
import { DEFAULT_COUNTRY, isComplete, parsePhone, toE164, type Country } from '../lib/phone';
import { PhoneInput } from '../components/PhoneInput';
import { isRateLimited, RateLimitError, saveMessage } from '../lib/forms';
import { Check } from '../components/Footer';

/** +998901234567 → +998 90 123 45 67 */
function formatPhone(e164: string): string {
  const p = parsePhone(e164);
  return `+${p.country.dial} ${p.national}`;
}

export function ContactPage() {
  const { t, lang } = useLang();
  const { profile, session, openRegister, updateProfile } = useProfile();
  // Вошедший клиент с подтверждённым номером: имя и телефон берутся из аккаунта (так же делает база)
  const verified = !!session && !!profile?.phone;
  const [form, setForm] = useState({ name: '', email: '', message: '' });
  const [country, setCountry] = useState<Country>(DEFAULT_COUNTRY);
  const [national, setNational] = useState('');
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [trap, setTrap] = useState('');
  const [openedAt] = useState(() => Date.now());

  // Профиль загружается после страницы: подставим имя, когда он придёт (не затирая то, что уже ввели)
  useEffect(() => {
    if (profile?.name) setForm((f) => (f.name ? f : { ...f, name: profile.name }));
  }, [profile?.name]);

  // Имя спрашиваем у гостя и у нового клиента, который ещё не указал его в профиле
  const askName = !verified || !profile?.name;

  function validate() {
    const e: Record<string, string> = {};
    if (askName && form.name.trim().length < 2) e.name = t('contact.errors.name');
    if (form.message.trim().length < 2) e.message = t('contact.errors.message');
    if (!verified) {
      const hasPhone = national.replace(/\D/g, '').length > 0;
      if (!hasPhone && !form.email.trim()) e.contact = t('contact.errors.contact');
      if (hasPhone && !isComplete(national, country)) e.phone = t('contact.errors.phone');
    }
    if (form.email.trim() && !sanitizeEmail(form.email)) e.email = t('contact.errors.email');
    if (!agree) e.policy = t('contact.errors.policy');
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!validate()) return;
    if (isRateLimited('contact')) return setErrors({ form: t('common.rate_limit') });
    setState('busy');
    try {
      const name = (askName ? form.name : profile!.name).trim().slice(0, MAX_NAME);
      // Новый клиент впервые назвал себя — сохраним имя в профиль (дальше оно подставится само)
      if (verified && !profile?.name && profile) {
        await updateProfile({ name, prefs: profile.prefs, marketing: profile.marketing });
      }
      await saveMessage({
        name,
        // У вошедшего база всё равно поставит подтверждённый номер аккаунта
        phone: verified ? profile!.phone : national.trim() ? toE164(national, country) : '',
        email: sanitizeEmail(form.email),
        message: form.message.slice(0, MAX_MESSAGE),
        lang,
        trap,
        openedAt,
      });
      setState('done');
      setForm((f) => ({ ...f, message: '' }));
    } catch (err) {
      setState('idle');
      setErrors({ form: err instanceof RateLimitError ? t('common.rate_limit') : t('contact.error') });
    }
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="grid lg:grid-cols-2 min-h-[calc(100vh-50px)]">
      <div className="bg-paper px-5 sm:px-10 lg:px-14 py-14 lg:py-24">
        <h1 className="font-display uppercase text-[34px] leading-none">{t('contact.title')}</h1>
        <p className="font-mono text-[13px] text-ink/70 mt-6 max-w-[380px] leading-[1.7]">{t('contact.subtitle')}</p>

        <dl className="mt-14 space-y-3 font-display uppercase text-[16px]">
          {[
            [t('menu.email'), CONTACTS.email, `mailto:${CONTACTS.email}`],
            [t('menu.phone'), CONTACTS.phone, CONTACTS.phoneHref],
            [t('menu.telegram'), CONTACTS.telegramHandle, CONTACTS.telegramHref],
          ].map(([l, v, h]) => (
            <div key={l} className="grid grid-cols-[150px_1fr] items-baseline">
              <dt>{l}</dt>
              <dd>
                <a href={h} className="font-mono text-[13px] normal-case link-u break-all">
                  {v}
                </a>
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-10 flex gap-6 nav-caps">
          {SOCIALS.map((s) => (
            <a key={s.label} href={s.href} target="_blank" rel="noopener noreferrer" className="link-u">
              {s.label}
            </a>
          ))}
        </div>
      </div>

      <div className="px-5 sm:px-10 lg:px-14 py-14 lg:py-24">
        {state === 'done' ? (
          <div className="max-w-[440px]">
            <h2 className="font-mono text-[20px]">{t('contact.success_title')}</h2>
            <p className="font-mono text-[13px] text-ink/70 mt-4">{t('contact.success')}</p>
            <button onClick={() => setState('idle')} className="btn-line mt-10 max-w-[260px]">
              {t('contact.again')}
            </button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="max-w-[440px] space-y-7 relative">
            {/* Ловушка для ботов: человек это поле не видит */}
            <div className="hp" aria-hidden="true">
              <label>
                Website
                <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
              </label>
            </div>

            {!verified && (
              <p className="font-mono text-[12px] leading-[1.7] text-ink/70">
                {t('contact.guest_hint')}{' '}
                <button type="button" onClick={openRegister} className="underline underline-offset-2">
                  {t('contact.login')}
                </button>
              </p>
            )}

            <Field label={t('contact.name')} error={errors.name}>
              <input
                className={`field ${askName ? '' : 'text-ink/60 cursor-default'}`}
                value={askName ? form.name : profile!.name}
                onChange={set('name')}
                readOnly={!askName}
                maxLength={MAX_NAME}
                autoComplete="name"
              />
              {verified && askName && <span className="block font-mono text-[11px] text-mute mt-1">{t('contact.name_saved')}</span>}
            </Field>
            {verified ? (
              <div>
                <Field label={t('contact.phone')}>
                  <input className="field text-ink/60 cursor-default" value={formatPhone(profile!.phone)} readOnly />
                </Field>
                <p className="font-mono text-[11px] text-mute mt-1">
                  {t('contact.change_in_account')}{' '}
                  <button type="button" onClick={openRegister} className="underline underline-offset-2">
                    {t('contact.edit_profile')}
                  </button>
                </p>
              </div>
            ) : (
              <div>
                <span className="field-label">{t('contact.phone')}</span>
                <PhoneInput
                  country={country}
                  national={national}
                  invalid={!!(errors.phone || errors.contact)}
                  onChange={(c, n) => {
                    setCountry(c);
                    setNational(n);
                  }}
                />
                {(errors.phone || errors.contact) && (
                  <p className="font-mono text-[11px] text-red-700 mt-1">{errors.phone || errors.contact}</p>
                )}
              </div>
            )}
            <Field label={t('contact.email')} error={errors.email}>
              <input className="field" type="email" value={form.email} onChange={set('email')} maxLength={120} autoComplete="email" />
            </Field>
            <Field label={t('contact.message')} error={errors.message}>
              <textarea
                className="field h-auto py-2 resize-none"
                rows={4}
                value={form.message}
                onChange={set('message')}
                maxLength={MAX_MESSAGE}
              />
            </Field>

            <label className="flex items-start gap-2 font-mono text-[11px] leading-[1.5] cursor-pointer select-none">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="sr-only peer" />
              <span className="peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 rounded-full mt-[2px]">
                <Check checked={agree} />
              </span>
              <span>
                {t('consent.pre')}{' '}
                <a href={href.privacy} className="underline underline-offset-2">
                  {t('consent.link')}
                </a>{' '}
                {t('consent.post')}
              </span>
            </label>
            {errors.policy && <p className="font-mono text-[11px] text-red-700 -mt-4">{errors.policy}</p>}
            {errors.form && <p className="font-mono text-[12px] text-red-700">{errors.form}</p>}

            <button type="submit" disabled={state === 'busy'} className="btn-ink">
              {state === 'busy' ? t('contact.sending') : t('contact.send')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block">
        <span className="field-label">{label}</span>
        {children}
      </label>
      {error && <p className="font-mono text-[11px] text-red-700 mt-1">{error}</p>}
    </div>
  );
}
