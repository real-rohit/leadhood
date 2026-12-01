'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { framingHints, meanLuma, noiseFloorDb, rmsDb } from './logic';
import type { FaceBox, FaceDetectionOptions, FramingHintKey } from './types';

// Keep in step with the installed @mediapipe/tasks-vision version (package.json).
const MEDIAPIPE_VERSION = '1.1.1';
const DEFAULT_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const DEFAULT_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

const FACE_EVERY_MS = 200;
const LIGHT_EVERY_MS = 500;
const AUDIO_WINDOW = 90; // ~3 s of levels at 30 per second

export interface LiveHints {
  hints: FramingHintKey[];
  face: FaceBox | null | undefined;
  brightness: number | undefined;
  /** Current mic level in dBFS, for the level meter. */
  levelDb: number;
  noiseDb: number | undefined;
  /** 'off' when MediaPipe could not load (hints then use light and sound only). */
  faceStatus: 'loading' | 'on' | 'off';
}

type Detector = {
  detectForVideo: (v: HTMLVideoElement, ts: number) => {
    detections: Array<{
      boundingBox?: { originX: number; originY: number; width: number; height: number };
      keypoints: Array<{ x: number; y: number }>;
    }>;
  };
  close: () => void;
};

async function loadDetector(opts: FaceDetectionOptions): Promise<Detector> {
  const vision = await import('@mediapipe/tasks-vision');
  const fileset = await vision.FilesetResolver.forVisionTasks(opts.wasmBaseUrl ?? DEFAULT_WASM);
  const make = (delegate: 'GPU' | 'CPU') =>
    vision.FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: opts.modelAssetPath ?? DEFAULT_MODEL, delegate },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.5,
    });
  try {
    return (await make('GPU')) as unknown as Detector;
  } catch {
    return (await make('CPU')) as unknown as Detector;
  }
}

/**
 * Framing, light and sound hints from the live preview. Face detection runs a few times a
 * second; light is sampled from a tiny canvas; sound from an AnalyserNode on the mic track.
 */
export function useLiveHints(
  videoRef: RefObject<HTMLVideoElement | null>,
  stream: MediaStream | null,
  faceOptions: FaceDetectionOptions | false,
  enabled = true,
): LiveHints {
  const [face, setFace] = useState<FaceBox | null | undefined>(undefined);
  const [brightness, setBrightness] = useState<number | undefined>(undefined);
  const [levelDb, setLevelDb] = useState(-100);
  const [noiseDb, setNoiseDb] = useState<number | undefined>(undefined);
  const [peakDb, setPeakDb] = useState<number | undefined>(undefined);
  const [faceStatus, setFaceStatus] = useState<LiveHints['faceStatus']>(faceOptions ? 'loading' : 'off');
  const detectorRef = useRef<Detector | null>(null);
  const faceKey = faceOptions ? `${faceOptions.wasmBaseUrl ?? ''}|${faceOptions.modelAssetPath ?? ''}` : '';

  // Face detector (lazy, once per options).
  useEffect(() => {
    if (!faceOptions || !enabled) {
      setFaceStatus('off');
      return;
    }
    let cancelled = false;
    setFaceStatus('loading');
    loadDetector(faceOptions)
      .then((d) => {
        if (cancelled) return d.close();
        detectorRef.current = d;
        setFaceStatus('on');
      })
      .catch(() => {
        if (!cancelled) setFaceStatus('off');
      });
    return () => {
      cancelled = true;
      detectorRef.current?.close();
      detectorRef.current = null;
    };
    // faceKey stands for faceOptions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faceKey, enabled]);

  // Video loop: face + light.
  useEffect(() => {
    if (!stream || !enabled) return;
    let raf = 0;
    let lastFace = 0;
    let lastLight = 0;
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const v = videoRef.current;
      if (!v || v.readyState < 2 || !v.videoWidth) return;
      if (now - lastLight > LIGHT_EVERY_MS && ctx) {
        lastLight = now;
        try {
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          setBrightness(meanLuma(ctx.getImageData(0, 0, canvas.width, canvas.height).data));
        } catch {
          // A frame that isn't ready yet; try on the next tick.
        }
      }
      const d = detectorRef.current;
      if (d && now - lastFace > FACE_EVERY_MS) {
        lastFace = now;
        try {
          const res = d.detectForVideo(v, now);
          const best = res.detections
            .filter((x) => x.boundingBox)
            .sort((a, b) => b.boundingBox!.width * b.boundingBox!.height - a.boundingBox!.width * a.boundingBox!.height)[0];
          if (!best?.boundingBox) setFace(null);
          else {
            const b = best.boundingBox;
            const eyes = best.keypoints.slice(0, 2);
            setFace({
              x: b.originX / v.videoWidth,
              y: b.originY / v.videoHeight,
              w: b.width / v.videoWidth,
              h: b.height / v.videoHeight,
              eyeY: eyes.length === 2 ? (eyes[0].y + eyes[1].y) / 2 : undefined,
            });
          }
        } catch {
          // Detector hiccup (e.g. a resized frame); the next tick retries.
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stream, enabled, videoRef]);

  useEffect(() => {
    if (faceStatus !== 'on') setFace(undefined);
  }, [faceStatus]);

  // Audio loop: level, noise floor, peak.
  useEffect(() => {
    if (!stream || !enabled || !stream.getAudioTracks().length) return;
    const AC: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    const source = ac.createMediaStreamSource(stream);
    const analyser = ac.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const levels: number[] = [];
    let n = 0;
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      const db = rmsDb(buf);
      levels.push(db);
      if (levels.length > AUDIO_WINDOW) levels.shift();
      if (++n % 3 === 0) {
        setLevelDb(db);
        if (levels.length >= AUDIO_WINDOW / 2) {
          setNoiseDb(noiseFloorDb(levels));
          setPeakDb(Math.max(...levels));
        }
      }
    }, 33);
    // Phones start AudioContexts suspended until a tap.
    const resume = () => ac.state === 'suspended' && ac.resume().catch(() => undefined);
    resume();
    window.addEventListener('pointerdown', resume);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', resume);
      source.disconnect();
      ac.close().catch(() => undefined);
    };
  }, [stream, enabled]);

  const hints = framingHints({ face: faceStatus === 'on' ? face : undefined, brightness, noiseFloorDb: noiseDb, peakDb });
  return { hints, face, brightness, levelDb, noiseDb, faceStatus };
}
