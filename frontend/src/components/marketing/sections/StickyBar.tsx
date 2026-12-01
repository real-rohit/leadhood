'use client';

import '@/app/marketing-sections/sticky-bar.css';
import { useEffect, useState } from 'react';
import { useMkt } from '../context';
import { useMediaQuery } from '../hooks';
import { Button } from '../primitives';
import { useMobileMenuOpen } from './Nav';

/*
 * U1 · StickyBar — the mobile dock (DESIGN_SPEC §4.1), <768px only.
 * Visible only while: the hero CTAs are out of view, #mkt-finale is under 25%
 * visible, no text field inside .mkt has focus, house lights are off and the menu is closed.
 */

const MOBILE = '(max-width: 767.98px)';
/** Text-entry controls (they raise the on-screen keyboard). Radios, ranges and buttons don't count. */
const FIELD =
  'textarea, select, input:not([type="radio"]):not([type="checkbox"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="color"]):not([type="file"])';
const THRESHOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

function isField(el: EventTarget | null): boolean {
  return el instanceof Element && el.matches(FIELD) && !!el.closest('.mkt');
}

export default function StickyBar() {
  const { t, whatsappUrl, houseLights } = useMkt();
  const mobile = useMediaQuery(MOBILE);
  const menuOpen = useMobileMenuOpen();
  const [heroOut, setHeroOut] = useState(false);
  const [finaleIn, setFinaleIn] = useState(false);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    if (!mobile || typeof IntersectionObserver === 'undefined') return;
    const hero = document.getElementById('mkt-hero-ctas');
    const finale = document.getElementById('mkt-finale');
    // The fixed 60px top bar counts as "out of view" for the hero CTAs.
    const heroIo = new IntersectionObserver((entries) => setHeroOut(!entries[entries.length - 1].isIntersecting), {
      rootMargin: '-60px 0px 0px 0px',
    });
    const zoneIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const vh = e.rootBounds?.height || window.innerHeight;
          // "Visible" = share of the section or share of the screen, whichever is larger,
          // so a section taller than the viewport still counts once it fills a quarter of it.
          const share = Math.max(e.intersectionRatio, e.intersectionRect.height / vh);
          const on = e.isIntersecting && share >= 0.25;
          setFinaleIn(on);
        }
      },
      { threshold: THRESHOLDS },
    );
    if (hero) heroIo.observe(hero);
    else setHeroOut(true);
    if (finale) zoneIo.observe(finale);
    return () => {
      heroIo.disconnect();
      zoneIo.disconnect();
    };
  }, [mobile]);

  useEffect(() => {
    if (!mobile) return;
    const onIn = (e: FocusEvent) => setTyping(isField(e.target));
    const onOut = (e: FocusEvent) => setTyping(isField(e.relatedTarget));
    setTyping(isField(document.activeElement));
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => {
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
    };
  }, [mobile]);

  const visible = mobile && heroOut && !finaleIn && !typing && !houseLights && !menuOpen;

  return (
    <div
      className="mkt-dock mkt-glass"
      role="group"
      aria-label={t('quickActions')}
      data-visible={visible ? '' : undefined}
    >
      <Button variant="primary" size="md" href="/register?plan=growth" className="mkt-dock-demo">
        {t('getStarted')}
      </Button>
      <Button variant="wa" size="md" href={whatsappUrl} className="mkt-dock-wa">
        {t('whatsappShort')}
      </Button>
    </div>
  );
}
