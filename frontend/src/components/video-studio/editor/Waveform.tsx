'use client';

/**
 * Voice / music waveform for one clip on the timeline. wavesurfer.js (BSD-3) decodes the audio
 * once per URL and gives its peaks; we draw only the stretch the clip uses, so a trimmed take
 * shows its own part of the waveform. Media with `peaks` already given (demo, server) skips the decode.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { slicePeaks } from './review.utils';

export interface PeaksData {
  peaks: number[];
  durationMs: number;
}

const cache = new Map<string, Promise<PeaksData | null>>();
const PEAKS_LENGTH = 4000;

/** Decodes `url` with wavesurfer.js (once per URL) and resolves its peaks, or null when it has no audio. */
export function loadPeaks(url: string): Promise<PeaksData | null> {
  const hit = cache.get(url);
  if (hit) return hit;
  const job = (async () => {
    if (typeof document === 'undefined') return null;
    const { default: WaveSurfer } = await import('wavesurfer.js');
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;left:-9999px';
    document.body.appendChild(box);
    try {
      const ws = WaveSurfer.create({ container: box, height: 1, interact: false });
      try {
        await new Promise<void>((resolve, reject) => {
          ws.on('decode', () => resolve());
          ws.on('error', (e) => reject(e));
          void ws.load(url).catch(reject);
        });
        const [channel] = ws.exportPeaks({ channels: 1, maxLength: PEAKS_LENGTH, precision: 1000 });
        const durationMs = ws.getDuration() * 1000;
        return channel?.length && durationMs > 0 ? { peaks: channel, durationMs } : null;
      } finally {
        ws.destroy();
      }
    } catch {
      return null;
    } finally {
      box.remove();
    }
  })();
  cache.set(url, job);
  return job;
}

export function usePeaks(url: string | undefined, given?: PeaksData | null): PeaksData | null {
  const [loaded, setLoaded] = useState<{ url: string; data: PeaksData | null } | null>(null);
  const decode = given ? undefined : url;
  useEffect(() => {
    if (!decode) return;
    let live = true;
    void loadPeaks(decode).then((data) => live && setLoaded({ url: decode, data }));
    return () => {
      live = false;
    };
  }, [decode]);
  if (given) return given;
  return loaded && loaded.url === url ? loaded.data : null;
}

export function Waveform({
  data,
  fromMs,
  toMs,
  widthPx,
  height,
  color,
  loop,
}: {
  data: PeaksData | null;
  fromMs: number;
  toMs: number;
  widthPx: number;
  height: number;
  /** A design token (cssVar…). */
  color: string;
  loop?: boolean;
}) {
  const bars = Math.max(1, Math.min(600, Math.floor(widthPx / 3)));
  const values = useMemo(
    () => (data ? slicePeaks(data.peaks, data.durationMs, fromMs, toMs, bars, loop) : []),
    [data, fromMs, toMs, bars, loop],
  );
  if (!values.length) return null;
  const step = widthPx / values.length;
  const mid = height / 2;
  return (
    <svg
      width={widthPx}
      height={height}
      aria-hidden
      style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', fill: color, opacity: 0.75 }}
    >
      {values.map((v, i) => {
        const h = Math.max(1, v * (height - 4));
        return <rect key={i} x={i * step} y={mid - h / 2} width={Math.max(1, step - 1)} height={h} rx={0.5} />;
      })}
    </svg>
  );
}
