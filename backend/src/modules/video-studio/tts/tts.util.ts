/**
 * Pure helpers for the faceless narration: the text read out, word timings in the units the
 * pipeline uses, the take plan of a synthetic take, the voice choice of a project, and the
 * fingerprint that lets a re-run skip TTS. No network, no DB, no clock.
 */

import { createHash } from 'node:crypto';
import type {
  StudioProjectVoice,
  StudioScript,
  StudioTakePlan,
  StudioTtsProviderId,
  StudioWord,
} from '../studio.types.js';
import type { StudioTtsWord } from './tts-provider.interface.js';

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Speech markup pasted into a script (SSML / ElevenLabs style `<break time="0.7s"/>`, `<speak>`,
 * `<emphasis>`…) is not a spoken word: it is dropped. Cleaning used to strip only its quotes, so
 * `<break time=0.7s/>` reached the voice (HeyGen refuses it: "break tags must be <break
 * time="Xs"/>") and showed up in captions.
 */
export function stripSpeechTags(text: string): string {
  return String(text ?? '')
    .replace(/<\s*\/?\s*(?:break|speak|emphasis|prosody|say-as|phoneme|sub|voice|lang|audio|p|s|w|mark|pause)\b[^<>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** What the narration says: the script lines in order, one space apart. */
export function narrationText(
  script: Pick<StudioScript, 'lines'> | null | undefined,
): string {
  return (script?.lines ?? [])
    .map((l) => stripSpeechTags(String(l?.text ?? '')))
    .filter(Boolean)
    .join(' ');
}

/** The spoken words of a text, split the way alignmentToWords splits TTS output. */
export function spokenTokens(text: string): string[] {
  return String(text ?? '')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
}

/** TTS word timings (ms) -> transcript words (seconds), sorted, empty ones dropped. */
export function ttsWordsToStudioWords(words: StudioTtsWord[]): StudioWord[] {
  return (words ?? [])
    .filter(
      (w) =>
        w &&
        String(w.text ?? '').trim() &&
        Number.isFinite(w.startMs) &&
        Number.isFinite(w.endMs) &&
        w.endMs > w.startMs,
    )
    .map((w) => ({
      w: String(w.text).trim(),
      start: round3(Math.max(0, w.startMs) / 1000),
      end: round3(w.endMs / 1000),
    }))
    .sort((a, b) => a.start - b.start);
}

/** Transcript words (seconds) -> caption words (ms). */
export function studioWordsToMs(words: StudioWord[]): StudioTtsWord[] {
  return (words ?? [])
    .filter((w) => w && Number.isFinite(w.start) && Number.isFinite(w.end))
    .map((w) => ({
      text: w.w,
      startMs: Math.round(w.start * 1000),
      endMs: Math.round(w.end * 1000),
    }))
    .filter((w) => w.endMs > w.startMs && w.text);
}

/**
 * Which part of a synthetic take (narration or avatar clip) each script line is. The words are
 * handed to the lines in order by their word count; when the counts do not match (the speech
 * engine read a number differently) they are shared out in proportion. Lines touch each other
 * (a line ends where the next starts, the first starts at 0 and the last ends at the end), so
 * the whole recording is used and nothing is cut.
 */
export function syntheticTakePlan(
  script: Pick<StudioScript, 'lines'>,
  words: StudioWord[],
  takeId: string,
  durationSec: number,
): StudioTakePlan {
  const lines = (script?.lines ?? []).filter((l) =>
    String(l?.text ?? '').trim(),
  );
  const total = Math.max(
    0,
    Number.isFinite(durationSec) ? durationSec : 0,
    words.length ? words[words.length - 1].end : 0,
  );
  if (!lines.length || !(total > 0)) {
    return { bestTakeId: takeId, lines: [], reason: 'No speech' };
  }
  const counts = lines.map((l) => Math.max(1, spokenTokens(l.text).length));
  const sum = counts.reduce((a, b) => a + b, 0);
  // Index of the first word of each line.
  const firstWord: number[] = [];
  let acc = 0;
  for (const c of counts) {
    firstWord.push(
      words.length === sum ? acc : Math.round((acc / sum) * words.length),
    );
    acc += c;
  }
  const startOf = (i: number): number => {
    if (i === 0) return 0;
    const w = words[firstWord[i]];
    const prev = words[firstWord[i] - 1];
    if (!w) return round3((total * firstWord[i]) / Math.max(1, words.length));
    return round3(prev ? (prev.end + w.start) / 2 : w.start);
  };
  const out: StudioTakePlan['lines'] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const start = startOf(i);
    const end = i === lines.length - 1 ? round3(total) : startOf(i + 1);
    if (end > start) {
      out.push({ lineId: lines[i].id, takeId, start, end, confidence: 1 });
    }
  }
  return {
    bestTakeId: takeId,
    lines: out,
    reason: 'Synthetic take: every line used as made',
  };
}

/** Fingerprint of what a narration was made from: text, voice and voice settings. */
export function narrationHash(
  text: string,
  voice: Pick<
    StudioProjectVoice,
    'provider' | 'model' | 'voiceId' | 'stability' | 'similarity' | 'speed'
  >,
  aspect: string,
): string {
  return createHash('sha1')
    .update(
      JSON.stringify([
        text,
        voice.provider,
        voice.model,
        voice.voiceId,
        voice.stability ?? null,
        voice.similarity ?? null,
        voice.speed ?? null,
        aspect,
      ]),
    )
    .digest('hex')
    .slice(0, 20);
}

export interface ProjectVoiceInput {
  voiceId?: unknown;
  provider?: unknown;
  model?: unknown;
  studioVoiceId?: unknown;
  stability?: unknown;
  similarity?: unknown;
  speed?: unknown;
}

export interface ProjectVoiceContext {
  /** Providers that may be chosen, with their model ids. */
  providers: Array<{ id: StudioTtsProviderId; models: Array<{ id: string }> }>;
  defaultProvider: StudioTtsProviderId;
  defaultModel: string;
  /** The ready clone the studioVoiceId names (looked up by the caller), or null. */
  clone?: {
    id: string;
    provider: StudioTtsProviderId;
    providerVoiceId: string;
  } | null;
}

const VOICE_ID = /^[A-Za-z0-9._:-]{1,120}$/;

function rangeOf(
  value: unknown,
  label: string,
  min: number,
  max: number,
  errors: string[],
): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`${label} must be a number from ${min} to ${max}.`);
    return undefined;
  }
  if (value < min || value > max) {
    errors.push(`${label} must be from ${min} to ${max}.`);
    return undefined;
  }
  return Math.round(value * 100) / 100;
}

