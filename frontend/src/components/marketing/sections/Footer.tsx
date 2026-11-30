'use client';

import '@/app/marketing-sections/footer.css';
import { IconArrowUpRight } from '@tabler/icons-react';
import type { LandingKey } from '@/i18n/landing';
import { NAV_PATHS, PLAY_STORE_URL, SHOW_STORE_LINKS } from '../config';
import { useMkt } from '../context';
import { MktLink, Wordmark } from '../primitives';
import { LanguageSelect } from './Nav';

/*
 * U1 · Footer (DESIGN_SPEC §4.1): brand column + three link columns (one <nav>), the theme
 * swatches and a second language select, and a clipped "Leadhood" watermark.
 */

const YEAR = new Date().getFullYear();

type FootLink = { key: LandingKey; href: string; external?: boolean };

export default function Footer() {
  const { t, whatsappUrl } = useMkt();

  const columns: { id: string; heading: LandingKey; links: FootLink[] }[] = [
    {
      id: 'product',
      heading: 'footerProduct',
      links: [
        { key: 'empNavHow', href: NAV_PATHS.how },
        { key: 'empNavFeatures', href: NAV_PATHS.features },
        { key: 'navPricing', href: NAV_PATHS.pricing },
        { key: 'navFaq', href: NAV_PATHS.faq },
        { key: 'footerIndustries', href: '/industries' },
        { key: 'footerBlog', href: '/blog' },
        { key: 'footerTools', href: '/tools' },
        { key: 'login', href: '/login' },
      ],
    },
    {
      id: 'company',
      heading: 'footerCompany',
      links: [
        { key: 'whatsappShort', href: whatsappUrl, external: true },
        { key: 'footerPrivacy', href: '/privacy' },
        { key: 'footerTerms', href: '/terms' },
        { key: 'footerDataDeletion', href: '/data-deletion' },
        { key: 'footerRefund', href: '/refund-policy' },
        { key: 'footerShipping', href: '/shipping-policy' },
        { key: 'footerContactPage', href: '/contact' },
      ],
    },
    {
      id: 'apps',
      heading: 'footerApps',
      links: [
        { key: 'footerWebApp', href: '/login' },
        ...(SHOW_STORE_LINKS ? [{ key: 'footerAndroid' as const, href: PLAY_STORE_URL, external: true }] : []),
      ],
    },
  ];

  return (
    <footer className="mkt-foot">
      <div className="mkt-container mkt-foot-grid">
        <div className="mkt-foot-brand">
          <Wordmark size="md" withMark />
          <p className="mkt-foot-tag">{t('empFooterTag')}</p>
          <p className="mkt-foot-copy">
            <span dir="ltr" suppressHydrationWarning>
              © {YEAR} Leadhood
            </span>
          </p>
        </div>

        <nav className="mkt-foot-nav" aria-label={t('footerNavLabel')}>
          {columns.map((col) => (
            <div key={col.id} className={`mkt-foot-col mkt-foot-col--${col.id}`}>
              <h2 id={`mkt-foot-h-${col.id}`} className="mkt-kicker mkt-foot-heading">
                {t(col.heading)}
              </h2>
              <ul className="mkt-list mkt-foot-links" aria-labelledby={`mkt-foot-h-${col.id}`}>
                {col.links.map((l) => (
                  <li key={l.key}>
                    <MktLink href={l.href} className="mkt-foot-link">
                      <span>{t(l.key)}</span>
                      {l.external ? <IconArrowUpRight size={14} stroke={2} aria-hidden="true" className="mkt-foot-ext" /> : null}
                    </MktLink>
                  </li>
                ))}
              </ul>
              {col.id === 'apps' ? (
                <div className="mkt-foot-prefs">
                  <LanguageSelect className="mkt-foot-lang" />
                </div>
              ) : null}
            </div>
          ))}
        </nav>
      </div>

      <div className="mkt-foot-mark" aria-hidden="true">
        <span className="mkt-foot-mark-text" dir="ltr">
          Venta<span className="mkt-foot-mark-iq">IQ</span>
        </span>
      </div>
    </footer>
  );
}
