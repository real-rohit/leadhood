/**
 * Voice sampler checks (faceless voice clones): the new-voice request, the sample's format and
 * its file signature. Pure: no I/O.
 */
import {
  STUDIO_VOICE_SAMPLE_MAX_BYTES,
  STUDIO_VOICE_SAMPLE_MIME_TYPES,
} from './studio.types.js';

export const VOICE_NAME_MAX = 120;
export const VOICE_CONSENT_TEXT_MAX = 4000;
/** A little slack around the min / max seconds (recorders stop a moment late). */
const SECONDS_SLACK = 3;

export interface StudioCreateVoiceInput {
  name?: unknown;
  consent?: unknown;
  consentText?: unknown;
  durationSec?: unknown;
  checks?: unknown;
}

export interface CleanVoiceRequest {
  name: string;
  consentText: string;
  durationSec: number;
  checks: Record<string, number | boolean>;
}

/** Checks a new-voice request: consent ticked, the consent text, a name and a length in range. */
export function cleanVoiceRequest(
  input: StudioCreateVoiceInput | null | undefined,
  limits: { minSeconds: number; maxSeconds: number },
): { value: CleanVoiceRequest | null; error: string | null } {
  const src: StudioCreateVoiceInput = input ?? {};
  if (src.consent !== true) {
    return {
      value: null,
      error: 'Tick the consent box: a voice is cloned only with consent.',
    };
  }
  const consentText =
    typeof src.consentText === 'string'
      ? src.consentText.replace(/\s+/g, ' ').trim()
      : '';
  if (consentText.length < 20) {
    return { value: null, error: 'The consent text that was shown is needed.' };
  }
  if (consentText.length > VOICE_CONSENT_TEXT_MAX) {
    return { value: null, error: 'The consent text is too long.' };
  }
  const name =
    typeof src.name === 'string'
      ? src.name.replace(/\s+/g, ' ').trim().slice(0, VOICE_NAME_MAX)
      : '';
  if (!name) return { value: null, error: 'Give the voice a name.' };
  const seconds = Number(src.durationSec);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { value: null, error: 'durationSec must be the sample length.' };
  }
  if (seconds + SECONDS_SLACK < limits.minSeconds) {
    return {
      value: null,
      error: `Read for at least ${limits.minSeconds} seconds so the voice sounds like you.`,
    };
  }
  if (seconds - SECONDS_SLACK > limits.maxSeconds) {
    return {
      value: null,
      error: `The sample can be at most ${limits.maxSeconds} seconds long.`,
    };
  }
  const checks: Record<string, number | boolean> = {};
  if (
    src.checks &&
    typeof src.checks === 'object' &&
    !Array.isArray(src.checks)
  ) {
    for (const [k, v] of Object.entries(
      src.checks as Record<string, unknown>,
    )) {
      if (!/^[A-Za-z]{1,30}$/.test(k)) continue;
      if (typeof v === 'boolean') checks[k] = v;
      else if (typeof v === 'number' && Number.isFinite(v))
        checks[k] = Math.round(v * 1000) / 1000;
      if (Object.keys(checks).length >= 12) break;
    }
  }
  return {
    value: {
      name,
      consentText,
      durationSec: Math.round(seconds * 1000) / 1000,
      checks,
    },
    error: null,
  };
}

/** The sample's mime type without parameters, when it is one the sampler may send. */
export function voiceSampleMime(raw: unknown): string | null {
  const m = (typeof raw === 'string' ? raw : '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return (STUDIO_VOICE_SAMPLE_MIME_TYPES as readonly string[]).includes(m)
    ? m
    : null;
}

export function voiceSampleExtension(mime: string): string {
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('wav') || mime.includes('wave')) return 'wav';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  return 'mp3';
}

/** The bytes look like an audio file of a sampler format (WebM, Ogg, MP4/M4A, MP3, WAV). */
export function looksLikeAudio(buf: Buffer): boolean {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const hex4 = buf.subarray(0, 4).toString('hex');
  if (hex4 === '1a45dfa3') return true; // WebM / Matroska (EBML)
  if (buf.subarray(0, 4).toString('latin1') === 'OggS') return true;
  if (
    buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buf.subarray(8, 12).toString('latin1') === 'WAVE'
  )
    return true;
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return true; // MP4 / M4A
  if (buf.subarray(0, 3).toString('latin1') === 'ID3') return true; // MP3 with tags
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0; // MP3 frame sync
}

/** Why a sample cannot be used, or null when it can. */
export function voiceSampleProblem(
  body: unknown,
  mime: string | null,
): string | null {
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return 'Send the sample as the request body (Content-Type: application/octet-stream).';
  }
  if (!mime) {
    return `mimeType must be one of: ${STUDIO_VOICE_SAMPLE_MIME_TYPES.join(', ')}`;
  }
  if (body.length > STUDIO_VOICE_SAMPLE_MAX_BYTES) {
    return 'The sample is too big (25 MB at most).';
  }
  if (!looksLikeAudio(body)) return 'This file is not an audio recording.';
  return null;
}
