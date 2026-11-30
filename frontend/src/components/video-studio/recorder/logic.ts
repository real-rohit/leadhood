/**
 * Pure helpers for the recorder: no React, no browser globals, so they run in unit tests
 * (`npx playwright test tests/video-recorder.unit.spec.ts`).
 */
import type {
  FaceBox,
  FramingHintKey,
  LineMark,
  LineMarkSource,
  PrompterSettings,
  RecordedTake,
  ScriptInput,
  ScriptLine,
  UploadChunkMeta,
  UploadChunkResult,
  UploadTake,
} from './types';

// ─── Script ──────────────────────────────────────────────────────────────────────────────

export interface NormalizedLine extends Required<Pick<ScriptLine, 'id' | 'text'>> {
  cue?: string;
  /** Index of this line's first word in the flat word list. */
  firstWord: number;
  wordCount: number;
}

export interface PreparedScript {
  lines: NormalizedLine[];
  /** Every word of the script, normalised for matching. */
  words: string[];
  /** Line index of each word in `words`. */
  wordLine: number[];
}

/** Lower case, letters / digits only (Latin and Devanagari kept), for matching speech to the script. */
export function normalizeWord(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
}

export function splitSpoken(text: string): string[] {
  return text
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);
}

export function prepareScript(script: ScriptInput): PreparedScript {
  const lines: NormalizedLine[] = [];
  const words: string[] = [];
  const wordLine: number[] = [];
  script.forEach((raw, i) => {
    const line = typeof raw === 'string' ? { text: raw } : raw;
    const text = (line.text ?? '').trim();
    if (!text) return;
    const lineWords = splitSpoken(text);
    const index = lines.length;
    lines.push({
      id: line.id ?? `line-${i + 1}`,
      text,
      cue: line.cue,
      firstWord: words.length,
      wordCount: Math.max(1, lineWords.length),
    });
    if (lineWords.length === 0) {
      // A line of only symbols still takes one "word" of time.
      words.push('');
      wordLine.push(index);
    }
    for (const w of lineWords) {
      words.push(w);
      wordLine.push(index);
    }
  });
  return { lines, words, wordLine };
}

/** Line index and progress (0..1) inside it for a word position. */
export function lineAt(script: PreparedScript, wordPos: number): { line: number; frac: number } {
  const { lines } = script;
  if (!lines.length) return { line: 0, frac: 0 };
  const pos = Math.max(0, wordPos);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (pos >= lines[i].firstWord) {
      return { line: i, frac: Math.min(1, (pos - lines[i].firstWord) / lines[i].wordCount) };
    }
  }
  return { line: 0, frac: 0 };
}

export function totalWords(script: PreparedScript): number {
  return script.words.length;
}

// ─── Teleprompter scrolling ──────────────────────────────────────────────────────────────

/** Narrower than this (a phone in portrait) the teleprompter text is kept small. */
export const PHONE_WIDTH_PX = 600;
/** Largest teleprompter text on a phone: bigger leaves one or two words per line. */
export const PHONE_MAX_FONT_PX = 26;

/**
 * The recorder's starting settings: the defaults, then the saved (org / project) settings. On a
 * phone the saved size is capped (the org default 36 px is made for a laptop screen); the slider
 * can still make it bigger.
 */
export function initialPrompterSettings(
  defaults: PrompterSettings,
  saved: Partial<PrompterSettings> | undefined,
  viewportWidth: number,
): PrompterSettings {
  const merged: PrompterSettings = { ...defaults };
  for (const [key, value] of Object.entries(saved ?? {})) {
    // An unset saved value keeps the default.
    if (value !== undefined && value !== null) (merged as unknown as Record<string, unknown>)[key] = value;
  }
  const font = Number(merged.fontSize);
  merged.fontSize = Number.isFinite(font) && font > 0 ? font : defaults.fontSize;
  const wpm = Number(merged.wpm);
  merged.wpm = Number.isFinite(wpm) && wpm > 0 ? wpm : defaults.wpm;
  if (viewportWidth > 0 && viewportWidth < PHONE_WIDTH_PX) {
    merged.fontSize = Math.min(merged.fontSize, PHONE_MAX_FONT_PX);
  }
  return merged;
}

/** Fixed-speed step: words per minute → new word position after `dtMs`. */
export function scrollStep(wordPos: number, wpm: number, dtMs: number, total: number): number {
  if (dtMs <= 0 || wpm <= 0) return wordPos;
  return Math.min(total, wordPos + (wpm / 60_000) * dtMs);
}

