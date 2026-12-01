/**
 * The style profile of a reference video: ffmpeg numbers + Gemini's timed notes (it watches) +
 * Claude's decision (it reads the notes, numbers and key frames). This file is pure: the schemas
 * both models answer in, and `buildStyleProfile`, which merges them, checks every time against the
 * shot list and writes the planner rules. The planner copies pacing, structure and look only.
 */
import type { ReferenceStats } from './studio-reference-stats.util.js';

export const NEVER_COPY_RULE =
  "Follow the reference's pacing, structure and look only. Never copy its people, logos, brand names, words, on-screen text or footage.";

export type PacingLabel = 'fast' | 'medium' | 'slow';
export type Energy = 'low' | 'medium' | 'high';

export interface StyleBeat {
  label: string;
  startSec: number;
  endSec: number;
  description: string;
}

export interface StyleProfile {
  version: 1;
  /** Who filled it: numbers only, Gemini notes, Gemini + Claude, or Claude from frames only. */
  source: 'stats' | 'gemini' | 'gemini_claude' | 'claude_frames';
  durationSec: number;
  aspect: '9:16' | '1:1' | '16:9' | 'other';
  pacing: {
    label: PacingLabel;
    avgShotSec: number;
    medianShotSec: number;
    cutsPer10s: number;
    hookCutsIn3s: number;
    beatSynced: boolean;
  };
  hook: { type: string; description: string };
  structure: StyleBeat[];
  captions: {
    position: 'top' | 'middle' | 'bottom' | 'none';
    wordsPerLine: number | null;
    colours: string[];
    animation: string;
    casing: 'upper' | 'normal' | 'mixed';
  };
  transitions: string[];
  brollShare: number | null;
  textCards: { used: boolean; style: string };
  music: { energy: Energy | null; bpm: number | null; mood: string };
  sound: { loudnessLufs: number | null; silenceShare: number };
  cta: { type: string; atSec: number | null };
  cameraMoves: string[];
  look: { grade: string; palette: string[] };
  /** Plain rules the planner follows. */
  rules: string[];
  warnings: string[];
  neverCopy: string;
}

const STR = { type: 'string' };
const NUM = { type: 'number' };
const STRS = { type: 'array', items: STR };

/** What Gemini writes while it watches (video + sound). Times in seconds. */
export const GEMINI_WATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    hookType: { type: 'STRING', description: 'question | bold claim | surprising fact | problem | demo | story | other' },
    hookDescription: { type: 'STRING' },
    beats: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          startSec: { type: 'NUMBER' },
          endSec: { type: 'NUMBER' },
          label: { type: 'STRING', description: 'hook | problem | solution | proof | benefit | demo | offer | cta | other' },
          description: { type: 'STRING', description: 'What happens, in general terms. No brand names or quotes.' },
        },
        required: ['startSec', 'endSec', 'label', 'description'],
      },
    },
    captionPosition: { type: 'STRING', description: 'top | middle | bottom | none' },
    captionWordsPerLine: { type: 'NUMBER' },
    captionColours: { type: 'ARRAY', items: { type: 'STRING' } },
    captionAnimation: { type: 'STRING' },
    captionCasing: { type: 'STRING', description: 'upper | normal | mixed' },
    transitions: { type: 'ARRAY', items: { type: 'STRING' } },
    brollShare: { type: 'NUMBER', description: '0..1 share of time without the speaker on screen' },
    textCards: { type: 'STRING', description: 'none, or how full-screen text cards look' },
    musicEnergy: { type: 'STRING', description: 'low | medium | high | none' },
    musicMood: { type: 'STRING' },
    ctaType: { type: 'STRING' },
    ctaAtSec: { type: 'NUMBER' },
    cameraMoves: { type: 'ARRAY', items: { type: 'STRING' } },
    grade: { type: 'STRING', description: 'colour grade in a few words' },
    palette: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['hookType', 'beats', 'captionPosition', 'transitions', 'musicEnergy', 'ctaType'],
};

export interface GeminiWatchNotes {
  hookType?: string;
  hookDescription?: string;
  beats?: Array<{ startSec?: number; endSec?: number; label?: string; description?: string }>;
  captionPosition?: string;
  captionWordsPerLine?: number;
  captionColours?: string[];
  captionAnimation?: string;
  captionCasing?: string;
  transitions?: string[];
  brollShare?: number;
  textCards?: string;
  musicEnergy?: string;
  musicMood?: string;
  ctaType?: string;
  ctaAtSec?: number;
  cameraMoves?: string[];
  grade?: string;
  palette?: string[];
}

