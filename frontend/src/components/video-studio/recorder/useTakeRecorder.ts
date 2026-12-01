'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { pickMimeType } from './logic';

export interface FinishedRecording {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

export interface TakeRecorder {
  recording: boolean;
  /** ms since the take started (updates a few times a second). */
  elapsedMs: number;
  /** ms since start, exact, for line marks. -1 when not recording. */
  now: () => number;
  start: () => boolean;
  stop: () => void;
  mimeType: string;
  supported: boolean;
  error: string | null;
}

/** One MediaRecorder take at a time. `onFinished` gets the whole take when it stops. */
export function useTakeRecorder(
  stream: MediaStream | null,
  onFinished: (rec: FinishedRecording) => void,
  opts: { videoBitsPerSecond: number; maxMs: number },
): TakeRecorder {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const startedAt = useRef<number>(-1);
  const finishedRef = useRef(onFinished);
  useEffect(() => {
    finishedRef.current = onFinished;
  }, [onFinished]);

  const supported = typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined';
  const [mimeType] = useState(() =>
    supported ? pickMimeType((t) => window.MediaRecorder.isTypeSupported(t)) : '',
  );

  const now = useCallback(() => (startedAt.current < 0 ? -1 : performance.now() - startedAt.current), []);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
  }, []);

  const start = useCallback(() => {
    if (!stream || !supported || recRef.current) return false;
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: opts.videoBitsPerSecond,
        audioBitsPerSecond: 128_000,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) parts.push(e.data);
    };
    rec.onerror = (e) => setError(String((e as unknown as { error?: Error }).error?.message ?? 'recorder error'));
    rec.onstop = () => {
      const durationMs = startedAt.current < 0 ? 0 : performance.now() - startedAt.current;
      const type = rec.mimeType || mimeType || 'video/webm';
      startedAt.current = -1;
      recRef.current = null;
      setRecording(false);
      finishedRef.current({ blob: new Blob(parts, { type }), mimeType: type, durationMs: Math.round(durationMs) });
    };
    setError(null);
    // 1 s slices: a crash or a closed tab loses at most a second, and memory stays flat-ish.
    rec.start(1000);
    startedAt.current = performance.now();
    recRef.current = rec;
    setElapsedMs(0);
    setRecording(true);
    return true;
  }, [stream, supported, mimeType, opts.videoBitsPerSecond]);

  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => {
      const ms = now();
      setElapsedMs(ms);
      if (ms >= opts.maxMs) stop();
    }, 250);
    return () => clearInterval(id);
  }, [recording, now, stop, opts.maxMs]);

  // Losing the stream (camera unplugged) ends the take cleanly.
  useEffect(() => {
    if (!stream) stop();
  }, [stream, stop]);

  useEffect(
    () => () => {
      const rec = recRef.current;
      if (rec && rec.state !== 'inactive') {
        rec.onstop = null;
        rec.stop();
      }
    },
    [],
  );

  return { recording, elapsedMs, now, start, stop, mimeType, supported, error };
}
