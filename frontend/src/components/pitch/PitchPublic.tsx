'use client';

import { useEffect, useRef } from 'react';
import { PitchService, type PublicPitch } from '@/services/pitch.service';
import { PitchView } from './PitchView';
import { PitchHtmlFrame } from './PitchHtmlFrame';
import { SitePixel } from '@/components/site-pixel/SitePixel';
import { trackThisPage, type PitchTotals } from './pitch-tracker';

const VISITOR_KEY = 'viqPitchVisitor';

/** Team members signed in to Leadhood on this browser are not counted. */
function signedIn(): boolean {
  try {
    return !!window.localStorage.getItem('accessToken');
  } catch {
    return false;
  }
}

/** Random id kept in this browser, so repeat visits by the same person group together. */
function visitorId(): string {
  const fresh = `v_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  try {
    const saved = window.localStorage.getItem(VISITOR_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,40}$/.test(saved)) return saved;
    window.localStorage.setItem(VISITOR_KEY, fresh);
  } catch {
    // Storage blocked: one id per page load.
  }
  return fresh;
}

const device = () => (window.innerWidth < 640 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop');

/** The public page: the pitch, one counted open and the visit's reading beacons. */
export function PitchPublic({ pitch }: { pitch: PublicPitch }) {
  const track = useRef<((t: PitchTotals) => void) | null>(null);
  const isHtml = !!pitch.html;

  useEffect(() => {
    if (signedIn()) return;
    PitchService.recordView(pitch.slug);
    const base = {
      sessionId: crypto.randomUUID(),
      visitorId: visitorId(),
      device: device(),
      referrer: document.referrer.slice(0, 200),
    };
    let lastSent = '';
    track.current = (t) => {
      const body = { ...base, ...t };
      const key = JSON.stringify(t);
      if (key === lastSent) return;
      lastSent = key;
      PitchService.track(pitch.slug, body);
    };
    if (!isHtml) trackThisPage((t) => track.current?.(t));
    return () => {
      track.current = null;
    };
  }, [pitch.slug, isHtml]);

  // M5: Meta pixel in this (parent) page, outside the pitch's own sandboxed HTML frame.
  const pixel = <SitePixel kind="pitch" pageRef={pitch.slug} />;
  if (pitch.html) {
    return (
      <>
        <PitchHtmlFrame html={pitch.html} title={pitch.title} track onTotals={(t) => track.current?.(t)} fullScreen />
        {pixel}
      </>
    );
  }
  return (
    <>
      <PitchView title={pitch.title} clientName={pitch.clientName} from={pitch.from} theme={pitch.theme} blocks={pitch.blocks} />
      {pixel}
    </>
  );
}
