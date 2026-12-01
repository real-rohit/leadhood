'use client';

import '@/app/marketing-sections/employee.css';
import { useEffect, useState } from 'react';
import { browserApiBase } from '@/lib/site-public';
import type { LandingKey } from '@/i18n/landing';
import { cx } from '../../config';
import { useMkt } from '../../context';
import { Button, Container, Section } from '../../primitives';

/*
 * The cost of a team, today and with Leadhood (#cost). The owner's argument: the team stays, but
 *   - a few jobs go to the AI (no hire needed): follow-ups, video, ads, website, data entry,
 *     the sales manager's chasing, and the paid business advisor (the owner talks decisions
 *     through with ChatGPT / Claude over MCP, on live numbers);
 *   - the skilled, expensive roles go to juniors who follow Leadhood's tasks.
 * One compact table: each job, its pay today and with Leadhood (both editable), and who does it.
 *
 * Default salaries are typical tier 2-3 city pay (Jaipur, Indore, Lucknow; Indeed, Payscale,
 * apna; checked 2026-11-12, plus the owner's own numbers: telecaller 15k, social media 18k,
 * factory manager 20k). Freelancer / agency / consultant fees are our estimate of a small
 * retainer; junior pay is entry-level pay (~10-15k).
 */
type Who = 'ai' | 'junior';
const ROLES: { key: string; today: number; withUs: number; who: Who }[] = [
  { key: 'Sales', today: 25000, withUs: 12000, who: 'junior' },
  { key: 'Followup', today: 15000, withUs: 0, who: 'ai' },
  { key: 'Social', today: 18000, withUs: 10000, who: 'junior' },
  { key: 'Video', today: 18000, withUs: 0, who: 'ai' },
  { key: 'Ads', today: 15000, withUs: 0, who: 'ai' },
  { key: 'Website', today: 10000, withUs: 0, who: 'ai' },
  { key: 'Data', today: 12000, withUs: 0, who: 'ai' },
  { key: 'Factory', today: 25000, withUs: 15000, who: 'junior' },
  { key: 'Manager', today: 45000, withUs: 0, who: 'ai' },
  { key: 'Advisor', today: 25000, withUs: 0, who: 'ai' },
];
const JOBS = [
  'Enquiry',
  'Followup',
  'Quote',
  'Social',
  'Video',
  'Ads',
  'Website',
  'Factory',
  'Data',
  'Team',
  'Advice',
] as const;

/** Growth plan price per month before GST; the live price from /public/billing-plans replaces it. */
const DEFAULT_GROWTH = 6999;