/** What Claude decides (same keys as the profile parts it owns). */
export const CLAUDE_PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    hookType: STR,
    hookDescription: STR,
    structure: {
      type: 'array',
      items: {
        type: 'object',
        properties: { label: STR, startSec: NUM, endSec: NUM, description: STR },
        required: ['label', 'startSec', 'endSec', 'description'],
      },
    },
    captionPosition: STR,
    captionWordsPerLine: NUM,
    captionColours: STRS,
    captionAnimation: STR,
    captionCasing: STR,
    transitions: STRS,
    brollShare: NUM,
    textCards: STR,
    musicEnergy: STR,
    musicMood: STR,
    ctaType: STR,
    ctaAtSec: NUM,
    cameraMoves: STRS,
    grade: STR,
    palette: STRS,
    rules: STRS,
  },
  required: ['hookType', 'structure', 'captionPosition', 'transitions', 'rules'],
};

export type ClaudeProfileDecision = Omit<GeminiWatchNotes, 'beats'> & {
  structure?: GeminiWatchNotes['beats'];
  rules?: string[];
};

const clean = (v: unknown, max = 200) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const list = (v: unknown, max = 8) =>
  (Array.isArray(v) ? v : []).map((x) => clean(x, 60)).filter(Boolean).slice(0, max);
const num = (v: unknown, lo: number, hi: number): number | null => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : Math.min(hi, Math.max(lo, n));
};
const round1 = (n: number) => Math.round(n * 10) / 10;

export function pacingLabel(medianShotMs: number, cutsPer10s: number): PacingLabel {
  if (medianShotMs > 0 && medianShotMs <= 1800) return 'fast';
  if (cutsPer10s >= 4) return 'fast';
  if (medianShotMs >= 4500 || (cutsPer10s > 0 && cutsPer10s < 1.5)) return 'slow';
  return 'medium';
}

function aspectOf(w: number, h: number): StyleProfile['aspect'] {
  if (!w || !h) return 'other';
  const r = w / h;
  if (Math.abs(r - 9 / 16) < 0.06) return '9:16';
  if (Math.abs(r - 1) < 0.06) return '1:1';
  if (Math.abs(r - 16 / 9) < 0.1) return '16:9';
  return 'other';
}

/** A model's time snapped to the nearest real cut within 0.5 s, kept inside the video. */
export function snapToCuts(sec: number, cutsMs: number[], durationMs: number): number {
  const ms = Math.min(durationMs, Math.max(0, Math.round(sec * 1000)));
  let best = ms;
  let gap = 501;
  for (const c of [0, ...cutsMs, durationMs]) {
    const d = Math.abs(c - ms);
    if (d < gap) {
      gap = d;
      best = c;
    }
  }
  return round1(best / 1000);
}

function beatsOf(
  raw: GeminiWatchNotes['beats'],
  stats: ReferenceStats,
): { beats: StyleBeat[]; dropped: number } {
  let dropped = 0;
  const beats: StyleBeat[] = [];
  const dur = stats.durationMs / 1000;
  for (const b of Array.isArray(raw) ? raw.slice(0, 20) : []) {
    const s = Number(b?.startSec);
    const e = Number(b?.endSec);
    // A time outside the video (or backwards) means the model guessed: dropped.
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= s || s > dur + 0.5) {
      dropped++;
      continue;
    }
    const startSec = snapToCuts(s, stats.cutsMs, stats.durationMs);
    const endSec = snapToCuts(Math.min(e, dur), stats.cutsMs, stats.durationMs);
    if (endSec <= startSec) {
      dropped++;
      continue;
    }
    beats.push({
      label: clean(b?.label, 30).toLowerCase() || 'other',
      startSec,
      endSec,
      description: clean(b?.description, 240),
    });
  }
  beats.sort((a, b) => a.startSec - b.startSec);
  return { beats, dropped };
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => {
  const s = clean(v, 20).toLowerCase() as T;
  return allowed.includes(s) ? s : fallback;
};