/** Eases the shown position toward the target (voice-follow jumps look smooth). */
export function easeToward(current: number, target: number, dtMs: number, halfLifeMs = 180): number {
  if (dtMs <= 0) return current;
  const k = 1 - Math.pow(0.5, dtMs / halfLifeMs);
  const next = current + (target - current) * k;
  return Math.abs(target - next) < 0.01 ? target : next;
}

// ─── Voice follow ────────────────────────────────────────────────────────────────────────

/**
 * Voice-follow waits this long for the speaker's words (from the start of a take, a resume, or
 * the last word it matched) before the text scrolls at the set speed. Some browsers (iPhone
 * Safari, Android Chrome while the camera records) say they are listening but never hear a word;
 * without this the teleprompter stood still for the whole take.
 */
export const VOICE_QUIET_MS = 4000;

/** True when the teleprompter should move at the set speed this frame. */
export function prompterAutoScrolls(input: {
  /** A take is recording and the text is not paused. */
  running: boolean;
  /** Voice-follow is on and the recognizer says it is listening. */
  voiceListening: boolean;
  /** ms since voice-follow last moved the text (or since the take started / resumed). */
  msSinceVoice: number;
  quietMs?: number;
}): boolean {
  if (!input.running) return false;
  if (!input.voiceListening) return true;
  return input.msSinceVoice >= (input.quietMs ?? VOICE_QUIET_MS);
}

/**
 * The word position voice-follow searches forward from. While voice drives the text it is the
 * text position. While the text scrolls at the set speed (no voice heard for a while) it may be
 * ahead of the speaker, so the search starts up to `back` words behind it (never before the last
 * place the voice was matched): the speaker's words can pull the text back to them.
 */
export function voiceSearchFrom(anchor: number, target: number, autoScrolling: boolean, back = 20): number {
  if (!autoScrolling) return Math.max(0, target);
  return Math.max(0, Math.min(target, Math.max(anchor, target - back)));
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Speech engines drop endings and mishear short words: equal, shared 4-letter prefix, or one edit on long words. */
export function wordsMatch(spoken: string, script: string): boolean {
  if (!spoken || !script) return false;
  if (spoken === script) return true;
  if (spoken.length >= 4 && script.length >= 4 && spoken.slice(0, 4) === script.slice(0, 4)) return true;
  if (spoken.length >= 5 && script.length >= 5) return editDistance(spoken, script, 1) <= 1;
  return false;
}

/**
 * Where the speaker is in the script, from the last few words they said.
 * Looks from a little behind `wordPos` to `lookAhead` words ahead, scores each possible end
 * position by how many of the spoken tail words line up (in order), and returns the word
 * after the best match. Never goes backward; returns `wordPos` when nothing matches well.
 */
export function followVoice(words: string[], wordPos: number, spokenTail: string[], lookAhead = 30): number {
  const tail = spokenTail.filter(Boolean).slice(-6);
  if (!tail.length || !words.length) return wordPos;
  const from = Math.max(0, Math.floor(wordPos) - 3);
  const to = Math.min(words.length - 1, Math.floor(wordPos) + lookAhead);
  let best = -1;
  let bestScore = 0;
  for (let end = from; end <= to; end++) {
    // Align tail backward from `end`, allowing one skipped script word per step.
    let score = 0;
    let s = end;
    for (let t = tail.length - 1; t >= 0 && s >= 0; t--) {
      if (wordsMatch(tail[t], words[s])) {
        score += t === tail.length - 1 ? 1.5 : 1;
        s--;
      } else if (s >= 1 && wordsMatch(tail[t], words[s - 1])) {
        score += 0.75;
        s -= 2;
      } else if (t !== tail.length - 1) {
        break;
      } else {
        score = 0;
        break;
      }
    }
    // One matching word only counts close by (a lone "the" must not jump a paragraph).
    if (score < 2 && end - wordPos > 3) score = 0;
    // Strictly greater: of equal matches the nearest wins (repeated phrases).
    if (score > bestScore) {
      bestScore = score;
      best = end;
    }
  }
  if (best < 0 || bestScore < 1.5) return wordPos;
  return Math.max(wordPos, best + 1);
}

// ─── Line marks ──────────────────────────────────────────────────────────────────────────

/** Adds a mark when the current line changed; keeps marks in time order, one per change. */
export function addLineMark(
  marks: LineMark[],
  lineIndex: number,
  lineId: string,
  atMs: number,
  source: LineMarkSource,
): LineMark[] {
  const last = marks[marks.length - 1];
  if (last && last.lineIndex === lineIndex && source !== 'manual') return marks;
  return [...marks, { lineIndex, lineId, atMs: Math.max(0, Math.round(atMs)), source }];
}

// ─── MediaRecorder format ────────────────────────────────────────────────────────────────

export const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4;codecs=h264,aac',
  'video/mp4',
  'video/webm;codecs=h264,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

/** First supported type: mp4/h264 where the browser can, else webm. '' lets the browser choose. */
export function pickMimeType(isTypeSupported: ((type: string) => boolean) | undefined): string {
  if (!isTypeSupported) return '';
  for (const type of MIME_CANDIDATES) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // Some browsers throw on unknown codec strings.
    }
  }
  return '';
}

