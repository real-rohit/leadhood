/**
 * One take = audio + a precomputed performance. `frameAt` is pure: give it a time, get the frame.
 * That keeps preview, MediaRecorder export, frame-exact WebCodecs export and a headless render equal.
 */
import type { AvatarFrame, AvatarPerformance, SpeechResult, WordTiming } from './types';
import { buildVisemeTrack, mouthFromEnergy, mouthFromVisemes, sampleEnvelope, sampleVisemes } from './schedule';
import { blinkAmount, buildBlinks, buildGestures, gestureLevels, headPose, seedFromText } from './motion';

/** Time after the last word kept on screen (a smile before the cut). */
export const TAIL_MS = 600;
const SPEAKING_PAD_MS = 150;

export function buildPerformance(
  speech: Pick<SpeechResult, 'durationMs' | 'words' | 'visemes'>,
  opts: { seed?: number; envelope?: number[]; envelopeStepMs?: number } = {},
): AvatarPerformance {
  const words = [...speech.words].sort((a, b) => a.startMs - b.startMs);
  const lastEnd = words.length ? words[words.length - 1].endMs : 0;
  const durationMs = Math.max(speech.durationMs, lastEnd + TAIL_MS);
  const seed = opts.seed ?? seedFromText(words.map((w) => w.text).join(' '));
  const visemes = speech.visemes?.length ? [...speech.visemes].sort((a, b) => a.startMs - b.startMs) : buildVisemeTrack(words);
  return {
    durationMs,
    visemes,
    envelope: visemes.length ? undefined : opts.envelope,
    envelopeStepMs: opts.envelopeStepMs,
    blinks: buildBlinks(durationMs, seed),
    gestures: buildGestures(words, durationMs, seed),
    words,
    seed,
  };
}

export function isSpeaking(words: WordTiming[], t: number): boolean {
  return words.some((w) => t >= w.startMs - SPEAKING_PAD_MS && t <= w.endMs + SPEAKING_PAD_MS);
}

export function frameAt(perf: AvatarPerformance, tMs: number): AvatarFrame {
  const t = Math.max(0, Math.min(perf.durationMs, tMs));
  const speaking = isSpeaking(perf.words, t);
  let visemes = {};
  let mouth;
  if (perf.visemes.length) {
    visemes = sampleVisemes(perf.visemes, t);
    mouth = mouthFromVisemes(visemes);
  } else if (perf.envelope?.length) {
    mouth = mouthFromEnergy(sampleEnvelope(perf.envelope, perf.envelopeStepMs ?? 10, t));
  } else {
    mouth = mouthFromVisemes({});
  }
  const lv = gestureLevels(perf.gestures, t);
  const firstStart = perf.words[0]?.startMs ?? 0;
  const lastEnd = perf.words[perf.words.length - 1]?.endMs ?? 0;
  // Warm smile before the first word and after the last one; a light one while talking.
  const edge = t < firstStart ? 1 : t > lastEnd ? Math.min(1, (t - lastEnd) / 400) : 0;
  const smile = 0.25 + 0.45 * edge;
  return {
    tMs: t,
    mouth,
    visemes,
    blink: blinkAmount(perf.blinks, t),
    brow: Math.max(lv.browRaise, 0.25 * lv.open),
    head: headPose(t, perf.seed, speaking, perf.gestures),
    smile,
    gesture: { wave: lv.wave, point: lv.point, open: lv.open },
    speaking,
  };
}
