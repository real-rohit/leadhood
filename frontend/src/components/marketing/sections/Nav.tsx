'use client';

import '@/app/marketing-sections/nav.css';
import '@/app/marketing-sections/lang-select.css';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from 'react';
import { IconArrowRight, IconChevronDown, IconMenu2, IconWorld, IconX } from '@tabler/icons-react';
import { LANDING_LOCALES, LANDING_LOCALE_LABELS, type LandingKey, type LandingLocale } from '@/i18n/landing';
import { NAV_PATHS, NAV_SECTIONS, cx, type NavSectionId } from '../config';
import { useMkt } from '../context';
import { useBodyScrollLock, useMediaQuery, useScrolled } from '../hooks';
import { Button, MktLink, Wordmark, type StyleVars } from '../primitives';

/*
 * U1 · Nav (DESIGN_SPEC §4.1): skip link → <header class="mkt-topbar">.
 * ≥1024: a fixed floating capsule (transparent at the top, glass once scrolled) with a
 * scroll-spy pill. <1024: a full-width glass bar (brand · orb · menu) and a native <dialog>
 * sheet. House lights slide it away (.mkt[data-house-lights]).
 */

const NAV_KEYS = {
  problem: 'empNavProblem',
  how: 'empNavHow',
  features: 'empNavFeatures',
  pricing: 'navPricing',
  faq: 'navFaq',
} as const satisfies Record<NavSectionId, LandingKey>;

/** Hidden in the capsule below 1200px (still in the mobile sheet). */
const WIDE_ONLY: ReadonlySet<NavSectionId> = new Set(['problem', 'faq']);

/* ─── Mobile-menu state, shared with the dock (StickyBar hides while it is open) ─── */

let menuOpenNow = false;
const menuListeners = new Set<() => void>();

function publishMenuOpen(open: boolean) {
  if (menuOpenNow === open) return;
  menuOpenNow = open;
  menuListeners.forEach((cb) => cb());
}

function subscribeMenu(cb: () => void) {
  menuListeners.add(cb);
  return () => {
    menuListeners.delete(cb);
  };
}

/** True while the mobile menu sheet is open. */
export function useMobileMenuOpen(): boolean {
  return useSyncExternalStore(
    subscribeMenu,
    () => menuOpenNow,
    () => false,
  );
}

/* ─── Language select (nav, sheet, footer) ─── */

function isLandingLocale(v: string): v is LandingLocale {
  return (LANDING_LOCALES as readonly string[]).includes(v);
}

