/**
 * Speech for Avatar mode: the `getSpeech(text, voiceId)` contract, a free mock (timings guessed from
 * the text plus a hummed WAV), and the converter from ElevenLabs character timestamps to word timings.
 * Pure functions, no I/O.
 */

export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
}

export const VISEMES = [
  'sil',
  'PP',
  'FF',
  'TH',
  'DD',
  'kk',
  'CH',
  'SS',
  'nn',
  'RR',
  'aa',
  'E',
  'I',
  'O',
  'U',
] as const;
export type Viseme = (typeof VISEMES)[number];

export interface VisemeKey {
  viseme: Viseme;
  startMs: number;
  endMs: number;
}

export interface AvatarSpeech {
  provider: string;
  audio: Buffer | null;
  mimeType: string | null;
  durationMs: number;
  words: WordTiming[];
  /** Optional visemes straight from the TTS (Azure-style). */
  visemes?: VisemeKey[];
}

/**
 * Bound in avatar.module.ts to StudioTtsAvatarSpeechProvider (tts/avatar-speech.adapter.ts):
 * ElevenLabs when the org saved a key, this file's mock otherwise and in a dry run.
 */
export interface AvatarSpeechProvider {
  readonly id: string;
  /** `orgId` picks the org's key and voice settings; without it the free mock speaks. */
  getSpeech(
    text: string,
    voiceId: string,
    orgId?: string | null,
    /** A paid voice needs the caller's confirmed cost (at least the estimate). */
    opts?: { confirmCostUsd?: number },
  ): Promise<AvatarSpeech>;
  /** The provider this org's voices come from ('mock' when there is no key). */
  providerFor?(orgId?: string | null): Promise<string>;
  /** Voices this org can pick. */
  voices?(orgId?: string | null): Promise<Array<{ id: string; label: string }>>;
}

export const AVATAR_SPEECH_PROVIDER = Symbol('AVATAR_SPEECH_PROVIDER');

export const MAX_SCRIPT_CHARS = 3000;

export function countSyllables(word: string): number {
  if (/[ऀ-ॿ]/.test(word)) {
    const signs = (word.match(/[ािीुूृेैोौॉंँ]|[अआइईउऊएऐओऔ]/g) ?? []).length;
    const consonants = (word.match(/[क-ह]/g) ?? []).length;
    return Math.max(1, Math.round(Math.max(signs, consonants * 0.7)));
  }
  const w = word.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^\d+$/.test(w)) return Math.max(1, w.length * 1.5);
  const groups = w.replace(/e$/, '').match(/[aeiouy]+/g);
  const le = /[^aeiouy]le$/.test(w) ? 1 : 0;
  return Math.max(1, (groups?.length ?? 1) + le);
}

/** Word timings for a script read at `wpm` words per minute, with pauses after punctuation. */
export function estimateWordTimings(
  text: string,
  opts: { wpm?: number; startMs?: number } = {},
): WordTiming[] {
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (!words.length) return [];
  const syl = words.map(countSyllables);
  const avg = syl.reduce((a, b) => a + b, 0) / words.length;
  const msPerSyl = 60000 / (opts.wpm ?? 150) / avg;
  const out: WordTiming[] = [];
  let t = opts.startMs ?? 150;
  words.forEach((w, i) => {
    const dur = Math.max(140, syl[i] * msPerSyl * 0.92);
    out.push({ text: w, startMs: Math.round(t), endMs: Math.round(t + dur) });
    t += dur + msPerSyl * 0.08;
    if (/[.!?।]$/.test(w)) t += 380;
    else if (/[,;:]$/.test(w)) t += 180;
  });
  return out;
}

/** ElevenLabs `/v1/text-to-speech/{voice}/with-timestamps` alignment block. */
export interface CharacterAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

/** Groups character timestamps into words (whitespace splits words; punctuation stays on the word). */
export function alignmentToWords(a: CharacterAlignment): WordTiming[] {
  const out: WordTiming[] = [];
  let cur: WordTiming | null = null;
  const n = Math.min(
    a.characters.length,
    a.character_start_times_seconds.length,
    a.character_end_times_seconds.length,
  );
  for (let i = 0; i < n; i += 1) {
    const ch = a.characters[i];
    const s = Math.round(a.character_start_times_seconds[i] * 1000);
    const e = Math.round(a.character_end_times_seconds[i] * 1000);
    if (/\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = null;
      continue;
    }
    if (!cur) cur = { text: ch, startMs: s, endMs: e };
    else {
      cur.text += ch;
      cur.endMs = Math.max(cur.endMs, e);
    }
  }
  if (cur) out.push(cur);
  return out.filter((w) => /[\p{L}\p{N}]/u.test(w.text) && w.endMs > w.startMs);
}

/** Drops bad entries, sorts and removes overlaps, so a provider's timings are safe to animate. */
export function cleanWordTimings(words: WordTiming[]): WordTiming[] {
  const ok = words
    .filter(
      (w) =>
        w &&
        typeof w.text === 'string' &&
        Number.isFinite(w.startMs) &&
        Number.isFinite(w.endMs) &&
        w.endMs > w.startMs &&
        w.startMs >= 0,
    )
    .map((w) => ({
      text: w.text.trim(),
      startMs: Math.round(w.startMs),
      endMs: Math.round(w.endMs),
    }))
    .filter((w) => w.text)
    .sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < ok.length; i += 1) {
    if (ok[i].startMs < ok[i - 1].endMs)
      ok[i - 1].endMs = Math.max(ok[i - 1].startMs + 1, ok[i].startMs);
  }
  return ok;
}

/** 16-bit mono PCM WAV of a hummed voice that follows the timings (mock audio, no words). */
export function synthBabbleWav(
  words: WordTiming[],
  durationMs: number,
  sampleRate = 22050,
): Buffer {
  const n = Math.ceil((durationMs / 1000) * sampleRate);
  const pcm = new Float32Array(n);
  for (const w of words) {
    const syl = countSyllables(w.text);
    const s0 = Math.floor((w.startMs / 1000) * sampleRate);
    const s1 = Math.min(n, Math.floor((w.endMs / 1000) * sampleRate));
    const len = s1 - s0;
    const f0 = 125 + (w.text.length % 5) * 6;
    for (let i = 0; i < len; i += 1) {
      const p = i / len;
      const pulse = Math.sin(Math.PI * ((p * syl) % 1)) ** 2;
      const edge = Math.min(1, p * 12, (1 - p) * 12);
      const tt = (s0 + i) / sampleRate;
      let v = 0;
      for (let h = 1; h <= 6; h += 1)
        v += Math.sin(2 * Math.PI * f0 * h * tt) / (h * h);
      pcm[s0 + i] += 0.28 * v * pulse * edge;
    }
  }
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    buf.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), 44 + i * 2);
  }
  return buf;
}

/** Free provider: no network, no cost. */
export class MockAvatarSpeechProvider implements AvatarSpeechProvider {
  readonly id = 'mock';
  getSpeech(text: string, voiceId: string): Promise<AvatarSpeech> {
    const wpm = 150 + ((voiceId.length * 7) % 21) - 10;
    const words = estimateWordTimings(text, { wpm });
    const durationMs = (words[words.length - 1]?.endMs ?? 0) + 400;
    return Promise.resolve({
      provider: this.id,
      audio: synthBabbleWav(words, durationMs),
      mimeType: 'audio/wav',
      durationMs,
      words,
    });
  }
}

export const MOCK_VOICES = [
  { id: 'mock-a', label: 'Sample voice A (free, no words)' },
  { id: 'mock-b-slower', label: 'Sample voice B (free, no words)' },
];