export function extensionFor(mimeType: string): 'mp4' | 'webm' {
  return mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
}

// ─── Framing, light and sound hints ──────────────────────────────────────────────────────

/** Mean luma (0..1) of RGBA pixels, sampling every `step`-th pixel. */
export function meanLuma(data: ArrayLike<number>, step = 1): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 2 < data.length; i += 4 * step) {
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    n++;
  }
  return n ? sum / n / 255 : 0;
}

/** RMS of time-domain samples (-1..1) in dBFS (−100 for silence). */
export function rmsDb(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  return rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
}

/** Background noise level: a low percentile of recent levels (the quiet moments between words). */
export function noiseFloorDb(levels: number[], percentile = 0.15): number {
  if (!levels.length) return -100;
  const sorted = [...levels].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * percentile))];
}

export interface HintInput {
  /** null = no face found; undefined = face detection not running. */
  face: FaceBox | null | undefined;
  /** Mean frame brightness 0..1 (undefined = not measured yet). */
  brightness?: number;
  /** Background noise in dBFS. */
  noiseFloorDb?: number;
  /** Loudest recent level in dBFS. */
  peakDb?: number;
}

export const HINT_LIMITS = {
  centerTolerance: 0.1,
  minFaceHeight: 0.18,
  maxFaceHeight: 0.5,
  eyeLine: 1 / 3,
  eyeTolerance: 0.12,
  dark: 0.22,
  bright: 0.88,
  noisyDb: -42,
  silentDb: -65,
} as const;

/**
 * Live hints, most important first. Directions are the speaker's own (the preview is mirrored):
 * a face on the left of the raw camera frame is on the speaker's right, so "move left".
 */
export function framingHints(input: HintInput): FramingHintKey[] {
  const L = HINT_LIMITS;
  const out: FramingHintKey[] = [];
  const { face } = input;
  if (face === null) out.push('noFace');
  if (face) {
    const cx = face.x + face.w / 2;
    if (cx < 0.5 - L.centerTolerance) out.push('moveLeft');
    else if (cx > 0.5 + L.centerTolerance) out.push('moveRight');
    if (face.h < L.minFaceHeight) out.push('comeCloser');
    else if (face.h > L.maxFaceHeight) out.push('moveBack');
    const eyeY = face.eyeY ?? face.y + face.h * 0.4;
    if (eyeY > L.eyeLine + L.eyeTolerance) out.push('eyesLow');
    else if (eyeY < L.eyeLine - L.eyeTolerance) out.push('eyesHigh');
  }
  if (input.brightness !== undefined) {
    if (input.brightness < L.dark) out.push('tooDark');
    else if (input.brightness > L.bright) out.push('tooBright');
  }
  if (input.peakDb !== undefined && input.peakDb < L.silentDb) out.push('micSilent');
  else if (input.noiseFloorDb !== undefined && input.noiseFloorDb > L.noisyDb) out.push('tooNoisy');
  if (!out.length) out.push('good');
  return out;
}

// ─── Takes ───────────────────────────────────────────────────────────────────────────────

export type TakesAction =
  | { type: 'add'; take: RecordedTake }
  | { type: 'keep'; id: string }
  | { type: 'redo'; id: string }
  | { type: 'remove'; id: string };

export function clampMaxTakes(max: number | undefined): number {
  return Math.min(3, Math.max(1, Math.floor(max ?? 3)));
}

/** Take list: `redo` and `remove` drop the take (its number is reused by the next one). */
export function takesReducer(takes: RecordedTake[], action: TakesAction): RecordedTake[] {
  switch (action.type) {
    case 'add':
      return [...takes, action.take];
    case 'keep':
      return takes.map((t) => (t.id === action.id ? { ...t, state: 'kept' as const } : t));
    case 'redo':
    case 'remove':
      return takes.filter((t) => t.id !== action.id).map((t, i) => ({ ...t, number: i + 1 }));
  }
}

