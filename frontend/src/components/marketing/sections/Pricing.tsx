'use client';

import '@/app/marketing-sections/pricing.css';
import '@/app/marketing-sections/lang-select.css';
import { useEffect, useId, useState } from 'react';
import { IconChevronDown, IconCoins } from '@tabler/icons-react';
import { browserApiBase } from '@/lib/site-public';
import { useMkt } from '../context';
import { cx } from '../config';
import { Button, CheckList, Container, GlowCard, Section, SectionHeader, reveal } from '../primitives';
import {
  CREDIT_RATES,
  DAYS_PER_MONTH,
  aboutCount,
  monthlyCredits,
  pickPlan,
  type CreditPlanId,
  type TopupPack,
} from './creditRates';
import {
  DISPLAY_CURRENCIES,
  convertInr,
  convertUsd,
  currencyName,
  formatMoney,
  priceListFor,
  useDisplayCurrency,
  type DisplayCurrency,
} from '@/lib/display-currency';

/* Three plans and monthly AI credits (landing spec §5), in two price lists: India in INR (Razorpay
 * review needs these on the site; they are the server render and the first paint) and every other
 * country in US dollars. A visitor abroad sees the USD list, converted to their own currency as an
 * estimate with a "you pay in US dollars" note (lib/display-currency.ts). Prices, limits and
 * credits come from the super admin's settings (System Console → Plans / AI platform → Credits) via
 * GET /public/billing-plans (?currency=USD for the dollar list); the shipped numbers below show
 * until it loads. The Growth card is featured. */
type PlanId = CreditPlanId;

/** GST on Leadhood plans (SaaS, 18%); Razorpay charges the price with GST (backend billing-plans.ts). */
const GST_RATE = 0.18;
type PlanNumbers = { monthly: number; yearly: number; users: number; whatsappNumbers: number; aiCredits: number };
type PriceList = 'INR' | 'USD';
type PricingNumbers = {
  /** The currency these prices are in (and are billed in). */
  list: PriceList;
  plans: Record<PlanId, PlanNumbers>;
  trialCredits: number;
  topupPacks: TopupPack[];
  topupValidityDays: number;
};

const DEFAULT_NUMBERS: PricingNumbers = {
  list: 'INR',
  plans: {
    starter: { monthly: 2999, yearly: 29990, users: 3, whatsappNumbers: 1, aiCredits: 3000 },
    growth: { monthly: 6999, yearly: 69990, users: 10, whatsappNumbers: 3, aiCredits: 7000 },
    business: { monthly: 14999, yearly: 149990, users: 25, whatsappNumbers: 5, aiCredits: 15000 },
  },
  trialCredits: 1000,
  topupPacks: [
    { priceInr: 2000, credits: 3000 },
    { priceInr: 5000, credits: 7500 },
    { priceInr: 10000, credits: 15000 },
  ],
  topupValidityDays: 365,
};

/** Shipped US dollar list (workspaces outside India; no GST added). TopupPack.priceInr holds the price in `list`. */
const DEFAULT_NUMBERS_USD: PricingNumbers = {
  list: 'USD',
  plans: {
    starter: { monthly: 100, yearly: 1000, users: 3, whatsappNumbers: 1, aiCredits: 10000 },
    growth: { monthly: 229, yearly: 2290, users: 10, whatsappNumbers: 3, aiCredits: 23000 },
    business: { monthly: 499, yearly: 4990, users: 25, whatsappNumbers: 5, aiCredits: 50000 },
  },
  trialCredits: 1000,
  topupPacks: [
    { priceInr: 25, credits: 2500 },
    { priceInr: 60, credits: 6000 },
    { priceInr: 120, credits: 12000 },
  ],
  topupValidityDays: 365,
};

const PLANS = [
  { id: 'starter', name: 'planStarter', tag: 'planStarterTag', items: ['cpStarter1', 'cpStarter2', 'cpStarter3'] },
  { id: 'growth', name: 'planGrowth', tag: 'planGrowthTag', items: ['cpGrowth1', 'cpGrowth2', 'cpGrowth3'] },
  { id: 'business', name: 'planTeam', tag: 'planTeamTag', items: ['cpBusiness1', 'cpBusiness2', 'cpBusiness3'] },
] as const;

const PLAN_NAME: Record<PlanId, 'planStarter' | 'planGrowth' | 'planTeam'> = {
  starter: 'planStarter',
  growth: 'planGrowth',
  business: 'planTeam',
};

