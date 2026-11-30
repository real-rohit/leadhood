'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import '@/app/marketing.css';
import { useLandingI18n } from '@/i18n/landing';
import { PageTranslator } from '@/i18n/PageTranslator';
import { MKT_BOOT_SCRIPT, WHATSAPP_DEMO, cx, type MarketingPageId } from './config';
import { MarketingProvider, type FilmHandle, type MktContextValue } from './context';
import { useMotionPreference } from './hooks';
import { trackSiteEvent, useSiteAnalytics } from './analytics';
import AppDownloadPopup from './sections/AppDownloadPopup';
import AgentFilm from './sections/AgentFilm';
import Faq from './sections/Faq';
import Finale from './sections/Finale';
import Footer from './sections/Footer';
import Nav from './sections/Nav';
import Pricing from './sections/Pricing';
import StickyBar from './sections/StickyBar';
import Autonomy from './sections/employee/Autonomy';
import CostCompare from './sections/employee/CostCompare';
import EmployeeHero from './sections/employee/EmployeeHero';
import FactsStrip from './sections/employee/FactsStrip';
import Jobs from './sections/employee/Jobs';
import Launches from './sections/employee/Launches';
import Proof from './sections/employee/Proof';
import CorePrinciple from './sections/employee/CorePrinciple';
import Skills from './sections/employee/Skills';
import Superpowers from './sections/employee/Superpowers';

/*
 * Page order: docs/landing/ai-employee-landing-spec.md §3.
 *
 * `Skills` is the explorer (`<section id="skills">`, reads the `#skills-<job>` hash, see Jobs.tsx);
 * `Pricing` is the credit pricing (`id="pricing"`).
 */

/** The sections each nav page shows (Finale is added on every page). */
const PAGE_SECTIONS: Record<Exclude<MarketingPageId, 'home'>, () => ReactNode> = {
  problem: () => (
    <>
      <CostCompare />
      <Proof />
      <Autonomy />
    </>
  ),
  how: () => (
    <>
      <EmployeeHero />
      <Jobs />
      <AgentFilm />
    </>
  ),
  features: () => (
    <>
      <Jobs />
      <Superpowers />
      <Launches />
      <CorePrinciple />
      <Skills />
    </>
  ),
  pricing: () => (
    <>
      <CostCompare />
      <Proof />
      <Pricing />
      <Faq />
    </>
  ),
  faq: () => <Faq />,
};

/**
 * The homepage, or one nav page (`page`): a thin composition (DESIGN_SPEC §3.9). Owns locale, motion and house
 * lights. React never renders data-motion / data-js: they are
 * written imperatively (boot script, then hooks), hence suppressHydrationWarning on the root.
 */
export default function MarketingPage({ fontVars, page = 'home' }: { fontVars: string; page?: MarketingPageId }) {
  const { t, locale, setLocale, appLanguage } = useLandingI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const motion = useMotionPreference(rootRef);
  const [houseLights, setHouseLights] = useState(false);
  const agentFilm = useRef<FilmHandle | null>(null);
  useSiteAnalytics(locale);
  // Website analytics: a language the visitor picks is counted.
  const pickLocale = useCallback<typeof setLocale>(
    (next) => {
      trackSiteEvent({ type: 'click', name: 'language', detail: String(next) });
      setLocale(next);
    },
    [setLocale],
  );

  useLayoutEffect(() => {
    rootRef.current?.setAttribute('data-js', '');
  }, []);

  const reduced = motion.reduced;
  const scrollToId = useCallback(
    (id: string) =>
      document.getElementById(id)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }),
    [reduced],
  );

  const ctx = useMemo<MktContextValue>(
    () => ({
      page,
      t,
      locale,
      setLocale: pickLocale,
      isRtl: locale === 'ar',
      reducedMotion: motion.reduced,
      systemReducedMotion: motion.system,
      setUserReducedMotion: motion.setUser,
      scrollToId,
      whatsappUrl: WHATSAPP_DEMO,
      houseLights,
      setHouseLights,
      agentFilm,
    }),
    [page, t, locale, pickLocale, motion.reduced, motion.system, motion.setUser, scrollToId, houseLights],
  );

  return (
    <div
      ref={rootRef}
      lang={locale}
      className={cx('mkt', fontVars, locale === 'ar' && 'mkt--rtl')}
      data-house-lights={houseLights ? '' : undefined}
      suppressHydrationWarning
    >
      <div hidden dangerouslySetInnerHTML={{ __html: MKT_BOOT_SCRIPT }} />
      <MarketingProvider value={ctx}>
        {/* Text written straight into the sections (not through t()) in the visitor's language too. */}
        <PageTranslator lang={appLanguage} />
        <Nav />
        <main id="main" tabIndex={-1} data-page={page}>
          {page === 'home' ? (
            <>
              {/* Shock first (what it saves, real numbers), then what it does and the price, then
                  the deep explainers for people still reading. */}
              <EmployeeHero />
              <FactsStrip />
              <CostCompare />
              <Proof />
              <Jobs />
              <Superpowers />
              <Launches />
              <CorePrinciple />
              <Pricing />
              <Autonomy />
              <Skills />
              <AgentFilm />
              <Faq />
            </>
          ) : (
            PAGE_SECTIONS[page]()
          )}
          <Finale />
        </main>
        <Footer />
        <StickyBar />
        <AppDownloadPopup />
      </MarketingProvider>
    </div>
  );
}
