'use client';

/**
 * Voice input for the agent composer: the browser's speech recognition for the words, and a
 * tiny analyser on the same mic for the level the orb reacts to. Nothing leaves the browser
 * except what the browser's own recognition does. Hidden where the browser has no recognition.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { orbSignal } from './orbSignal';

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useMic(onText: (text: string, final: boolean) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const stopLevel = useRef<() => void>(() => undefined);
  const textCb = useRef(onText);
  useEffect(() => {
    textCb.current = onText;
  });

  useEffect(() => setSupported(Boolean(recognitionCtor())), []);

  const stop = useCallback(() => {
    rec.current?.stop();
    stopLevel.current();
    stopLevel.current = () => undefined;
    orbSignal.setMic(0);
    setListening(false);
  }, []);

  const start = useCallback(async () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = document.documentElement.lang || navigator.language || 'en-IN';
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => {
      let text = '';
      let final = false;
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        final = e.results[i].isFinal;
      }
      textCb.current(text, final);
    };
    r.onend = stop;
    r.onerror = stop;
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      stop();
      return;
    }
    stopLevel.current = await meter();
  }, [stop]);

  useEffect(() => () => {
    rec.current?.abort();
    stopLevel.current();
    orbSignal.setMic(0);
  }, []);

  return { supported, listening, start, stop };
}

/** Feeds the mic's loudness to the orb; returns a stop function. */
async function meter(): Promise<() => void> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 256;
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    let raf = 0;
    const tick = () => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const b of buf) sum += ((b - 128) / 128) ** 2;
      orbSignal.setMic(Math.min(1, Math.sqrt(sum / buf.length) * 4));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((tr) => tr.stop());
      void ctx.close();
    };
  } catch {
    return () => undefined;
  }
}
