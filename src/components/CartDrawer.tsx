import { useEffect, useState, FormEvent } from 'react';
import { useCart } from '../context/CartContext';
import { useLang } from '../context/LangContext';
import { colorName } from '../lib/products';
import { useProfile } from '../context/ProfileContext';
import { formatNumber, formatPrice } from '../lib/format';
import { maxPointsFor, pointsOf, pointsPctOf } from '../lib/tiers';
import { useCatalog } from '../context/CatalogContext';
import { Price } from './Price';
import { href } from '../lib/router';
import {
  LIMITS,
  filterName,
  filterHandle,
  filterText,
  finalText,
  normalizeHandle,
  validName,
} from '../lib/validate';
import { AuthRequiredError, ItemsUnavailableError, NameRequiredError, isRateLimited, RateLimitError, saveOrder } from '../lib/forms';
import { Field } from '../pages/ContactPage';
import { Mark } from './Logo';
import { Check } from './Footer';
import { DEFAULT_COUNTRY, isComplete, parsePhone, toE164, type Country } from '../lib/phone';

export function CartDrawer() {
  const { t, lang } = useLang();
  const { items, isOpen, close, remove, setQty, total, baseTotal, count, clear } = useCart();
  const { priceOf } = useCatalog();
  const { profile, session, status: member, refreshStatus, openRegister, updateProfile } = useProfile();
  const profileName = profile?.name?.trim() ?? '';
  const verifiedPhone = profile?.phone ?? '';
  const [checkout, setCheckout] = useState(false);
  const [form, setForm] = useState({ name: '', telegram: '', address: '', comment: '' });
  const [phoneCountry, setPhoneCountry] = useState<Country>(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success'>('idle');
  const [acceptOffer, setAcceptOffer] = useState(false);
  const [usePoints, setUsePoints] = useState(false);
  // Баллы: сколько можно списать в этом заказе и сколько останется оплатить
  const pointsAvailable = session ? maxPointsFor(member, total) : 0;
  const pointsSpent = usePoints ? pointsAvailable : 0;
  const toPay = total - pointsSpent;
  // Баланс и сколько баллов придёт за этот заказ (окончательно — после выполнения, как на сервере)
  const balance = pointsOf(member);
  const earnPct = pointsPctOf(member);
  const earnFor = (sum: number) => Math.round((sum * earnPct) / 100);
  const pointsBox = (pay: number, spent: number) =>
    session && member ? (
      <div className="border border-ink/15 px-4 py-3 font-mono text-[11.5px] space-y-1.5">
        <div className="flex justify-between gap-4">
          <span className="text-ink/70">{t(spent > 0 ? 'points.cart_left' : 'points.cart_balance')}</span>
          <span className="tabular-nums">{formatNumber(balance - spent)}</span>
        </div>
        {earnPct > 0 ? (
          <div className="flex justify-between gap-4">
            <span className="text-ink/70">{t('points.cart_earn').replace('{pct}', String(earnPct))}</span>
            <span className="tabular-nums text-burgundy">+{formatNumber(earnFor(pay))}</span>
          </div>
        ) : (
          <p className="text-mute">{t('points.cart_none')}</p>
        )}
        <p className="text-mute text-[10.5px] leading-[1.5]">
          {t('points.cart_note')}{' '}
          <a href={`${href.terms}#loyalty`} onClick={close} className="underline underline-offset-2">
            {t('points.terms_link')}
          </a>
        </p>
      </div>
    ) : null;

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
      window.addEventListener('keydown', onKey);
      return () => {
        document.body.style.overflow = '';
        window.removeEventListener('keydown', onKey);
      };
    }
    setCheckout(false);
    setStatus('idle');
    setErrors({});
  }, [isOpen, close]);

  // Подставляем данные зарегистрированного клиента
  useEffect(() => {
    if (checkout && profile) {
      setForm((f) => ({
        ...f,
        name: profileName ? filterName(profileName) : f.name,
        telegram: f.telegram || filterHandle(profile.telegram || profile.instagram || ''),
      }));
      if (profile.phone) {
        const p = parsePhone(profile.phone);
        setPhoneCountry(p.country);
        setPhone(p.national);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkout, profile]);

  if (!isOpen) return null;

  const name = (p: (typeof items)[0]['product']) => p[`name_${lang}`];
  const colorLabel = (i: (typeof items)[0]) => colorName(i.product.colors[i.colorIndex], lang, t);

  function validate() {
    const e: Record<string, string> = {};
    if (!validName(profileName || form.name)) e.name = t('cart.error_name');
    if (!verifiedPhone || !isComplete(phone, phoneCountry)) e.phone = t('cart.error_phone');
    if (normalizeHandle(form.telegram) === null) e.telegram = t('cart.error_telegram');
    const addr = finalText(form.address, LIMITS.address);
    if (addr && addr.length < 3) e.address = t('cart.error_address');
    if (!acceptOffer) e.offer = t('cart.offer_required');
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function submitOrder(ev: FormEvent) {
    ev.preventDefault();
    if (!session || !verifiedPhone) return openRegister();
    if (!validate()) return;
    if (isRateLimited('order')) return setErrors({ form: t('common.rate_limit') });
    setStatus('submitting');
    setErrors({});
    try {
      // Имя без профиля: сохраняем его в профиль, дальше оно меняется только там
      if (!profileName && profile) {
        await updateProfile({ name: form.name.trim(), prefs: profile.prefs, marketing: profile.marketing });
      }
      const tg = normalizeHandle(form.telegram) ?? '';
      const comment = finalText(form.comment, LIMITS.comment);
      await saveOrder({
        name: (profileName || form.name).trim(),
        phone: verifiedPhone || toE164(phone, phoneCountry),
        accessToken: session.access_token,
        telegram: tg,
        email: session?.user.email ?? '',
        address: finalText(form.address, LIMITS.address),
        comment,
        total: toPay,
        usePoints: pointsSpent,
        userId: session?.user.id,
        items: items.map((i) => ({
          id: i.product.id,
          name: name(i.product),
          color: colorLabel(i),
          quantity: i.quantity,
          price: priceOf(i.product).final,
        })),
        lang,
      });
      setStatus('success');
      setUsePoints(false);
      refreshStatus();
      clear();
    } catch (err) {
      setStatus('idle');
      if (err instanceof NameRequiredError) {
        setErrors({ form: t('reg.name_required') });
        return openRegister();
      }
      if (err instanceof ItemsUnavailableError) return setErrors({ form: t('cart.error_items') });
      if (err instanceof AuthRequiredError) {
        setErrors({ form: t('cart.login_required') });
        return openRegister();
      }
      setErrors({ form: err instanceof RateLimitError ? t('common.rate_limit') : t('cart.error') });
    }
  }


  return (
    <div className="fixed inset-0 z-[110] flex justify-end" role="dialog" aria-modal="true" aria-label={t('cart.title')}>
      <div className="absolute inset-0 bg-navy/30 backdrop-blur-[10px] animate-fade-in" onClick={close} />

      <aside className="relative w-full sm:w-[440px] h-full bg-paper flex flex-col animate-slide-right border-l border-ink/10 pt-safe">
        <div className="h-header shrink-0 flex items-center justify-between px-5 border-b border-ink/10">
          <div className="flex items-center gap-3 nav-caps">
            {checkout && status !== 'success' && (
              <button onClick={() => setCheckout(false)} className="link-u">
                ← {t('cart.back')}
              </button>
            )}
            {!checkout && (
              <span>
                {t('cart.title')} ({count})
              </span>
            )}
          </div>
          <button
            onClick={close}
            className="w-9 h-9 flex items-center justify-center hover:rotate-45 transition-transform duration-300"
            aria-label={t('common.close')}
          >
            <Mark size={20} />
          </button>
        </div>

        {status === 'success' ? (
          <div className="flex-1 flex flex-col justify-center px-8">
            <Mark size={30} />
            <h2 className="font-mono text-[20px] mt-8">{t('cart.success_title')}</h2>
            <p className="font-mono text-[13px] text-ink/70 mt-4 leading-[1.7]">{t('cart.success')}</p>
            <button onClick={close} className="btn-ink mt-10">
              OK
            </button>
          </div>
        ) : checkout && (!session || !verifiedPhone) ? (
          <div className="flex-1 flex flex-col justify-center px-8">
            <h2 className="nav-caps text-[19px]">{t('cart.checkout')}</h2>
            <p className="font-mono text-[13px] text-ink/70 mt-4 leading-[1.7]">{t('cart.login_required')}</p>
            <button onClick={openRegister} className="btn-ink mt-10">
              {t('cart.login_button')}
            </button>
          </div>
        ) : checkout ? (
          <form onSubmit={submitOrder} noValidate className="flex-1 overflow-y-auto px-5 py-8 space-y-7">
            <h2 className="nav-caps text-[19px]">{t('cart.checkout')}</h2>
            <Field label={t('cart.name')} error={errors.name}>
              {profileName ? (
                <div className="flex items-center justify-between gap-3 h-11 border-b border-ink/20 font-mono text-[13px]">
                  <span className="truncate">{profileName}</span>
                  <button type="button" onClick={openRegister} className="text-[11px] text-mute link-u whitespace-nowrap">
                    {t('cart.edit_in_profile')}
                  </button>
                </div>
              ) : (
                <input
                  className="field"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: filterName(e.target.value) })}
                  maxLength={LIMITS.name}
                  autoComplete="name"
                />
              )}
            </Field>
            <Field label={t('cart.phone')} error={errors.phone}>
              <div className="flex items-center justify-between h-11 border-b border-ink/20 font-mono text-[13px]">
                <span>
                  +{phoneCountry.dial} {phone}
                </span>
                <span className="text-[11px] text-mute">✓ {t('cart.phone_verified')}</span>
              </div>
            </Field>
            <Field label={t('cart.telegram')} error={errors.telegram}>
              <div
                className={`flex items-center border-b transition-colors ${
                  errors.telegram ? 'border-red-700' : 'border-ink/40 focus-within:border-ink'
                }`}
              >
                <span className="font-mono text-[13px] text-ink/70 pr-1 select-none" aria-hidden="true">
                  @
                </span>
                <input
                  className="flex-1 min-w-0 h-11 bg-transparent font-mono text-[13px] placeholder:text-mute focus:outline-none"
                  value={form.telegram}
                  onChange={(e) => setForm({ ...form, telegram: filterHandle(e.target.value) })}
                  placeholder="username"
                  maxLength={LIMITS.telegram}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </div>
            </Field>
            <Field label={t('cart.address')} error={errors.address}>
              <input
                className="field"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: filterText(e.target.value, LIMITS.address) })}
                maxLength={LIMITS.address}
                autoComplete="street-address"
              />
            </Field>
            <Field label={t('cart.comment')}>
              <textarea
                className="field h-auto py-2 resize-none"
                rows={3}
                value={form.comment}
                onChange={(e) => setForm({ ...form, comment: filterText(e.target.value, LIMITS.comment) })}
                maxLength={LIMITS.comment}
              />
            </Field>

            <div className="bg-fog p-4 font-mono text-[12px] space-y-1.5">
              {items.map((i) => (
                <div key={i.id} className="flex justify-between gap-4">
                  <span>
                    {name(i.product)} ×{i.quantity}
                  </span>
                  <span className="whitespace-nowrap">{formatPrice(priceOf(i.product).final * i.quantity, lang)}</span>
                </div>
              ))}
              {pointsSpent > 0 && (
                <div className="flex justify-between gap-4 pt-2 mt-2 border-t border-ink/20">
                  <span>{t('points.applied')}</span>
                  <span className="whitespace-nowrap">−{formatPrice(pointsSpent, lang)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 mt-2 border-t border-ink/20 text-[13px] font-medium">
                <span>{t(pointsSpent > 0 ? 'points.to_pay' : 'cart.total')}</span>
                <span className="whitespace-nowrap">{formatPrice(toPay, lang)}</span>
              </div>
            </div>

            {pointsAvailable > 0 && (
              <label className="flex items-start gap-2 font-mono text-[11px] leading-[1.5] cursor-pointer select-none">
                <input type="checkbox" checked={usePoints} onChange={(e) => setUsePoints(e.target.checked)} className="sr-only peer" />
                <span className="peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 rounded-full mt-[2px]">
                  <Check checked={usePoints} />
                </span>
                <span>
                  {t('points.spend').replace('{n}', formatNumber(pointsAvailable))}
                  <span className="block text-mute">{t('points.spend_note')}</span>
                </span>
              </label>
            )}

            {pointsBox(toPay, pointsSpent)}

            <div>
              <label className="flex items-start gap-2 font-mono text-[11px] leading-[1.5] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptOffer}
                  onChange={(e) => setAcceptOffer(e.target.checked)}
                  className="sr-only peer"
                />
                <span className="peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 rounded-full mt-[2px]">
                  <Check checked={acceptOffer} />
                </span>
                <span>
                  {t('cart.offer_pre')}{' '}
                  <a href={href.terms} target="_blank" rel="noopener" className="underline underline-offset-2">
                    {t('cart.offer_link')}
                  </a>{' '}
                  {t('cart.offer_post')}
                </span>
              </label>
              {errors.offer && <p className="font-mono text-[11px] text-red-700 mt-1.5 pl-[22px]">{errors.offer}</p>}
            </div>

            {errors.form && <p className="font-mono text-[12px] text-red-700">{errors.form}</p>}
            <button type="submit" disabled={status === 'submitting'} className="btn-ink">
              {status === 'submitting' ? t('cart.submitting') : t('cart.submit')}
            </button>
          </form>
        ) : items.length === 0 ? (
          <div className="flex-1 flex flex-col justify-center px-8">
            <p className="font-mono text-[14px]">{t('cart.empty')}</p>
            <a href={href.home} onClick={close} className="btn-line mt-8">
              {t('cart.continue')}
            </a>
          </div>
        ) : (
          <>
            <ul className="flex-1 overflow-y-auto divide-y divide-ink/10">
              {items.map((i) => (
                <li key={i.id} className="flex gap-4 p-5">
                  <a href={href.product(i.product.id)} onClick={close} className="shrink-0">
                    <img src={i.product.image} alt={name(i.product)} className="w-[84px] aspect-[4/5] object-cover bg-paper" />
                  </a>
                  <div className="flex-1 min-w-0 flex flex-col">
                    <p className="font-display uppercase text-[14px] leading-tight">{name(i.product)}</p>
                    <p className="font-mono text-[11px] text-ink/70 mt-1">{colorLabel(i)}</p>
                    <p className="font-mono text-[12px] mt-1">
                      <Price base={i.product.price * i.quantity} final={priceOf(i.product).final * i.quantity} />
                    </p>
                    <div className="mt-auto pt-3 flex items-center justify-between">
                      <div className="flex items-center border border-ink/30 font-mono text-[12px]">
                        <button onClick={() => setQty(i.id, i.quantity - 1)} className="w-7 h-7 hover:bg-fog" aria-label="−">
                          −
                        </button>
                        <span className="w-7 text-center">{i.quantity}</span>
                        <button onClick={() => setQty(i.id, i.quantity + 1)} className="w-7 h-7 hover:bg-fog" aria-label="+">
                          +
                        </button>
                      </div>
                      <button onClick={() => remove(i.id)} className="font-mono text-[11px] text-ink/70 link-u">
                        {t('cart.remove')}
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="border-t border-ink/10 px-5 pt-4 pb-safe space-y-4 shrink-0">
              <div className="flex items-baseline justify-between">
                <span className="nav-caps">{t('cart.total')}</span>
                <Price base={baseTotal} final={total} className="font-mono text-[15px]" />
              </div>
              {pointsBox(total, 0)}
              <button onClick={() => setCheckout(true)} className="btn-ink">
                {t('cart.checkout')}
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
