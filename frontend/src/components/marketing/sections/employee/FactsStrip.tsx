'use client';

import '@/app/marketing-sections/employee.css';
import type { LandingKey } from '@/i18n/landing';
import { useMkt } from '../../context';

/** Plain facts under the hero (spec §3 item 2). Facts, not counters: nothing animates. */
const FACTS = [1, 2, 3, 4] as const;

export default function FactsStrip() {
  const { t } = useMkt();
  return (
    <section className="mkt-emp-facts" aria-label={t('empFactsLabel')}>
      <div className="mkt-container">
        <ul className="mkt-list mkt-emp-facts-list">
          {FACTS.map((n) => (
            <li key={n} className="mkt-emp-fact">
              <span className="mkt-emp-fact-value">
                {t(`empFact${n}Value` as LandingKey)}
              </span>
              <span className="mkt-emp-fact-label">
                {t(`empFact${n}Label` as LandingKey)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