export function canRecordMore(takes: RecordedTake[], maxTakes: number): boolean {
  return takes.length < clampMaxTakes(maxTakes) && !takes.some((t) => t.state === 'review');
}

// ─── Chunked, resumable upload ───────────────────────────────────────────────────────────

export interface ChunkPlan {
  index: number;
  start: number;
  end: number;
}

export function planChunks(totalBytes: number, chunkSize: number): ChunkPlan[] {
  const size = Math.max(1, Math.floor(chunkSize));
  if (totalBytes <= 0) return [{ index: 0, start: 0, end: 0 }];
  const out: ChunkPlan[] = [];
  for (let start = 0, index = 0; start < totalBytes; start += size, index++) {
    out.push({ index, start, end: Math.min(totalBytes, start + size) });
  }
  return out;
}

export interface UploadProgress {
  doneChunks: number;
  uploadedBytes: number;
  uploadId: string | null;
  result: UploadChunkResult | null;
}

export interface UploadRunOptions {
  blob: Blob;
  chunkSize: number;
  uploadTake: UploadTake;
  meta: Omit<UploadChunkMeta, 'uploadId' | 'chunkIndex' | 'chunkCount' | 'offset' | 'totalBytes' | 'isLast' | 'signal'>;
  /** Resume point: chunks already accepted, and the upload id they got. */
  startAt?: { doneChunks: number; uploadId: string | null };
  signal: AbortSignal;
  retries?: number;
  /** Backoff before retry n (1-based). */
  backoffMs?: (attempt: number) => number;
  onProgress?: (p: UploadProgress) => void;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export class UploadAbortedError extends Error {
  constructor() {
    super('Upload stopped');
    this.name = 'UploadAbortedError';
  }
}

export class ChunkUploadError extends Error {
  constructor(
    message: string,
    readonly progress: UploadProgress,
  ) {
    super(message);
    this.name = 'ChunkUploadError';
  }
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new UploadAbortedError());
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new UploadAbortedError());
      },
      { once: true },
    );
  });

/**
 * Sends `blob` in chunks through `uploadTake`, in order, retrying a failed chunk with backoff.
 * On final failure throws `ChunkUploadError` with the progress so far; pass it back as
 * `startAt` to resume from the first chunk that was not accepted.
 */
export async function uploadInChunks(opts: UploadRunOptions): Promise<UploadProgress> {
  const { blob, uploadTake, meta, signal } = opts;
  const retries = opts.retries ?? 3;
  const backoff = opts.backoffMs ?? ((n: number) => 1000 * 2 ** (n - 1));
  const sleep = opts.sleep ?? defaultSleep;
  const chunks = planChunks(blob.size, opts.chunkSize);
  const progress: UploadProgress = {
    doneChunks: Math.min(opts.startAt?.doneChunks ?? 0, chunks.length),
    uploadedBytes: 0,
    uploadId: opts.startAt?.uploadId ?? null,
    result: null,
  };
  progress.uploadedBytes = progress.doneChunks ? chunks[progress.doneChunks - 1].end : 0;
  opts.onProgress?.({ ...progress });

  for (let i = progress.doneChunks; i < chunks.length; i++) {
    const c = chunks[i];
    const part = blob.slice(c.start, c.end, meta.mimeType);
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted) throw new UploadAbortedError();
      try {
        const res = await uploadTake(part, {
          ...meta,
          uploadId: progress.uploadId,
          chunkIndex: i,
          chunkCount: chunks.length,
          offset: c.start,
          totalBytes: blob.size,
          isLast: i === chunks.length - 1,
          signal,
        });
        if (res?.uploadId) progress.uploadId = res.uploadId;
        if (res) progress.result = { ...progress.result, ...res };
        break;
      } catch (err) {
        if (signal.aborted) throw new UploadAbortedError();
        if (attempt >= retries) {
          const message = err instanceof Error ? err.message : String(err);
          throw new ChunkUploadError(message, { ...progress });
        }
        await sleep(backoff(attempt + 1), signal);
      }
    }
    progress.doneChunks = i + 1;
    progress.uploadedBytes = c.end;
    opts.onProgress?.({ ...progress });
  }
  return progress;
}

// ─── Small formatting helpers ────────────────────────────────────────────────────────────

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