function useGrowthPrice(): number {
  const [price, setPrice] = useState(DEFAULT_GROWTH);
  useEffect(() => {
    let cancelled = false;
    fetch(`${browserApiBase()}/public/billing-plans`)
      .then((r) => (r.ok ? r.json() : null))
      .then((rows: Array<{ id: string; monthly?: { price?: number } }> | null) => {
        const p = Array.isArray(rows) ? rows.find((r) => r.id === 'growth')?.monthly?.price : undefined;
        if (!cancelled && typeof p === 'number' && p > 0) setPrice(p);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return price;
}

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));

function SalaryInput({
  label,
  value,
  onChange,
  zero = false,
  track,
}: {
  label: string;
  /** Website analytics: which salary box this is (first edit per visit is counted). */
  track?: string;
  value: number;
  onChange: (v: number) => void;
  /** Show 0 as "0" (a job that needs no hire) instead of an empty box. */
  zero?: boolean;
}) {
  return (
    <span className="mkt-emp-cost-pay">
      <span className="mkt-emp-cost-cur" aria-hidden="true">
        ₹
      </span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        step={500}
        value={value || (zero ? 0 : '')}
        aria-label={label}
        data-track-detail={track}
        onChange={(e) => onChange(Math.max(0, Math.min(1_000_000, Number(e.currentTarget.value) || 0)))}
      />
    </span>
  );
}

const TAG: Record<Who, LandingKey> = {
  ai: 'empCostTagAi',
  junior: 'empCostTagJunior',
};

export default function CostCompare() {
  const { t, locale } = useMkt();
  const growth = useGrowthPrice();
  const [pay, setPay] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      ROLES.flatMap((r) => [
        [r.key, r.today],
        [`${r.key}New`, r.withUs],
      ]),
    ),
  );
  const [off, setOff] = useState<Record<string, boolean>>({});
  const nf = locale === 'hi' ? 'hi-IN' : 'en-IN';
  const rupees = (n: number) => `₹${Math.round(n).toLocaleString(nf)}`;
  const k = (key: string) => t(`empCost${key}` as LandingKey);
  const set = (key: string) => (v: number) => setPay((p) => ({ ...p, [key]: v }));

  const on = ROLES.filter((r) => !off[r.key]);
  const today = on.reduce((sum, r) => sum + (pay[r.key] || 0), 0);
  const ours = on.reduce((sum, r) => sum + (pay[`${r.key}New`] || 0), 0) + growth;
  const less = Math.max(0, today - ours);
  const yearLakh = ((less * 12) / 100000).toLocaleString(nf, { maximumFractionDigits: 1 });
  const times = ours > 0 ? Math.floor((today / ours) * 10) / 10 : 0;

  // The heading uses the default team, so it does not jump while someone types.
  const defaultToday = ROLES.reduce((s, r) => s + r.today, 0);
  const defaultOurs = ROLES.reduce((s, r) => s + r.withUs, 0) + growth;

  return (
    <Section id="cost" labelledBy="mkt-h-cost" className="mkt-emp-cost">
      <Container>
        <header className="mkt-emp-head">
          <h2 id="mkt-h-cost" className="mkt-h2 mkt-emp-h2">
            {fill(t('empCostTitle'), { usual: rupees(defaultToday), ours: rupees(defaultOurs) })}
          </h2>
          <p className="mkt-lead mkt-emp-lead">{t('empCostLead')}</p>
        </header>

        <div className="mkt-emp-ct">
          <div className="mkt-emp-ct-head" aria-hidden="true">
            <span>{t('empCostColJob')}</span>
            <span>{t('empCostColToday')}</span>
            <span>{t('empCostNewKind')}</span>
            <span />
          </div>
          <ul className="mkt-list">
            {ROLES.map((r) => (
              <li key={r.key} className={cx('mkt-emp-ct-row', off[r.key] && 'is-off')}>
                <label className="mkt-emp-ct-pick">
                  <input
                    type="checkbox"
                    data-track-detail={r.key}
                    checked={!off[r.key]}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      setOff((o) => ({ ...o, [r.key]: !checked }));
                    }}
                  />
                  <span>{k(`Role${r.key}`)}</span>
                </label>
                <SalaryInput
                  label={fill(t('empCostSalaryOf'), { role: k(`Role${r.key}`) })}
                  value={pay[r.key]}
                  track={r.key}
                  onChange={set(r.key)}
                />
                <SalaryInput
                  label={fill(t('empCostNewSalaryOf'), { role: k(`Role${r.key}`) })}
                  value={pay[`${r.key}New`]}
                  track={`${r.key}New`}
                  onChange={set(`${r.key}New`)}
                  zero
                />
                <p className="mkt-emp-ct-now">
                  <span className={`mkt-emp-ct-tag mkt-emp-ct-tag--${r.who}`}>{t(TAG[r.who])}</span>
                  {k(`Now${r.key}`)}
                </p>
              </li>
            ))}
          </ul>

          <div className="mkt-emp-ct-foot">
            <p className="mkt-emp-ct-sum">
              <span>{t('empCostTodayTotal')}</span>
              <strong>
                {rupees(today)}
                <small>{t('empCostPerMonth')}</small>
              </strong>
            </p>
            <p className="mkt-emp-ct-sum mkt-emp-ct-sum--new">
              <span>
                {t('empCostNewTotal')}
                <small className="mkt-emp-ct-parts">{fill(t('empCostVentaiqPart'), { n: rupees(growth) })}</small>
              </span>
              <strong>
                {rupees(ours)}
                <small>{t('empCostPerMonth')}</small>
              </strong>
            </p>
          </div>
        </div>

        <div className="mkt-emp-vs-result" aria-live="polite">
          {less > 0 ? (
            <div>
              <p className="mkt-emp-vs-save">{fill(t('empCostLess'), { n: rupees(less) })}</p>
              <p className="mkt-emp-vs-year">
                {fill(t('empCostYear'), { n: yearLakh })}
                {times >= 1.5 ? ` ${fill(t('empCostTimes'), { n: times.toLocaleString(nf) })}` : ''}
              </p>
            </div>
          ) : (
            <p className="mkt-emp-vs-year">{t('empCostNone')}</p>
          )}
          <Button variant="primary" size="lg" arrow href="/register?plan=growth">
            {t('empHeroCta')}
          </Button>
        </div>

        <h3 className="mkt-emp-jbj-title">{t('empCostWhyTitle')}</h3>
        <ul className="mkt-list mkt-emp-why">
          {[1, 2, 3].map((n) => (
            <li key={n} className="mkt-emp-why-item">
              <h4 className="mkt-emp-why-title">{k(`Why${n}Title`)}</h4>
              <p className="mkt-emp-why-body">{k(`Why${n}Body`)}</p>
            </li>
          ))}
        </ul>

        <details className="mkt-emp-jbj-more">
          <summary>{t('empCostJobsTitle')}</summary>
          <ul className="mkt-list mkt-emp-jbj">
            <li className="mkt-emp-jbj-head" aria-hidden="true">
              <span />
              <span>{t('empCostToday')}</span>
              <span>{t('empCostNewKind')}</span>
            </li>
            {JOBS.map((j) => (
              <li key={j} className="mkt-emp-jbj-row">
                <h4 className="mkt-emp-jbj-job">{k(`Job${j}`)}</h4>
                <p className="mkt-emp-jbj-today">
                  <span className="mkt-emp-jbj-label">{t('empCostToday')}</span>
                  {k(`Job${j}Today`)}
                </p>
                <p className="mkt-emp-jbj-new">
                  <span className="mkt-emp-jbj-label">{t('empCostNewKind')}</span>
                  {k(`Job${j}New`)}
                </p>
              </li>
            ))}
          </ul>
        </details>
        <p className="mkt-emp-cost-team">{t('empCostTeam')}</p>
        <p className="mkt-emp-cost-note">{t('empCostNote')}</p>
      </Container>
    </Section>
  );
}