/** Native <select> styled as a pill: globe at inline-start, chevron at inline-end. */
export function LanguageSelect({ size = 'sm', className }: { size?: 'sm' | 'lg'; className?: string }) {
  const { t, locale, setLocale } = useMkt();
  return (
    <span className={cx('mkt-topbar-lang', size === 'lg' && 'mkt-topbar-lang--lg', className)}>
      <IconWorld size={size === 'lg' ? 18 : 16} stroke={1.75} aria-hidden="true" className="mkt-topbar-lang-globe" />
      <select
        className="mkt-topbar-lang-select"
        aria-label={t('language')}
        value={locale}
        onChange={(e) => {
          if (isLandingLocale(e.target.value)) setLocale(e.target.value);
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
  );
}

/* ─── Nav ─── */

export default function Nav() {
  const { t, locale, page, reducedMotion } = useMkt();
  const scrolled = useScrolled(24);
  /** Each nav entry is its own page; the pill marks the one being shown (none on the homepage). */
  const active: NavSectionId | null = page === 'home' ? null : page;
  const desktop = useMediaQuery('(min-width: 1024px)');

  const navRef = useRef<HTMLElement>(null);
  const spyShown = useRef(false);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  /* Scroll-spy pill: measure the active link into --spy-x / --spy-w (clip-path slide). */
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const place = () => {
      const link = active ? nav.querySelector<HTMLElement>(`[data-spy-id="${active}"]`) : null;
      if (!link || link.offsetWidth === 0) {
        nav.removeAttribute('data-spy');
        spyShown.current = false;
        return;
      }
      const first = !spyShown.current;
      if (first) nav.setAttribute('data-spy-instant', '');
      nav.style.setProperty('--spy-x', `${link.offsetLeft}px`);
      nav.style.setProperty('--spy-w', `${link.offsetWidth}px`);
      nav.setAttribute('data-spy', '');
      spyShown.current = true;
      if (first) {
        void nav.offsetWidth; // commit the position before the slide transition comes back
        nav.removeAttribute('data-spy-instant');
      }
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place); // font swap, locale, breakpoints
    ro.observe(nav);
    return () => ro.disconnect();
  }, [active, locale]);

  /* Sheet: scroll lock, dock coordination, close on desktop, scroll after it has closed. */
  useBodyScrollLock(open);

  useEffect(() => {
    publishMenuOpen(open);
  }, [open]);
  useEffect(() => () => publishMenuOpen(false), []);

  useEffect(() => {
    if (desktop) sheetRef.current?.close();
  }, [desktop]);

  const openSheet = useCallback(() => {
    const d = sheetRef.current;
    if (!d || d.open) return;
    d.showModal();
    setOpen(true);
    closeBtnRef.current?.focus();
  }, []);

  const closeSheet = useCallback(() => {
    sheetRef.current?.close();
  }, []);

  const onSheetClose = useCallback(() => {
    setOpen(false);
    menuBtnRef.current?.focus({ preventScroll: true });
  }, []);

  const onBrand = (e: MouseEvent<HTMLAnchorElement>) => {
    if (page !== 'home') return; // a nav page: let the link go to the homepage
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  const onSkip = (e: MouseEvent<HTMLAnchorElement>) => {
    const main = document.getElementById('main');
    if (!main) return;
    e.preventDefault();
    main.focus();
  };

  return (
    <>
      <a className="mkt-skip" href="#main" onClick={onSkip}>
        {t('skipToContent')}
      </a>
      <header className="mkt-topbar" data-scrolled={scrolled ? '' : undefined}>
        <div className="mkt-topbar-capsule">
          <span className="mkt-topbar-glass mkt-glass" aria-hidden="true" />

          <MktLink href="/" className="mkt-topbar-brand" aria-label={t('brandHome')} onClick={onBrand}>
            <Wordmark size="sm" withMark eager />
          </MktLink>

          <nav ref={navRef} className="mkt-topbar-nav" aria-label={t('navLabel')}>
            <span className="mkt-topbar-spy" aria-hidden="true" />
            <ul className="mkt-list mkt-topbar-links">
              {NAV_SECTIONS.map((id) => (
                <li key={id} className={cx('mkt-topbar-item', WIDE_ONLY.has(id) && 'mkt-topbar-item--wide')}>
                  <MktLink
                    href={NAV_PATHS[id]}
                    className="mkt-topbar-link"
                    data-spy-id={id}
                    aria-current={active === id ? 'page' : undefined}
                  >
                    {t(NAV_KEYS[id])}
                  </MktLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="mkt-topbar-actions">
            <LanguageSelect className="mkt-topbar-desk" />
            <Button variant="ghost" size="sm" href="/login" className="mkt-topbar-desk mkt-topbar-login">
              {t('login')}
            </Button>
            <Button variant="primary" size="sm" href="/register?plan=growth" className="mkt-topbar-desk mkt-topbar-cta">
              {t('getStarted')}
            </Button>
            <button
              ref={menuBtnRef}
              type="button"
              className="mkt-topbar-icon-btn mkt-topbar-menu"
              aria-label={t('menuOpen')}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls="mkt-topbar-sheet"
              onClick={openSheet}
            >
              <IconMenu2 size={22} stroke={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        <dialog
          ref={sheetRef}
          id="mkt-topbar-sheet"
          className="mkt-topbar-sheet"
          aria-label={t('navLabel')}
          onClose={onSheetClose}
        >
          <div className="mkt-topbar-sheet-inner">
            <div className="mkt-topbar-sheet-head">
              <Wordmark size="sm" withMark className="mkt-topbar-sheet-brand" />
              <button
                ref={closeBtnRef}
                type="button"
                className="mkt-topbar-icon-btn"
                aria-label={t('menuClose')}
                onClick={closeSheet}
              >
                <IconX size={22} stroke={1.75} aria-hidden="true" />
              </button>
            </div>

            <nav aria-label={t('navLabel')} className="mkt-topbar-sheet-nav">
              <ul className="mkt-list mkt-topbar-sheet-links">
                {NAV_SECTIONS.map((id, i) => (
                  <li key={id} className="mkt-topbar-sheet-item" style={{ '--i': i } as StyleVars}>
                    <MktLink
                      href={NAV_PATHS[id]}
                      className="mkt-topbar-sheet-link"
                      aria-current={active === id ? 'page' : undefined}
                      onClick={closeSheet}
                    >
                      <span className="mkt-topbar-sheet-label">{t(NAV_KEYS[id])}</span>
                      <IconArrowRight size={20} stroke={1.75} aria-hidden="true" className="mkt-topbar-sheet-arrow mkt-flip-rtl" />
                    </MktLink>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="mkt-topbar-sheet-foot">
              <LanguageSelect size="lg" />
              <Button variant="secondary" size="lg" block href="/login" onClick={closeSheet}>
                {t('login')}
              </Button>
              <Button variant="primary" size="lg" block href="/register?plan=growth" arrow onClick={closeSheet}>
                {t('getStarted')}
              </Button>
            </div>
          </div>
        </dialog>
      </header>
    </>
  );
}
