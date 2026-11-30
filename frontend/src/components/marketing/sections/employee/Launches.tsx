'use client';

import '@/app/marketing-sections/employee.css';
import { IconAt, IconForms, IconMailFast, IconWorldWww, type Icon } from '@tabler/icons-react';
import type { LandingKey } from '@/i18n/landing';
import { useMkt } from '../../context';
import { Container, MktLink, Section } from '../../primitives';

/*
 * "New in Leadhood" (#new): the latest big launches, each linking to its own feature page
 * (/features/<slug> in lib/marketing-pages.ts). CLAUDE.md "New features go on the landing page":
 * big launches get a card here and a feature page. Every line must match what is live.
 */
const LAUNCHES: { key: string; icon: Icon; slug: string }[] = [
  { key: 'Email', icon: IconMailFast, slug: 'email-marketing' },
  { key: 'Domains', icon: IconAt, slug: 'email-from-your-domain' },
  { key: 'AppDomain', icon: IconWorldWww, slug: 'your-own-domain' },
  { key: 'Forms', icon: IconForms, slug: 'website-forms-landing-pages' },
];

export default function Launches() {
  const { t } = useMkt();
  return (
    <Section id="new" labelledBy="mkt-h-new" className="mkt-emp-powers mkt-emp-new">
      <Container>
        <header className="mkt-emp-head">
          <p className="mkt-emp-new-kicker">{t('empNewKicker')}</p>
          <h2 id="mkt-h-new" className="mkt-h2 mkt-emp-h2">
            {t('empNewTitle')}
          </h2>
          <p className="mkt-lead mkt-emp-lead">{t('empNewLead')}</p>
        </header>
        <ul className="mkt-list mkt-emp-powers-grid mkt-emp-new-grid">
          {LAUNCHES.map(({ key, icon: LaunchIcon, slug }) => (
            <li key={key} className="mkt-emp-power mkt-emp-new-card">
              <span className="mkt-emp-power-icon" aria-hidden="true">
                <LaunchIcon size={22} stroke={1.7} />
              </span>
              <h3 className="mkt-emp-power-title">{t(`empNew${key}Title` as LandingKey)}</h3>
              <p className="mkt-emp-power-body">{t(`empNew${key}Body` as LandingKey)}</p>
              <MktLink href={`/features/${slug}`} className="mkt-emp-new-link">
                {t('empNewMore')} <span aria-hidden="true">→</span>
              </MktLink>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
