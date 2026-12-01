'use client';

/**
 * Free in-browser voice for the AI Agent: Web Speech API recognition (listen)
 * and speechSynthesis (speak). Both are optional — callers check `supported`.
 *
 * Web Speech recognition normally runs on Google's servers, which only Google
 * Chrome can reach; other Chromium browsers (Dia, Arc, Brave…) fail with
 * 'network'. Then listening moves to the browser's on-device recognizer when it
 * has one (language pack installed once), else `error` = 'unsupported-browser'.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AssistantLanguage } from '@/services/assistant.service';

type RecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
};

/** Remembered per browser once the server recognizer failed with 'network'. */
const LOCAL_STT_KEY = 'vq.agent.localStt';

type LocalAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';
type RecognitionStatics = {
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<LocalAvailability>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
};

function readLocalStt(): boolean {
  try {
    return window.localStorage.getItem(LOCAL_STT_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberLocalStt() {
  try {
    window.localStorage.setItem(LOCAL_STT_KEY, '1');
  } catch {
    /* storage blocked */
  }
}

/**
 * A language the on-device recognizer can use now (installing its pack when
 * it is downloadable), or null when the browser has no on-device recognizer.
 */
async function localLang(Ctor: RecognitionStatics, lang: string): Promise<string | null> {
  if (typeof Ctor.available !== 'function') return null;
  for (const l of Array.from(new Set([lang, 'en-US']))) {
    try {
      const a = await Ctor.available({ langs: [l], processLocally: true });
      if (a === 'available') return l;
      if ((a === 'downloadable' || a === 'downloading') && typeof Ctor.install === 'function') {
        if (await Ctor.install({ langs: [l], processLocally: true })) return l;
      }
    } catch {
      /* try the next language */
    }
  }
  return null;
}

function recognitionCtor(): (new () => RecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** Hinglish speakers are best heard as hi-IN (it returns Roman + Devanagari mixes). */
export function speechLangFor(language: AssistantLanguage | undefined): string {
  if (language === 'hindi' || language === 'hinglish') return 'hi-IN';
  return 'en-IN';
}

export type ListenState = 'idle' | 'listening' | 'error';

/**
 * Listen once: interim text arrives live through onInterim, the final text
 * through onFinal (then it stops). `error` holds the last error code
 * ('not-allowed', 'no-speech', …).
 */
export function useSpeechRecognition(opts: {
  lang: string;
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  /** A turn ended with nothing heard (no-speech / no-match / empty end). */
  onSilence?: () => void;
  onStart?: () => void;
  onEnd?: () => void;
}) {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<ListenState>('idle');
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<RecognitionLike | null>(null);
  /** The server recognizer is out of reach: listen on-device only. */
  const localRef = useRef(false);
  /** The latest start(), so an ended turn can retry on-device. */
  const startRef = useRef<() => Promise<void>>(async () => {});
  const finalSent = useRef(false);
  const mountedRef = useRef(true);
  const handlers = useRef(opts);
  useEffect(() => {
    handlers.current = opts;
  });

  useEffect(() => {
    mountedRef.current = true;
    localRef.current = readLocalStt();
    setSupported(Boolean(recognitionCtor()));
    return () => {
      mountedRef.current = false;
      try {
        recRef.current?.abort();
      } catch {
        /* already stopped */
      }
    };
  }, []);

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const start = useCallback(async () => {
    // A late timer (hands-free relisten) must not open the mic after the screen left.
    if (!mountedRef.current) return;
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    try {
      recRef.current?.abort();
    } catch {
      /* none running */
    }
    let lang = handlers.current.lang;
    if (localRef.current) {
      const local = await localLang(Ctor as unknown as RecognitionStatics, lang);
      if (!mountedRef.current) return;
      if (!local) {
        setError('unsupported-browser');
        setState('error');
        return;
      }
      lang = local;
    }
    const rec = new Ctor();
    rec.lang = lang;
    if (localRef.current) (rec as RecognitionLike & { processLocally?: boolean }).processLocally = true;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    finalSent.current = false;
    let lastInterim = '';
    let silent = false;
    let goLocal = false;
    rec.onstart = () => {
      setError(null);
      setState('listening');
      handlers.current.onStart?.();
    };
    rec.onresult = (e: any) => {
      let interim = '';
      let final = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) final += r[0].transcript;
        else interim += r[0].transcript;
      }
      if (interim) {
        lastInterim = interim;
        handlers.current.onInterim?.(interim);
      }
      if (final.trim() && !finalSent.current) {
        finalSent.current = true;
        handlers.current.onFinal(final.trim());
      }
    };
    rec.onerror = (e: any) => {
      const code = String(e?.error || 'error');
      // Not Google Chrome: Google's speech service is out of reach. Retry this
      // turn on the browser's on-device recognizer when it has one.
      if (code === 'network' && !localRef.current) {
        if (typeof (Ctor as unknown as RecognitionStatics).available === 'function') {
          localRef.current = true;
          rememberLocalStt();
          goLocal = true;
        } else {
          setError('unsupported-browser');
          setState('error');
        }
        return;
      }
      if (code === 'no-speech' || code === 'no-match') silent = true;
      const quiet = code === 'aborted' || code === 'no-speech' || code === 'no-match';
      if (!quiet) setError(code);
      setState(quiet ? 'idle' : 'error');
    };
    rec.onend = () => {
      if (goLocal) {
        void startRef.current();
        return;
      }
      // Some browsers end without a final result: send what was heard.
      if (!finalSent.current && lastInterim.trim()) {
        finalSent.current = true;
        handlers.current.onFinal(lastInterim.trim());
      } else if (!finalSent.current) {
        silent = true;
      }
      setState((s) => (s === 'error' ? s : 'idle'));
      handlers.current.onEnd?.();
      if (silent && !finalSent.current) handlers.current.onSilence?.();
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    startRef.current = start;
  }, [start]);

  return useMemo(() => ({ supported, state, error, start, stop }), [supported, state, error, start, stop]);
}

/** Text fit for speaking: no emoji, markdown, links or bullets. */
export function speakableText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_~#>|]+/g, ' ')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\p{Extended_Pictographic}|‍|️/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickVoice(lang: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const want = lang.toLowerCase();
  return (
    voices.find((v) => v.lang.toLowerCase() === want && /google|natural|neural/i.test(v.name)) ||
    voices.find((v) => v.lang.toLowerCase() === want) ||
    voices.find((v) => v.lang.toLowerCase().endsWith('-in')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(want.slice(0, 2))) ||
    null
  );
}

/** speechSynthesis with an Indian voice when the browser has one. */
export function useSpeechSynthesis() {
  const [supported, setSupported] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  /** Bumped on every cancel / new speak: an utterance from an older turn ended by cancel. */
  const turnRef = useRef(0);

  useEffect(() => {
    const ok = typeof window !== 'undefined' && 'speechSynthesis' in window;
    setSupported(ok);
    if (!ok) return;
    // Voices load async in Chrome; touching the list starts the load.
    window.speechSynthesis.getVoices();
    const onVoices = () => window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', onVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', onVoices);
      turnRef.current += 1;
      window.speechSynthesis.cancel();
    };
  }, []);

  const cancel = useCallback(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    turnRef.current += 1;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  /**
   * onEnd gets `cancelled = true` when the speech was cut off (cancel, barge-in,
   * a newer speak, unmount) rather than finished — callers then skip follow-ups
   * such as reopening the mic.
   */
  const speak = useCallback((text: string, lang: string, onEnd?: (cancelled: boolean) => void) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      onEnd?.(false);
      return;
    }
    const clean = speakableText(text);
    if (!clean) {
      onEnd?.(false);
      return;
    }
    turnRef.current += 1;
    const turn = turnRef.current;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const voice = pickVoice(lang);
    if (voice) u.voice = voice;
    u.lang = voice?.lang || lang;
    u.rate = 1.03;
    u.pitch = 1;
    let ended = false;
    const finish = (cancelled: boolean) => {
      if (ended) return;
      ended = true;
      const stale = turn !== turnRef.current;
      if (!stale) setSpeaking(false);
      onEnd?.(cancelled || stale);
    };
    u.onstart = () => {
      if (turn === turnRef.current) setSpeaking(true);
    };
    u.onend = () => finish(false);
    u.onerror = (e) => {
      const code = (e as SpeechSynthesisErrorEvent)?.error;
      finish(code === 'canceled' || code === 'interrupted');
    };
    window.speechSynthesis.speak(u);
  }, []);

  return useMemo(() => ({ supported, speaking, speak, cancel }), [supported, speaking, speak, cancel]);
}

/** A boolean kept in localStorage (per browser), safe when storage is blocked. */
export function useStoredFlag(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === '1') setValue(true);
      else if (raw === '0') setValue(false);
    } catch {
      /* storage blocked */
    }
  }, [key]);
  const set = useCallback(
    (v: boolean) => {
      setValue(v);
      try {
        window.localStorage.setItem(key, v ? '1' : '0');
      } catch {
        /* storage blocked */
      }
    },
    [key],
  );
  return [value, set];
}