/**
 * The voice a project uses, checked: a known provider and model, a voice id (a member's clone
 * gives its own provider and voice id), and the three sliders in range. Narration fields are
 * not set here.
 */
export function normalizeProjectVoice(
  input: ProjectVoiceInput | null | undefined,
  ctx: ProjectVoiceContext,
): { voice: StudioProjectVoice | null; errors: string[] } {
  const errors: string[] = [];
  const src: ProjectVoiceInput = input ?? {};
  const ids = ctx.providers.map((p) => p.id);
  let provider: StudioTtsProviderId = ctx.defaultProvider;
  if (src.provider !== undefined && src.provider !== null) {
    if (!ids.includes(src.provider as StudioTtsProviderId)) {
      errors.push(`provider must be one of: ${ids.join(', ')}.`);
    } else {
      provider = src.provider as StudioTtsProviderId;
    }
  }
  let voiceId =
    typeof src.voiceId === 'string' ? src.voiceId.trim() : String('');
  let studioVoiceId: string | null = null;
  if (src.studioVoiceId !== undefined && src.studioVoiceId !== null) {
    if (!ctx.clone) {
      errors.push('studioVoiceId is not a ready voice of this organization.');
    } else {
      studioVoiceId = ctx.clone.id;
      provider = ctx.clone.provider;
      voiceId = ctx.clone.providerVoiceId;
    }
  }
  if (!voiceId) errors.push('voiceId is required.');
  else if (!VOICE_ID.test(voiceId)) errors.push('voiceId is not valid.');

  const models = ctx.providers.find((p) => p.id === provider)?.models ?? [];
  let model = '';
  if (typeof src.model === 'string' && src.model.trim()) {
    model = src.model.trim();
    if (!models.some((m) => m.id === model)) {
      errors.push(
        `model must be one of: ${models.map((m) => m.id).join(', ') || 'none'}.`,
      );
    }
  } else {
    model = models.some((m) => m.id === ctx.defaultModel)
      ? ctx.defaultModel
      : (models[0]?.id ?? '');
  }
  const stability = rangeOf(src.stability, 'stability', 0, 1, errors);
  const similarity = rangeOf(src.similarity, 'similarity', 0, 1, errors);
  const speed = rangeOf(src.speed, 'speed', 0.7, 1.2, errors);
  if (errors.length) return { voice: null, errors };
  return {
    voice: {
      provider,
      model,
      voiceId,
      studioVoiceId,
      ...(stability !== undefined ? { stability } : {}),
      ...(similarity !== undefined ? { similarity } : {}),
      ...(speed !== undefined ? { speed } : {}),
    },
    errors,
  };
}
