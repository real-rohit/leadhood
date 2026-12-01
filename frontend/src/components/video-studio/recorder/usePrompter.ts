'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  easeToward,
  lineAt,
  prompterAutoScrolls,
  scrollStep,
  totalWords,
  voiceSearchFrom,
  type PreparedScript,
} from './logic';
import type { LineMarkSource } from './types';

export interface Prompter {
  /** Shown (eased) word position, read by the teleprompter every frame. */
  shownRef: React.RefObject<number>;
  /** Line the shown position is on (state: re-renders only when it changes). */
  line: number;
  atEnd: boolean;
  /** The text moves at the set speed (no voice-follow, or no voice heard for a few seconds). */
  autoScrolling: boolean;
  getTarget: () => number;
  /** Where voice-follow searches forward from (see `voiceSearchFrom`). */
  voiceFrom: () => number;
  setTarget: (wordPos: number, source: LineMarkSource) => void;
  next: () => void;
  prev: () => void;
  reset: () => void;
}

/**
 * Teleprompter position. While `running` (a take records and the text is not paused) the target
 * moves at `wpm`, unless voice-follow is listening and matched the speaker in the last few
 * seconds (`prompterAutoScrolls`). Voice-follow and the clicker move it with `setTarget`. The
 * shown position eases toward the target. `onTargetLine` fires when the target enters a new line
 * (for line marks).
 */
export function usePrompter(opts: {
  script: PreparedScript;
  wpm: number;
  running: boolean;
  voiceListening: boolean;
  onTargetLine?: (line: number, source: LineMarkSource) => void;
}): Prompter {
  const { script } = opts;
  const total = totalWords(script);
  const shownRef = useRef(0);
  const targetRef = useRef(0);
  const targetLineRef = useRef(0);
  /** Last place the voice (or the clicker) put the text: the speaker was there. */
  const anchorRef = useRef(0);
  /** When the voice last moved the text, or the take started / resumed (performance.now()). */
  const heardAtRef = useRef(0);
  const autoRef = useRef(false);
  const [line, setLine] = useState(0);
  const [atEnd, setAtEnd] = useState(false);
  const [autoScrolling, setAutoScrolling] = useState(false);
  const live = useRef(opts);
  useEffect(() => {
    live.current = opts;
  });

  const noteTargetLine = useCallback(
    (source: LineMarkSource) => {
      const l = lineAt(script, targetRef.current).line;
      if (l !== targetLineRef.current) {
        targetLineRef.current = l;
        live.current.onTargetLine?.(l, source);
      }
    },
    [script],
  );

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let shownLine = -1;
    let end = false;
    let wasRunning = false;
    let autoShown = false;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(100, now - last);
      last = now;
      const o = live.current;
      // Starting or resuming a take gives the voice a fresh few seconds to be heard.
      if (o.running && !wasRunning) heardAtRef.current = now;
      wasRunning = o.running;
      const auto = prompterAutoScrolls({
        running: o.running,
        voiceListening: o.voiceListening,
        msSinceVoice: now - heardAtRef.current,
      });
      autoRef.current = auto;
      if (auto !== autoShown) {
        autoShown = auto;
        setAutoScrolling(auto);
      }
      if (auto) {
        targetRef.current = scrollStep(targetRef.current, o.wpm, dt, total);
        noteTargetLine('scroll');
      }
      shownRef.current = easeToward(shownRef.current, targetRef.current, dt);
      const l = lineAt(script, shownRef.current).line;
      if (l !== shownLine) {
        shownLine = l;
        setLine(l);
      }
      const isEnd = total > 0 && targetRef.current >= total;
      if (isEnd !== end) {
        end = isEnd;
        setAtEnd(isEnd);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [script, total, noteTargetLine]);

  const setTarget = useCallback(
    (pos: number, source: LineMarkSource) => {
      targetRef.current = Math.max(0, Math.min(total, pos));
      if (source === 'voice' || source === 'manual') anchorRef.current = targetRef.current;
      if (source === 'voice') heardAtRef.current = performance.now();
      noteTargetLine(source);
    },
    [total, noteTargetLine],
  );

  const getTarget = useCallback(() => targetRef.current, []);
  const voiceFrom = useCallback(() => voiceSearchFrom(anchorRef.current, targetRef.current, autoRef.current), []);

  const next = useCallback(() => {
    const { line: l } = lineAt(script, targetRef.current);
    const n = script.lines[l + 1];
    setTarget(n ? n.firstWord : total, 'manual');
  }, [script, setTarget, total]);

  const prev = useCallback(() => {
    const { line: l, frac } = lineAt(script, targetRef.current);
    const to = frac > 0.25 || l === 0 ? script.lines[l] : script.lines[l - 1];
    setTarget(to ? to.firstWord : 0, 'manual');
  }, [script, setTarget]);

  const reset = useCallback(() => {
    targetRef.current = 0;
    shownRef.current = 0;
    targetLineRef.current = 0;
    anchorRef.current = 0;
    heardAtRef.current = performance.now();
    setLine(0);
  }, []);

  // A new script starts from the top.
  useEffect(() => {
    reset();
  }, [script, reset]);

  return { shownRef, line, atEnd, autoScrolling, getTarget, voiceFrom, setTarget, next, prev, reset };
}
