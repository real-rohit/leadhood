/**
 * Word pacer for streamed reply text (spec §4.6, cosmetic plan C2.3). Only real `text` deltas are
 * paced: one word per `motion.stream.wordMs`, on animation frames. A whole reply that lands at
 * once is never typed out, and cards never wait for this (they render on their own frame).
 *
 * `splitWords` and `paceStep` are pure (tests/agent-motion.unit.spec.ts); `usePacedText` is the
 * thin hook. No pacing when Animations are not on Full or the tab is hidden: the text shows at once.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from '@/theme/tokens.generated';
import { useMotionOk } from './motion';

type Segmenter = { segment(text: string): Iterable<{ segment: string }> };
type SegmenterCtor = new (locale?: string, opts?: { granularity: 'word' | 'grapheme' }) => Segmenter;

function segmenter(granularity: 'word' | 'grapheme'): Segmenter | null {
  const Ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (!Ctor) return null;
  try {
    return new Ctor(undefined, { granularity });
  } catch {
    return null;
  }
}

/**
 * Text → display units that join back to the same text. Words keep their trailing spaces and
 * punctuation ("Hello, " "world!"); scripts without spaces fall back to graphemes via
 * `Intl.Segmenter`; without `Intl.Segmenter` it is whitespace-delimited chunks.
 */
export function splitWords(text: string): string[] {
  if (!text) return [];
  const seg = segmenter('word');
  if (!seg) return text.match(/\S+\s*|\s+/g) ?? [text];
  const out: string[] = [];
  for (const { segment } of seg.segment(text)) {
    // Glue spaces and punctuation to the word before them so each step shows a whole word.
    const wordLike = /[\p{L}\p{N}]/u.test(segment);
    if (wordLike || !out.length) out.push(segment);
    else out[out.length - 1] += segment;
  }
  return out;
}

/**
 * How many units should be visible after `elapsedMs` more milliseconds: one per `wordMs`. When a
 * burst of deltas leaves it more than about a second of words behind, the older part shows at
 * once, so the tail never lags the stream by more than that.
 */
export function paceStep(shown: number, total: number, elapsedMs: number, wordMs: number): number {
  if (wordMs <= 0 || shown >= total) return total;
  const maxLagUnits = Math.max(1, Math.round(1000 / wordMs));
  const from = Math.max(shown, total - maxLagUnits);
  return Math.min(total, from + Math.max(0, Math.floor(elapsedMs / wordMs)));
}

/** The streamed text revealed word by word. Returns `target` itself when pacing is off. */
export function usePacedText(target: string): string {
  const ok = useMotionOk();
  const units = useMemo(() => splitWords(target), [target]);
  const [shown, setShown] = useState(0);
  const progress = useRef({ shown: 0, last: 0, carry: 0, text: '' });

  useEffect(() => {
    if (!ok) return;
    const st = progress.current;
    // Deltas only append; a different text (a new turn) starts over.
    if (!target.startsWith(st.text)) {
      st.shown = 0;
      st.last = 0;
      st.carry = 0;
    }
    st.text = target;
    let raf = 0;
    const tick = (now: number) => {
      const total = units.length;
      if (document.hidden) {
        st.shown = total;
      } else {
        const elapsed = st.last ? now - st.last + st.carry : motion.stream.wordMs;
        const next = paceStep(st.shown, total, elapsed, motion.stream.wordMs);
        st.carry = next > st.shown ? 0 : elapsed;
        st.shown = next;
      }
      st.last = now;
      setShown(st.shown);
      if (st.shown < total) raf = requestAnimationFrame(tick);
      else st.last = 0;
    };
    if (st.shown < units.length) raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, units, ok]);

  if (!ok) return target;
  return shown >= units.length ? target : units.slice(0, shown).join('');
}
