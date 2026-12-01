'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { gsap } from 'gsap';
// Same Fontsource fonts the render page loads (OFL). Family names match core/fonts.ts.
import '@fontsource/anton/400.css';
import '@fontsource/montserrat/700.css';
import '@fontsource/montserrat/800.css';
import '@fontsource/montserrat/900.css';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/800.css';
import '@fontsource-variable/oswald/wght.css';
import '@fontsource-variable/noto-sans-devanagari/wght.css';
import { mountCaptions, resolveCaptionSpec, type CaptionTimelineInput, type GsapLike, type GsapTimeline } from './core';

/**
 * The animated caption layer for a player that owns its own clock (the timeline editor's
 * preview): the SAME core runtime as the render overlay, drawn at full video size and scaled to
 * fill its parent, which must be positioned. It only seeks to `timeMs`; it never plays itself.
 */
export function CaptionOverlay({ timeline, timeMs }: { timeline: CaptionTimelineInput; timeMs: number }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const tlRef = useRef<GsapTimeline | null>(null);
  const [scale, setScale] = useState(0.3);
  const spec = useMemo(() => resolveCaptionSpec(timeline), [timeline]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const fit = () => setScale(box.clientWidth / spec.width);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [spec.width]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const mounted = mountCaptions(stage, spec, { gsap: gsap as unknown as GsapLike });
    tlRef.current = mounted.timeline;
    mounted.timeline.pause();
    return () => {
      mounted.destroy();
      tlRef.current = null;
    };
  }, [spec]);

  useEffect(() => {
    tlRef.current?.seek(Math.max(0, Math.min(spec.durationMs, timeMs)) / 1000, false);
  }, [timeMs, spec]);

  return (
    <div ref={boxRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
      <div
        ref={stageRef}
        style={{
          width: spec.width,
          height: spec.height,
          transform: `scale(${scale})`,
          transformOrigin: '0 0',
          position: 'absolute',
          left: 0,
          top: 0,
        }}
      />
    </div>
  );
}
