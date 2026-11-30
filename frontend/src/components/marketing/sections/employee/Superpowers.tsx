'use client';

import '@/app/marketing-sections/employee.css';
import {
  IconAdjustmentsHorizontal,
  IconArrowsExchange,
  IconBellRinging,
  IconBrandChrome,
  IconFileInvoice,
  IconHierarchy2,
  IconPhotoSearch,
  IconPlugConnected,
  IconRobot,
  IconSpeakerphone,
  IconUserCheck,
  IconUsersGroup,
  IconVideo,
  IconWorldWww,
  type Icon,
} from '@tabler/icons-react';
import type { LandingKey } from '@/i18n/landing';
import { useMkt } from '../../context';
import { Container, MktLink, Section } from '../../primitives';

/*
 * "Superpowers" (#powers): the capabilities a typical CRM does not have, from the product map in
 * docs/landing/feature-map.md. Every line here must match a live feature (or say how it is
 * switched on). Order: what owners feel first (groups, agent, AI employees, the Video Studio),
 * then reach (MCP, Chrome extension), then the rest. A card with a `slug` links to its feature
 * page (/features/<slug> in lib/marketing-pages.ts); a `wide` card spans the whole row (two wide
 * cards keep the 2- and 3-column grids full with 14 cards).
 */
const POWERS: { key: string; icon: Icon; slug?: string; wide?: boolean }[] = [
  { key: 'Groups', icon: IconUsersGroup },
  { key: 'Agent', icon: IconRobot },
  { key: 'Employees', icon: IconUserCheck },
  { key: 'Studio', icon: IconVideo, slug: 'ai-video-studio', wide: true },
  { key: 'Trading', icon: IconArrowsExchange, slug: 'trading-desk', wide: true },
  { key: 'Watch', icon: IconBellRinging },
  { key: 'Shape', icon: IconAdjustmentsHorizontal },
  { key: 'Money', icon: IconFileInvoice },
  { key: 'Mcp', icon: IconPlugConnected },
  { key: 'Chrome', icon: IconBrandChrome },
  { key: 'Photo', icon: IconPhotoSearch },
  { key: 'Process', icon: IconHierarchy2 },
  { key: 'Ads', icon: IconSpeakerphone },
  { key: 'Website', icon: IconWorldWww },
];

export default function Superpowers() {
  const { t } = useMkt();
  return (
    <Section id="powers" labelledBy="mkt-h-powers" className="mkt-emp-powers">
      <Container>
        <header className="mkt-emp-head">
          <h2 id="mkt-h-powers" className="mkt-h2 mkt-emp-h2">
            {t('empPowersTitle')}
          </h2>
          <p className="mkt-lead mkt-emp-lead">{t('empPowersLead')}</p>
        </header>
        <ul className="mkt-list mkt-emp-powers-grid">
          {POWERS.map(({ key, icon: PowerIcon, slug, wide }) => (
            <li key={key} className={wide ? 'mkt-emp-power mkt-emp-power--wide' : 'mkt-emp-power'}>
              <span className="mkt-emp-power-icon" aria-hidden="true">
                <PowerIcon size={22} stroke={1.7} />
              </span>
              <h3 className="mkt-emp-power-title">{t(`empPower${key}Title` as LandingKey)}</h3>
              <p className="mkt-emp-power-body">{t(`empPower${key}Body` as LandingKey)}</p>
              {slug ? (
                <MktLink href={`/features/${slug}`} className="mkt-emp-new-link">
                  {t('empNewMore')} <span aria-hidden="true">→</span>
                </MktLink>
              ) : null}
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
