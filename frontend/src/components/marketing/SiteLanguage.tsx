'use client';

import '@/app/marketing-sections/lang-select.css';
import { IconChevronDown, IconWorld } from '@tabler/icons-react';
import { LANDING_LOCALES, LANDING_LOCALE_LABELS, useLandingI18n, type LandingLocale } from '@/i18n/landing';
import { PageTranslator } from '@/i18n/PageTranslator';

const isLocale = (v: string): v is LandingLocale => (LANDING_LOCALES as readonly string[]).includes(v);

/**
 * Language picker for the public pages outside the home page (features,
 * industries, tools, contact, legal). Same choice as the home page; the whole
 * page is shown in it by PageTranslator.
 */
export function SiteLanguage() {
  const { t, locale, setLocale, appLanguage } = useLandingI18n();
  return (
    <>
      <span className="mkt-topbar-lang">
        <IconWorld size={16} stroke={1.75} aria-hidden="true" className="mkt-topbar-lang-globe" />
        <select
          className="mkt-topbar-lang-select"
          aria-label={t('language')}
          value={locale}
          onChange={(e) => {
            if (isLocale(e.target.value)) setLocale(e.target.value);
          }}
        >
          {LANDING_LOCALES.map((l) => (
            <option key={l} value={l} lang={l}>
              {LANDING_LOCALE_LABELS[l]}
            </option>
          ))}
        </select>
        <IconChevronDown size={14} stroke={2} aria-hidden="true" className="mkt-topbar-lang-chev" />
      </span>
      <PageTranslator lang={appLanguage} />
    </>
  );
}
