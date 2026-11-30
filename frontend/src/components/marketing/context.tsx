'use client';

import { createContext, useContext, type RefObject } from 'react';
import type { LandingKey, LandingLocale } from '@/i18n/landing';
import type { MarketingPageId } from './config';

/** Registered by a film section (AgentFilm) so other parts of the page can start it. */
export interface FilmHandle {
  play(atSeconds?: number): void;
}

export interface MktContextValue {
  /** The page being shown ('home' or a nav page). */
  page: MarketingPageId;
  t: (key: LandingKey) => string;
  locale: LandingLocale;
  setLocale: (l: LandingLocale) => void;
  isRtl: boolean;
  /** `systemReducedMotion || user switch`. */
  reducedMotion: boolean;
  /** The OS asks for reduced motion (the switch is then checked and aria-disabled). */
  systemReducedMotion: boolean;
  setUserReducedMotion: (v: boolean) => void;
  /** Smooth unless reducedMotion; block 'start' (sections carry scroll-margin-top: 88px). */
  scrollToId: (id: string) => void;
  whatsappUrl: string;
  houseLights: boolean;
  setHouseLights: (v: boolean) => void;
  /** The AI Agent film (#agent-film). A mutable ref (React 19 `RefObject` is mutable); AgentFilm assigns `{ play }`. */
  agentFilm: RefObject<FilmHandle | null>;
}

const MktContext = createContext<MktContextValue | null>(null);
MktContext.displayName = 'MktContext';

export const MarketingProvider = MktContext.Provider;

/** The marketing context. Throws outside `<MarketingProvider>`. */
export function useMkt(): MktContextValue {
  const v = useContext(MktContext);
  if (!v) throw new Error('useMkt() must be used inside <MarketingProvider>');
  return v;
}
