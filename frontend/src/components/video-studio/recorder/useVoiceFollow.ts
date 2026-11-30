'use client';

import { useEffect, useRef, useState } from 'react';
import { followVoice, splitSpoken } from './logic';

/** Minimal Web Speech API shape (not in the TS DOM lib everywhere). */
interface SpeechResultList {
  length: number;
  [i: number]: { isFinal: boolean; 0: { transcript: string } };
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: SpeechResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechCtor = new () => SpeechRecognitionLike;

export function speechRecognitionCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceFollowStatus = 'unsupported' | 'idle' | 'listening' | 'failed';

/**
 * Listens while `active` and moves the word position forward to where the speaker is.
 * `onPosition` is called with the new word position. Status `failed` / `unsupported` means
 * the prompter should scroll at its fixed speed instead.
 */
export function useVoiceFollow(opts: {
  active: boolean;
  lang: string;
  words: string[];
  getPosition: () => number;
  onPosition: (wordPos: number) => void;
}): VoiceFollowStatus {
  const { active, lang, words } = opts;
  const [status, setStatus] = useState<VoiceFollowStatus>(() => (speechRecognitionCtor() ? 'idle' : 'unsupported'));
  const cb = useRef(opts);
  useEffect(() => {
    cb.current = opts;
  });

  useEffect(() => {
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      setStatus('unsupported');
      return;
    }
    if (!active) {
      setStatus((s) => (s === 'failed' ? s : 'idle'));
      return;
    }
    let stopped = false;
    let rec: SpeechRecognitionLike | null = null;
    let restarts = 0;
    const startOne = () => {
      rec = new Ctor();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        // Words of the newest result (interim included) are the freshest position signal.
        let text = '';
        for (let i = Math.max(0, e.results.length - 2); i < e.results.length; i++) text += ` ${e.results[i][0].transcript}`;
        const tail = splitSpoken(text).slice(-6);
        const pos = cb.current.getPosition();
        const next = followVoice(words, pos, tail);
        if (next > pos) cb.current.onPosition(next);
        restarts = 0;
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'network' || e.error === 'language-not-supported') {
          stopped = true;
          setStatus('failed');
        }
      };
      rec.onend = () => {
        // Chrome ends a session after silence or ~60 s; keep listening while the take runs.
        if (stopped) return;
        if (++restarts > 5) {
          setStatus('failed');
          return;
        }
        try {
          startOne();
        } catch {
          setStatus('failed');
        }
      };
      rec.start();
    };
    try {
      startOne();
      setStatus('listening');
    } catch {
      setStatus('failed');
    }
    return () => {
      stopped = true;
      const r = rec as SpeechRecognitionLike | null;
      if (r) {
        r.onend = null;
        r.onresult = null;
        try {
          r.abort();
        } catch {
          // Already stopped.
        }
      }
    };
  }, [active, lang, words]);

  return status;
}
