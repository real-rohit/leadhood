/**
 * Shared types of the Avatar mode core. The core is plain TypeScript with no DOM use, so the same
 * code runs in the browser preview, the MediaRecorder export, tests and a headless render.
 */

/** The 15 Oculus / ARKit-style visemes (the same set TalkingHead, Azure and most rigs use). */
export const VISEMES = ['sil', 'PP', 'FF', 'TH', 'DD', 'kk', 'CH', 'SS', 'nn', 'RR', 'aa', 'E', 'I', 'O', 'U'] as const;
export type Viseme = (typeof VISEMES)[number];

/** One spoken word with its time in the audio (ms from the start). */
export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
}

/** A viseme the TTS gave directly (Azure-style), or one we made from the words. */
export interface VisemeKey {
  viseme: Viseme;
  startMs: number;
  endMs: number;
}

/** What `getSpeech` returns: the audio plus how it lines up with the words. */
export interface SpeechResult {
  /** Encoded audio (wav / mp3 / ogg). Null when the provider only gives timings. */
  audio: Blob | null;
  durationMs: number;
  words: WordTiming[];
  /** Optional: visemes straight from the TTS. When set they win over the ones made from text. */
  visemes?: VisemeKey[];
  provider: string;
}

/** Text-to-speech with timings. ElevenLabs is plugged in by another session; tests and the demo use the mock. */
export interface SpeechProvider {
  readonly id: string;
  getSpeech(text: string, voiceId: string): Promise<SpeechResult>;
}

/** How the mouth looks at one moment, renderer independent (all 0..1). */
export interface MouthShape {
  /** Jaw / lips apart. */
  open: number;
  /** Lips stretched sideways (E, I, SS). */
  wide: number;
  /** Lips rounded forward (O, U). */
  round: number;
  /** Lips pressed together (PP). */
  closed: number;
  /** Upper teeth visible (FF, TH, SS, E). */
  teeth: number;
  /** Tongue tip visible (TH, DD, nn). */
  tongue: number;
}

export interface HeadPose {
  /** Radians. Positive yaw turns to the viewer's right, positive pitch looks down, positive roll tilts right. */
  yaw: number;
  pitch: number;
  roll: number;
}

/** Everything a renderer needs for one frame. */
export interface AvatarFrame {
  tMs: number;
  mouth: MouthShape;
  /** Weights per viseme (sum ≤ 1), for rigs with real viseme blend shapes (VRM, ARKit). */
  visemes: Partial<Record<Viseme, number>>;
  /** 0 = eyes open, 1 = closed. */
  blink: number;
  /** 0..1 eyebrow raise. */
  brow: number;
  head: HeadPose;
  /** 0..1 smile (idle warmth plus the start/end of the clip). */
  smile: number;
  /** Hand gestures, 0..1 each. */
  gesture: { wave: number; point: number; open: number };
  /** True while speaking (not between sentences). */
  speaking: boolean;
}

export type GestureKind = 'wave' | 'point' | 'open' | 'nod' | 'browRaise' | 'tilt';

export interface GestureEvent {
  kind: GestureKind;
  startMs: number;
  endMs: number;
  /** Peak strength 0..1. */
  strength: number;
}

export interface BlinkEvent {
  startMs: number;
  durationMs: number;
}

/** Everything precomputed for one take; `frameAt(performance, t)` reads it per frame. */
export interface AvatarPerformance {
  durationMs: number;
  visemes: VisemeKey[];
  /** Energy envelope fallback (one value per `envelopeStepMs`), used when there are no visemes. */
  envelope?: number[];
  envelopeStepMs?: number;
  blinks: BlinkEvent[];
  gestures: GestureEvent[];
  words: WordTiming[];
  seed: number;
}

export type Aspect = '9:16' | '1:1' | '16:9';