/** Rules the planner gets (also shown on the card). */
export function profileRules(p: Omit<StyleProfile, 'rules'>, extra: string[] = []): string[] {
  const r: string[] = [];
  // A photo reference has no pacing to follow.
  if (p.durationSec > 0)
    r.push(
      `Pacing: ${p.pacing.label}; about ${p.pacing.avgShotSec}s per shot (${p.pacing.cutsPer10s} cuts every 10 s).`,
    );
  if (p.pacing.hookCutsIn3s >= 2) r.push('The first 3 seconds move fast: at least two cuts in the hook.');
  if (p.hook.type) r.push(`Open with a ${p.hook.type} hook.`);
  if (p.structure.length)
    r.push(`Structure: ${p.structure.map((b) => `${b.label} (${b.startSec}-${b.endSec}s)`).join(' → ')}.`);
  if (p.captions.position !== 'none')
    r.push(
      `Captions ${p.captions.position}${p.captions.wordsPerLine ? `, about ${p.captions.wordsPerLine} words per line` : ''}${p.captions.animation ? `, ${p.captions.animation}` : ''}${p.captions.casing === 'upper' ? ', upper case' : ''}.`,
    );
  if (p.transitions.length) r.push(`Transitions: ${p.transitions.join(', ')}.`);
  if (p.brollShare !== null) r.push(`About ${Math.round(p.brollShare * 100)}% of the time shows scenes instead of the speaker.`);
  if (p.textCards.used) r.push(`Use text cards: ${p.textCards.style}.`);
  if (p.music.energy) r.push(`Music energy ${p.music.energy}${p.music.bpm ? ` (around ${Math.round(p.music.bpm)} BPM; cut on the beat)` : ''}.`);
  if (p.cameraMoves.length) r.push(`Camera moves: ${p.cameraMoves.join(', ')}.`);
  if (p.look.grade) r.push(`Look: ${p.look.grade}.`);
  if (p.cta.type) r.push(`End with a ${p.cta.type} call to action.`);
  for (const x of extra.map((e) => clean(e, 240)).filter(Boolean).slice(0, 8)) if (!r.includes(x)) r.push(x);
  r.push(NEVER_COPY_RULE);
  return r;
}

/**
 * Merges the numbers, Gemini's notes and Claude's decision into one profile. Claude's values win
 * over Gemini's; numbers from ffmpeg always win over both. Missing parts stay empty, never guessed.
 */
export function buildStyleProfile(
  stats: ReferenceStats,
  gemini?: GeminiWatchNotes | null,
  claude?: ClaudeProfileDecision | null,
): StyleProfile {
  const g = gemini ?? {};
  const c = claude ?? {};
  const pick = <K extends keyof GeminiWatchNotes>(k: K) =>
    (c as GeminiWatchNotes)[k] ?? g[k];
  const source: StyleProfile['source'] =
    gemini && claude ? 'gemini_claude' : gemini ? 'gemini' : claude ? 'claude_frames' : 'stats';
  const warnings = [...stats.warnings];
  const { beats, dropped } = beatsOf(c.structure?.length ? c.structure : g.beats, stats);
  if (dropped) warnings.push(`${dropped} structure beat(s) had times outside the video and were left out.`);
  if (source === 'stats') warnings.push('Only the measured numbers are in this profile (no AI looked at the video).');
  const energyRaw = clean(pick('musicEnergy'), 10).toLowerCase();
  const brollShare = num(pick('brollShare'), 0, 1);
  const textCards = clean(pick('textCards'), 120);
  const bpm = stats.beats.bpm && (stats.beats.confidence ?? 0) >= 0.3 ? stats.beats.bpm : null;
  const base: Omit<StyleProfile, 'rules'> = {
    version: 1,
    source,
    durationSec: round1(stats.durationMs / 1000),
    aspect: aspectOf(stats.width, stats.height),
    pacing: {
      label: pacingLabel(stats.shot.medianMs, stats.shot.cutsPer10s),
      avgShotSec: round1(stats.shot.meanMs / 1000),
      medianShotSec: round1(stats.shot.medianMs / 1000),
      cutsPer10s: stats.shot.cutsPer10s,
      hookCutsIn3s: stats.shot.cutsInFirst3s,
      beatSynced: !!bpm && cutsOnBeat(stats) >= 0.5,
    },
    hook: { type: clean(pick('hookType'), 40).toLowerCase(), description: clean(pick('hookDescription'), 240) },
    structure: beats,
    captions: {
      position: oneOf(pick('captionPosition'), ['top', 'middle', 'bottom', 'none'] as const, source === 'stats' ? 'none' : 'bottom'),
      wordsPerLine: num(pick('captionWordsPerLine'), 1, 12),
      colours: list(pick('captionColours'), 4),
      animation: clean(pick('captionAnimation'), 80),
      casing: oneOf(pick('captionCasing'), ['upper', 'normal', 'mixed'] as const, 'normal'),
    },
    transitions: list(pick('transitions'), 6),
    brollShare,
    textCards: { used: !!textCards && !/^none\b/i.test(textCards), style: /^none\b/i.test(textCards) ? '' : textCards },
    music: {
      energy: (['low', 'medium', 'high'] as const).includes(energyRaw as Energy) ? (energyRaw as Energy) : null,
      bpm: bpm ? Math.round(bpm) : null,
      mood: clean(pick('musicMood'), 60),
    },
    sound: { loudnessLufs: stats.loudness.integratedLufs, silenceShare: stats.silence.share },
    cta: {
      type: clean(pick('ctaType'), 60),
      atSec: (() => {
        const at = num(pick('ctaAtSec'), 0, stats.durationMs / 1000);
        return at === null ? null : snapToCuts(at, stats.cutsMs, stats.durationMs);
      })(),
    },
    cameraMoves: list(pick('cameraMoves'), 6),
    look: { grade: clean(pick('grade'), 80), palette: list(pick('palette'), 5) },
    warnings,
    neverCopy: NEVER_COPY_RULE,
  };
  return { ...base, rules: profileRules(base, c.rules ?? []) };
}

