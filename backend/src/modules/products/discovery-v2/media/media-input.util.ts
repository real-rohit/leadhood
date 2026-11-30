/**
 * Request bodies of the test box (web + MCP) → AnalyzeMediaInput. Only data URLs of the right type
 * or a storage key / https link are taken; anything else is ignored. Pure.
 */
import { BadRequestException } from '@nestjs/common';
import type {
  AnalyzeMediaInput,
  MediaRef,
  StatedRequirement,
} from './contracts.js';

const MAX_DATA_URL = 60 * 1024 * 1024;

function ref(v: unknown, kind: 'image' | 'audio' | 'video'): MediaRef | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  if (s.startsWith('data:')) {
    if (!new RegExp(`^data:${kind}/[a-z0-9.+-]+(;[^,]*)?;base64,`, 'i').test(s))
      throw new BadRequestException(
        'The file type does not match (photo, voice note or video).',
      );
    if (s.length > MAX_DATA_URL)
      throw new BadRequestException('The file is too large (60 MB at most).');
    return { dataUrl: s };
  }
  if (/^https:\/\//i.test(s)) return { url: s };
  if (/^[a-z0-9][a-z0-9/_.-]{3,300}$/i.test(s) && !s.includes('..'))
    return { storageKey: s };
  return null;
}

function stated(v: unknown): StatedRequirement | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, any>;
  const values = Array.isArray(o.values)
    ? o.values
        .filter(
          (x: any) =>
            x &&
            typeof x.key === 'string' &&
            x.value !== undefined &&
            x.value !== null,
        )
        .slice(0, 30)
        .map((x: any) => ({
          key: String(x.key).slice(0, 60),
          value: x.value,
          standing: ['said', 'inferred', 'confirmed'].includes(x.standing)
            ? x.standing
            : 'said',
        }))
    : [];
  const n = (x: unknown) =>
    typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null;
  return { values, priceMax: n(o.priceMax), priceMin: n(o.priceMin) };
}

export function parseTestBody(
  body: Record<string, unknown>,
): Omit<AnalyzeMediaInput, 'organizationId'> {
  const photo = ref(body.photo ?? body.photoDataUrl ?? body.imageUrl, 'image');
  const audio = ref(body.audio ?? body.audioDataUrl, 'audio');
  const video = ref(body.video ?? body.videoDataUrl, 'video');
  if (
    !photo &&
    !audio &&
    !video &&
    !(typeof body.transcript === 'string' && body.transcript.trim())
  )
    throw new BadRequestException(
      'Add a photo, a voice note, a video or a transcript to test.',
    );
  const transcript =
    typeof body.transcript === 'string' ? body.transcript.slice(0, 4000) : null;
  return {
    images: photo ? [photo] : [],
    audio: audio || transcript ? { ...(audio ?? {}), transcript } : null,
    video,
    text: typeof body.text === 'string' ? body.text.slice(0, 2000) : null,
    stated: stated(body.stated),
  };
}
