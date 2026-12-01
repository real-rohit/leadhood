/**
 * `getSpeech(text, voiceId) → { audio, words, visemes? }` plus a mock that needs no network and no
 * paid API: it guesses word timings from the text and makes a soft "babble" voice so the lips have
 * something to follow. The real ElevenLabs provider comes from another session (backend endpoint).
 */
import type { SpeechProvider, SpeechResult, WordTiming } from './types';

/** Syllable guess: vowel groups for Latin letters, vowel signs for Devanagari. At least 1. */
export function countSyllables(word: string): number {
  if (/[ऀ-ॿ]/.test(word)) {
    const signs = (word.match(/[ािीुूृेैोौॉंँ]|[अआइईउऊएऐओऔ]/g) ?? []).length;
    const consonants = (word.match(/[क-ह]/g) ?? []).length;
    return Math.max(1, Math.round(Math.max(signs, consonants * 0.7)));
  }
  const w = word.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^\d+$/.test(w)) return Math.max(1, w.length * 1.5);
  const groups = w.replace(/e$/, '').match(/[aeiouy]+/g);
  const le = /[^aeiouy]le$/.test(w) ? 1 : 0; // marble, table
  return Math.max(1, (groups?.length ?? 1) + le);
}

export const DEFAULT_WPM = 150;
const COMMA_PAUSE_MS = 180;
const SENTENCE_PAUSE_MS = 380;

/** Word timings for a script read at `wpm` (about 150 is a calm presenter). */
export function estimateWordTimings(text: string, opts: { wpm?: number; startMs?: number } = {}): WordTiming[] {
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length === 0) return [];
  const syl = words.map(countSyllables);
  const avgSyl = syl.reduce((a, b) => a + b, 0) / words.length;
  const msPerSyl = 60000 / (opts.wpm ?? DEFAULT_WPM) / avgSyl;
  const out: WordTiming[] = [];
  let t = opts.startMs ?? 150;
  words.forEach((w, i) => {
    const dur = Math.max(140, syl[i] * msPerSyl * 0.92);
    out.push({ text: w, startMs: Math.round(t), endMs: Math.round(t + dur) });
    t += dur + msPerSyl * 0.08;
    if (/[.!?।]$/.test(w)) t += SENTENCE_PAUSE_MS;
    else if (/[,;:]$/.test(w)) t += COMMA_PAUSE_MS;
  });
  return out;
}

/** 16-bit mono PCM WAV bytes. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(bytes.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

/** A hummed, syllable-pulsed voice that follows the timings (no words, just rhythm). */
export function synthBabble(words: WordTiming[], durationMs: number, sampleRate = 22050): Float32Array {
  const out = new Float32Array(Math.ceil((durationMs / 1000) * sampleRate));
  for (const w of words) {
    const syl = countSyllables(w.text);
    const s0 = Math.floor((w.startMs / 1000) * sampleRate);
    const s1 = Math.min(out.length, Math.floor((w.endMs / 1000) * sampleRate));
    const len = s1 - s0;
    if (len <= 0) continue;
    const f0 = 125 + (w.text.length % 5) * 6;
    for (let i = 0; i < len; i += 1) {
      const p = i / len;
      const pulse = Math.sin(Math.PI * ((p * syl) % 1)) ** 2; // one swell per syllable
      const edge = Math.min(1, p * 12, (1 - p) * 12);
      const tt = (s0 + i) / sampleRate;
      const f = f0 * (1 + 0.04 * Math.sin(2 * Math.PI * 3 * tt));
      let v = 0;
      for (let h = 1; h <= 6; h += 1) v += Math.sin(2 * Math.PI * f * h * tt) / (h * h);
      out[s0 + i] += 0.28 * v * pulse * edge;
    }
  }
  return out;
}

/** No network, no cost. Used by tests, the demo page and while ElevenLabs is not wired in. */
export class MockSpeechProvider implements SpeechProvider {
  readonly id = 'mock';
  constructor(private readonly opts: { wpm?: number; withAudio?: boolean } = {}) {}

  async getSpeech(text: string, voiceId: string): Promise<SpeechResult> {
    // A different voice id reads a little faster or slower, so voices feel different in the demo.
    const wpm = (this.opts.wpm ?? DEFAULT_WPM) + ((voiceId.length * 7) % 21) - 10;
    const words = estimateWordTimings(text, { wpm });
    const durationMs = (words[words.length - 1]?.endMs ?? 0) + 400;
    let audio: Blob | null = null;
    if (this.opts.withAudio !== false && typeof Blob !== 'undefined') {
      const wav = encodeWav(synthBabble(words, durationMs), 22050);
      audio = new Blob([wav as BlobPart], { type: 'audio/wav' });
    }
    return { audio, durationMs, words, provider: this.id };
  }
}