const BUYS = [
  { label: 'cpBuyChat', rate: CREDIT_RATES.chat },
  { label: 'cpBuyPhoto', rate: CREDIT_RATES.photo },
  { label: 'cpBuyVideo', rate: CREDIT_RATES.shortVideo },
  { label: 'cpBuyClip', rate: CREDIT_RATES.aiClip },
] as const;

const SLIDERS = [
  { key: 'chats', label: 'cpCalcChats', max: 300, step: 5, initial: 40 },
  { key: 'photos', label: 'cpCalcPhotos', max: 500, step: 10, initial: 50 },
  { key: 'videos', label: 'cpCalcVideos', max: 100, step: 1, initial: 10 },
] as const;
type SliderKey = (typeof SLIDERS)[number]['key'];

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
/**
 * A price of `list` shown to the visitor: rupees as they are (India), US dollars exact in USD and
 * as a rounded estimate in any other currency.
 */
const money = (amount: number, list: PriceList, currency: DisplayCurrency, small = false) =>
  list === 'INR'
    ? formatMoney(convertInr(amount, 'INR', small), 'INR')
    : formatMoney(convertUsd(amount, currency, small), currency);
const count = (n: number) => n.toLocaleString('en-IN');

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));

/** The users · numbers line goes first on Starter and after "Everything in …" on the bigger plans. */
const withSeats = (items: string[], seats: string, id: PlanId) =>
  id === 'starter' ? [seats, ...items] : [items[0], seats, ...items.slice(1)];

type PublicPlanRow = {
  id: PlanId;
  users: number;
  whatsappNumbers: number;
  monthly: { price: number };
  yearly: { price: number };
  aiCredits?: number;
  trialCredits?: number;
  /** `price` is in the list's currency (older backends send only priceInr). */
  topupPacks?: Array<{ price?: number; priceInr?: number; credits: number }>;
  topupValidityDays?: number;
};

