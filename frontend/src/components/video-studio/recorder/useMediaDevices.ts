'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type MediaError = 'denied' | 'notFound' | 'inUse' | 'insecure' | 'unsupported' | 'other';

export interface MediaDevicesState {
  stream: MediaStream | null;
  cameras: MediaDeviceInfo[];
  mics: MediaDeviceInfo[];
  cameraId: string | null;
  micId: string | null;
  error: MediaError | null;
  starting: boolean;
  setCameraId: (id: string) => void;
  setMicId: (id: string) => void;
  /** Ask for camera + mic again (after a denied prompt, or to switch phone cameras). */
  restart: () => void;
}

function classify(err: unknown): MediaError {
  const name = (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'notFound';
  if (name === 'NotReadableError' || name === 'AbortError') return 'inUse';
  return 'other';
}

/** Camera + mic stream with device pickers. Re-opens the stream when a device is changed. */
export function useMediaDevices(portrait = false): MediaDevicesState {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  // Requested ids drive the stream; active ids are what the browser actually opened.
  const [cameraId, setCameraId] = useState<string | null>(null);
  const [micId, setMicId] = useState<string | null>(null);
  const [activeCameraId, setActiveCameraId] = useState<string | null>(null);
  const [activeMicId, setActiveMicId] = useState<string | null>(null);
  const [error, setError] = useState<MediaError | null>(null);
  const [starting, setStarting] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const streamRef = useRef<MediaStream | null>(null);

  const listDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setCameras(all.filter((d) => d.kind === 'videoinput'));
      setMics(all.filter((d) => d.kind === 'audioinput'));
    } catch {
      // Listing is optional: the default devices still work.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (typeof window === 'undefined') return;
    if (!window.isSecureContext) {
      setError('insecure');
      setStarting(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('unsupported');
      setStarting(false);
      return;
    }
    setStarting(true);
    // Ideal values only: a laptop camera that can't do upright still opens (the take card then warns).
    const video: MediaTrackConstraints = {
      width: { ideal: portrait ? 1080 : 1920 },
      height: { ideal: portrait ? 1920 : 1080 },
      aspectRatio: { ideal: portrait ? 9 / 16 : 16 / 9 },
      frameRate: { ideal: 30 },
      ...(cameraId ? { deviceId: { exact: cameraId } } : { facingMode: 'user' }),
    };
    const audio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(micId ? { deviceId: { exact: micId } } : {}),
    };
    // Stop the old tracks first: phones often can't open two cameras at once.
    streamRef.current?.getTracks().forEach((t) => t.stop());
    navigator.mediaDevices
      .getUserMedia({ video, audio })
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = s;
        setStream(s);
        setError(null);
        const v = s.getVideoTracks()[0]?.getSettings().deviceId;
        const a = s.getAudioTracks()[0]?.getSettings().deviceId;
        setActiveCameraId(v ?? null);
        setActiveMicId(a ?? null);
        await listDevices();
      })
      .catch((err) => {
        if (cancelled) return;
        setStream(null);
        setError(classify(err));
      })
      .finally(() => {
        if (!cancelled) setStarting(false);
      });
    return () => {
      cancelled = true;
    };
    // cameraId / micId changes re-open the stream on purpose.
  }, [cameraId, micId, attempt, listDevices, portrait]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    navigator.mediaDevices.addEventListener('devicechange', listDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', listDevices);
  }, [listDevices]);

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    },
    [],
  );

  const restart = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    stream,
    cameras,
    mics,
    cameraId: activeCameraId ?? cameraId,
    micId: activeMicId ?? micId,
    error,
    starting,
    setCameraId,
    setMicId,
    restart,
  };
}