/** Share of cuts within 120 ms of a music beat. */
export function cutsOnBeat(stats: Pick<ReferenceStats, 'cutsMs' | 'beats'>): number {
  if (!stats.cutsMs.length || !stats.beats.beatsMs.length) return 0;
  const near = stats.cutsMs.filter((c) => stats.beats.beatsMs.some((b) => Math.abs(b - c) <= 120)).length;
  return Math.round((near / stats.cutsMs.length) * 100) / 100;
}

/** The prompt Claude gets with Gemini's notes, the numbers and the key frames. */
export function claudeProfilePrompt(
  stats: ReferenceStats,
  notes: GeminiWatchNotes | null,
  frameTimesSec: number[],
): string {
  return [
    'You write the style profile of a reference social video. A business will make its OWN video "in this style".',
    NEVER_COPY_RULE,
    `Measured by ffmpeg (exact, trust these over any notes): length ${round1(stats.durationMs / 1000)}s, ${stats.shot.count} shots, median shot ${round1(stats.shot.medianMs / 1000)}s, ${stats.shot.cutsPer10s} cuts per 10 s, cuts at ${stats.cutsMs.slice(0, 60).map((m) => round1(m / 1000)).join(', ') || 'none'} s, silence ${Math.round(stats.silence.share * 100)}%, loudness ${stats.loudness.integratedLufs ?? 'n/a'} LUFS${stats.beats.bpm ? `, music about ${Math.round(stats.beats.bpm)} BPM` : ''}.`,
    notes
      ? `Notes from a model that watched the video with sound (may have small time errors): ${JSON.stringify(notes).slice(0, 6000)}`
      : 'No one watched the video with sound; judge from the key frames only and leave sound fields empty.',
    frameTimesSec.length ? `The attached pictures are key frames at ${frameTimesSec.map((t) => `${t}s`).join(', ')}, in that order.` : '',
    'Describe the style in general words (no brand names, no quotes of the words said or shown). Every time you give must fall inside the video and should sit on a measured cut. Add 2-6 short, concrete rules a planner can follow (pacing, framing, captions, cards, sound).',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The prompt Claude gets with a reference photo (look, layout, text cards, caption style). */
export function photoProfilePrompt(): string {
  return [
    'You write the style profile of a reference PHOTO (a post, a thumbnail or a frame). A business will make its OWN video in this look.',
    NEVER_COPY_RULE,
    'Describe the look: colour grade, palette (colour names), composition and framing, how text sits on it (position, casing, card style), the mood, and camera feel. Leave pacing, structure, music and CTA times empty. Add 2-6 short rules a video planner can follow.',
  ].join('\n\n');
}