/** Plan numbers from the public plans endpoint; the shipped numbers until (or if) it fails. */
function usePlanNumbers(list: PriceList): PricingNumbers {
  const [loaded, setLoaded] = useState<Partial<Record<PriceList, PricingNumbers>>>({});
  useEffect(() => {
    let cancelled = false;
    const usd = list !== 'INR';
    const base = usd ? DEFAULT_NUMBERS_USD : DEFAULT_NUMBERS;
    fetch(`${browserApiBase()}/public/billing-plans${usd ? '?currency=USD' : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((rows: Array<PublicPlanRow & { currency?: string }> | null) => {
        if (cancelled || !Array.isArray(rows)) return;
        // A backend from before the dollar list ignores ?currency and answers in rupees: keep the
        // shipped dollar numbers instead of showing rupee amounts as dollars.
        if (usd && !rows.some((r) => /^usd$/i.test(String(r.currency)))) return;
        const next: PricingNumbers = { ...base, plans: { ...base.plans } };
        for (const p of rows) {
          if (!(p.id in next.plans)) continue;
          next.plans[p.id] = {
            monthly: p.monthly.price,
            yearly: p.yearly.price,
            users: p.users,
            whatsappNumbers: p.whatsappNumbers,
            // Older backends send no credits: keep the shipped number.
            aiCredits: typeof p.aiCredits === 'number' ? p.aiCredits : base.plans[p.id].aiCredits,
          };
          if (typeof p.trialCredits === 'number') next.trialCredits = p.trialCredits;
          if (Array.isArray(p.topupPacks)) {
            next.topupPacks = p.topupPacks.map((x) => ({ priceInr: x.price ?? x.priceInr ?? 0, credits: x.credits }));
          }
          if (typeof p.topupValidityDays === 'number') next.topupValidityDays = p.topupValidityDays;
        }
        setLoaded((prev) => ({ ...prev, [list]: next }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [list]);
  return loaded[list] ?? (list === 'INR' ? DEFAULT_NUMBERS : DEFAULT_NUMBERS_USD);
}

/** Three sliders → credits a month → the plan that fits (or Business + a top-up). */
function CreditCalculator({ numbers, currency }: { numbers: PricingNumbers; currency: DisplayCurrency }) {
  const { t } = useMkt();
  const uid = useId();
  const [values, setValues] = useState<Record<SliderKey, number>>({
    chats: SLIDERS[0].initial,
    photos: SLIDERS[1].initial,
    videos: SLIDERS[2].initial,
  });
  const need = monthlyCredits(values.chats, values.photos, values.videos);
  const credits = {
    starter: numbers.plans.starter.aiCredits,
    growth: numbers.plans.growth.aiCredits,
    business: numbers.plans.business.aiCredits,
  };
  const pick = pickPlan(need, credits, numbers.topupPacks);
  const verdict =
    pick.kind === 'plan'
      ? fill(t('cpCalcFits'), { plan: t(PLAN_NAME[pick.plan]) })
      : fill(t(pick.packs === 1 ? 'cpCalcTopup' : 'cpCalcTopups'), { price: money(pick.priceInr, numbers.list, currency) });
  const href = `/register?plan=${pick.kind === 'plan' ? pick.plan : 'business'}`;

  return (
    <div className="mkt-plans-calc" role="group" aria-labelledby={`${uid}-title`}>
      <div className="mkt-plans-calc-head">
        <h3 id={`${uid}-title`} className="mkt-plans-subtitle">
          {t('cpCalcTitle')}
        </h3>
        <p className="mkt-plans-muted">{t('cpCalcLead')}</p>
      </div>
      <div className="mkt-plans-calc-body">
        <div className="mkt-plans-sliders">
          {SLIDERS.map((s) => {
            const id = `${uid}-${s.key}`;
            return (
              <div key={s.key} className="mkt-plans-slider">
                <div className="mkt-plans-slider-row">
                  <label htmlFor={id}>{t(s.label)}</label>
                  <output htmlFor={id} className="mkt-plans-slider-value">
                    {count(values[s.key])}
                  </output>
                </div>
                <input
                  id={id}
                  type="range"
                  min={0}
                  max={s.max}
                  step={s.step}
                  value={values[s.key]}
                  onChange={(e) => setValues((v) => ({ ...v, [s.key]: Number(e.target.value) }))}
                />
              </div>
            );
          })}
        </div>
        <div className="mkt-plans-calc-result">
          <p className="mkt-plans-calc-live" aria-live="polite" aria-atomic="true">
            <span className="mkt-plans-calc-credits">{fill(t('cpCalcResult'), { n: count(need) })}</span>
            <span className="mkt-plans-calc-verdict">{verdict}</span>
          </p>
          <p className="mkt-plans-muted">{fill(t('cpCalcTrial'), { n: count(numbers.trialCredits) })}</p>
          <Button arrow href={href} variant="primary">
            {t('cpCta')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Pricing (#pricing), landing spec §5. Three GlowCard articles with the monthly credits big
 * (Growth featured: rotating conic border, the one loop here), then "What credits buy", the credit
 * calculator and the rules. Each CTA opens sign-up with that plan picked.
 */
/** Currency picker pill (same look as the language picker); every currency with its local name. */
function CurrencySelect({ currency, onChange }: { currency: DisplayCurrency; onChange: (c: DisplayCurrency) => void }) {
  const { t, locale } = useMkt();
  return (
    <span className="mkt-topbar-lang">
      <IconCoins size={16} stroke={1.75} aria-hidden="true" className="mkt-topbar-lang-globe" />
      <select
        className="mkt-topbar-lang-select"
        aria-label={t('cpCurrencyLabel')}
        value={currency}
        onChange={(e) => {
          const next = DISPLAY_CURRENCIES.find((c) => c === e.target.value);
          if (next) onChange(next);
        }}
      >
        {DISPLAY_CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {`${c} · ${currencyName(c, locale)}`}
          </option>
        ))}
      </select>
      <IconChevronDown size={14} stroke={2} aria-hidden="true" className="mkt-topbar-lang-chev" />
    </span>
  );
}

export default function Pricing() {
  const { t } = useMkt();
  const [currency, setCurrency] = useDisplayCurrency();
  // India's list in rupees; the US dollar list for every other currency.
  const list = priceListFor(currency);
  const numbers = usePlanNumbers(list);
  const abroad = list !== 'INR';
  const dollars = (n: number) => formatMoney(n, list === 'INR' ? 'INR' : 'USD');
  const smallestPack = numbers.topupPacks.reduce<TopupPack | null>(
    (a, b) => (!a || b.priceInr < a.priceInr ? b : a),
    null,
  );
  const validityMonths = Math.max(1, Math.round(numbers.topupValidityDays / 30.4));
  return (
    <Section id="pricing" labelledBy="mkt-h-pricing" className="mkt-plans">
      <Container>
        <SectionHeader
          id="mkt-h-pricing"
          title={t('cpTitle')}
          lead={fill(t('cpLead'), { daily: money(numbers.plans.growth.monthly / DAYS_PER_MONTH, list, currency, true) })}
          align="center"
        />
        <div className="mkt-plans-currency">
          <CurrencySelect currency={currency} onChange={setCurrency} />
          {abroad && !/^usd$/i.test(currency) ? (
            <p className="mkt-plans-muted">{fill(t('cpCurrencyNote'), { currency })}</p>
          ) : null}
        </div>
        <div className="mkt-plans-grid">
          {PLANS.map((plan, i) => {
            const featured = plan.id === 'growth';
            const n = numbers.plans[plan.id];
            const free = Math.round(12 - n.yearly / n.monthly);
            const seats = fill(t(n.whatsappNumbers === 1 ? 'planSeatsOneNumber' : 'planSeats'), {
              users: n.users,
              numbers: n.whatsappNumbers,
            });
            const headingId = `mkt-h-plan-${plan.id}`;
            return (
              <GlowCard
                as="article"
                key={plan.id}
                variant={featured ? 'featured' : 'default'}
                className={cx('mkt-plans-card', featured && 'mkt-plans-card--featured')}
                aria-labelledby={headingId}
                {...reveal(i)}
              >
                <h3 id={headingId} className="mkt-plans-name">
                  {t(plan.name)}
                </h3>
                <p className="mkt-plans-tag">{fill(t(plan.tag), { users: n.users })}</p>
                <p className="mkt-plans-price">
                  {money(n.monthly, list, currency)}
                  <span className="mkt-plans-per">{t('pricePerMonth')}</span>
                </p>
                <p className="mkt-plans-gst">
                  {abroad
                    ? fill(t('cpBilledUsd'), { price: dollars(n.monthly) })
                    : fill(t('planGst'), { total: rupees(Math.round(n.monthly * (1 + GST_RATE))) })}
                </p>
                <p className="mkt-plans-yearly">
                  {fill(t(abroad ? 'planYearlyUsd' : 'planYearly'), { price: money(n.yearly, list, currency) })}
                  {free >= 1 ? ` ${fill(t('planMonthsFree'), { n: free })}` : ''}
                </p>
                <p className="mkt-plans-credits">{fill(t('cpCredits'), { n: count(n.aiCredits) })}</p>
                <p className="mkt-plans-about">
                  {fill(t('cpAbout'), {
                    chats: count(aboutCount(n.aiCredits, CREDIT_RATES.chat)),
                    photos: count(aboutCount(n.aiCredits, CREDIT_RATES.photo)),
                    videos: count(aboutCount(n.aiCredits, CREDIT_RATES.shortVideo)),
                  })}{' '}
                  {t('cpMix')}
                </p>
                <div className="mkt-plans-rule" aria-hidden="true" />
                <CheckList items={withSeats(plan.items.map((k) => t(k)), seats, plan.id)} className="mkt-plans-list" />
                <Button
                  block
                  arrow
                  href={`/register?plan=${plan.id}`}
                  variant={featured ? 'primary' : 'secondary'}
                  className="mkt-plans-cta"
                >
                  {t('cpCta')}
                </Button>
              </GlowCard>
            );
          })}
        </div>
        <p className="mkt-plans-note">{t('cpYearlySame')}</p>

        <div className="mkt-plans-buys" aria-labelledby="mkt-h-plans-buys" role="group">
          <h3 id="mkt-h-plans-buys" className="mkt-plans-subtitle">
            {t('cpBuyTitle')}
          </h3>
          <ul className="mkt-plans-buys-list">
            {BUYS.map((b) => (
              <li key={b.label} className="mkt-plans-buy">
                <span className="mkt-plans-buy-cost">{fill(t('cpBuyCost'), { n: b.rate })}</span>
                <span className="mkt-plans-buy-label">{t(b.label)}</span>
              </li>
            ))}
          </ul>
          <p className="mkt-plans-muted">{t('cpBuyNote')}</p>
        </div>

        <CreditCalculator numbers={numbers} currency={currency} />

        <div className="mkt-plans-rules" role="group" aria-labelledby="mkt-h-plans-rules">
          <h3 id="mkt-h-plans-rules" className="mkt-plans-subtitle">
            {t('cpRulesTitle')}
          </h3>
          <CheckList
            className="mkt-plans-list"
            items={[
              t('cpRuleReset'),
              ...(smallestPack
                ? [fill(t('cpRuleTopup'), { price: money(smallestPack.priceInr, list, currency), months: validityMonths })]
                : []),
              t('cpRuleZero'),
              t('cpRuleMeta'),
            ]}
          />
        </div>
        <p className="mkt-plans-note">{t(abroad ? 'pricingNoteUsd' : 'pricingNote')}</p>
      </Container>
    </Section>
  );
}
