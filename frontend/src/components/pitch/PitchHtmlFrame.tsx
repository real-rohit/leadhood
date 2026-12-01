'use client';

import { useEffect, useMemo, useRef } from 'react';
import { buildPitchSrcDoc, type PitchTotals } from './pitch-tracker';

type Props = {
  html: string;
  title: string;
  /** Run the reading tracker inside the page and pass its totals to onTotals. */
  track?: boolean;
  onTotals?: (t: PitchTotals) => void;
  /** Cover the whole window (the public link); else fill the parent box (editor preview). */
  fullScreen?: boolean;
};

/**
 * A pitch's own HTML page in a sandboxed frame: scripts run, but with no same-origin access it
 * never sees Leadhood's session, and its only way out is the tracker's message to this page.
 */
export function PitchHtmlFrame({ html, title, track = false, onTotals, fullScreen = false }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const srcDoc = useMemo(() => buildPitchSrcDoc(html, track), [html, track]);
  const cb = useRef(onTotals);
  useEffect(() => {
    cb.current = onTotals;
  }, [onTotals]);

  useEffect(() => {
    if (!track) return;
    function onMessage(e: MessageEvent) {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const m = e.data as { __viqPitch?: number; totals?: PitchTotals };
      if (m?.__viqPitch === 1 && m.totals && typeof m.totals === 'object') cb.current?.(m.totals);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [track]);

  return (
    <iframe
      ref={frameRef}
      title={title}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation allow-downloads"
      style={
        fullScreen
          ? { position: 'fixed', inset: 0, width: '100%', height: '100dvh', border: 0, display: 'block' }
          : { width: '100%', height: '100%', border: 0, display: 'block' }
      }
    />
  );
}
