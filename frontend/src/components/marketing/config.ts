import type { LandingKey } from '@/i18n/landing';

/* ─── Preferences ─────────────────────────────────────────────────────────── */

export const MOTION_STORAGE_KEY = 'ventaiq.landing-motion';

/**
 * Pre-paint boot. Rendered as the first child of `.mkt` via
 * `<div hidden dangerouslySetInnerHTML={{ __html: MKT_BOOT_SCRIPT }} />`.
 * In SSR HTML it runs while the document parses and writes data-motion on its
 * grandparent (the `.mkt` root). Inserted via innerHTML on client navigation it is inert, and
 * useMotionPreference re-applies storage in useLayoutEffect instead.
 */
export const MKT_BOOT_SCRIPT =
  "<script>(function(){var s=document.currentScript,r=s&&s.parentElement&&s.parentElement.parentElement;if(!r)return;" +
  "try{var m=localStorage.getItem('ventaiq.landing-motion')==='reduce';" +
  "if(m||(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches))r.setAttribute('data-motion','reduce')}catch(e){}})()</script>";

/* ─── Links & flags ───────────────────────────────────────────────────────── */

/** Leadhood support / sales line (WhatsApp + calls). Digits only, with country code. */
export const SUPPORT_PHONE_DIGITS = '919257046210';
const DEMO_WHATSAPP_ENV = process.env.NEXT_PUBLIC_DEMO_WHATSAPP || '';
/** Prod env still carries the old 9999999999 placeholder; ignore it so the real line wins. */
export const WHATSAPP_DEMO =
  DEMO_WHATSAPP_ENV && !/9999999999/.test(DEMO_WHATSAPP_ENV)
    ? DEMO_WHATSAPP_ENV
    : `https://wa.me/${SUPPORT_PHONE_DIGITS}?text=Hi%20Leadhood%2C%20I%20have%20a%20question`;
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.aicrm.aicrm_mobile';
/** Flip to true only after the team confirms the Play listing is public. */
export const SHOW_STORE_LINKS = false;
/** Desktop-only card with a QR code to the Android app. Set to false to switch it off. */
export const SHOW_APP_POPUP = true;
/** App Store listing. Leave null until the iOS app is published; the card then shows the Play button only. */
export const APP_STORE_URL: string | null = null;
/** How long after load the desktop card waits before it opens. */
export const APP_POPUP_DELAY_MS = 2500;
/** Once dismissed, the card stays closed for the rest of this browser tab session. */
export const APP_POPUP_STORAGE_KEY = 'ventaiq.app-popup-dismissed';

/* ─── Film ────────────────────────────────────────────────────────────────── */

export const AGENT_FILM_SRC = '/marketing/ventaiq-ai-agent-720p.mp4';
/** Seconds into the AI Agent film (marketing/agent-video). Retime here when the render changes. */
export const AGENT_FILM_CHAPTERS = [
  { key: 'agentFilmChEdition', at: 6.2 },
  { key: 'agentFilmChThinking', at: 23.2 },
  { key: 'agentFilmChOneLead', at: 30.4 },
  { key: 'agentFilmChAutopilot', at: 46.4 },
  { key: 'agentFilmChDrafts', at: 59 },
  { key: 'agentFilmChSlip', at: 65.6 },
  { key: 'agentFilmChOwners', at: 78.6 },
  { key: 'agentFilmChImpact', at: 102.6 },
] as const satisfies readonly { key: LandingKey; at: number }[];

/* ─── Navigation ──────────────────────────────────────────────────────────── */

/** Top-nav entries, in order. Each one is its own page (see NAV_PATHS). */
export const NAV_SECTIONS = ['problem', 'how', 'features', 'pricing', 'faq'] as const;
export type NavSectionId = (typeof NAV_SECTIONS)[number];

/** The route each nav entry opens. */
export const NAV_PATHS = {
  problem: '/problem',
  how: '/how-it-works',
  features: '/features',
  pricing: '/pricing',
  faq: '/faq',
} as const satisfies Record<NavSectionId, string>;

/** Which marketing page is rendered: the full homepage or one nav page. */
export type MarketingPageId = 'home' | NavSectionId;

/* ─── Helpers ─────────────────────────────────────────────────────────────── */

/** Joins truthy class names. */
export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

/** Removes bidi isolate/mark controls (t() wraps English fallbacks in FSI…PDI under `ar`). */
export function stripBidi(s: string): string {
  return s.replace(/[‎‏‪-‮⁦-⁩]/g, '');
}
