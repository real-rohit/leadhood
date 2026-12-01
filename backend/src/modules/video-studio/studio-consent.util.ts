import { CONSENT_ERRORS } from './studio-trust.messages.js';
/**
 * FR-29: consent records for avatars / digital twins of real people. Plain checks, unit-tested.
 */

export const CONSENT_SUBJECT_KINDS = ['avatar', 'twin', 'voice'] as const;
export type ConsentSubjectKind = (typeof CONSENT_SUBJECT_KINDS)[number];

/** A consent file is at most 25 MB (a photo of the signed form, a short video or voice note). */
export const CONSENT_FILE_MAX_BYTES = 25 * 1024 * 1024;

export const CONSENT_FILE_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/webm',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
] as const;

/** Fixed English sentences (studio-trust.messages.ts; the apps translate them). */
export { CONSENT_ERRORS };

export interface CleanConsentInput {
  personName: string;
  purpose: string;
  subjectKind: ConsentSubjectKind;
}

const oneLine = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Checks a new consent record (name of the person, purpose, kind). */
export function cleanConsentInput(input: unknown): {
  value: CleanConsentInput | null;
  error: string | null;
} {
  const src = (input && typeof input === 'object' ? input : {}) as Record<
    string,
    unknown
  >;
  const personName = oneLine(src.personName, 120);
  if (personName.length < 2)
    return { value: null, error: CONSENT_ERRORS.personName };
  const purpose = oneLine(src.purpose, 500);
  if (purpose.length < 3) return { value: null, error: CONSENT_ERRORS.purpose };
  const kind = (src.subjectKind ?? 'avatar') as ConsentSubjectKind;
  if (!(CONSENT_SUBJECT_KINDS as readonly string[]).includes(kind)) {
    return { value: null, error: CONSENT_ERRORS.kind };
  }
  return { value: { personName, purpose, subjectKind: kind }, error: null };
}

/** The type of a consent file from its first bytes (null = not one we keep). */
export function sniffConsentMime(body: unknown): string | null {
  if (!Buffer.isBuffer(body) || body.length < 12) return null;
  const b = body;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'image/png';
  if (
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  if (
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WAVE'
  )
    return 'audio/wav';
  if (b.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  if (b.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return 'video/webm';
  if (b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12);
    if (brand === 'qt  ') return 'video/quicktime';
    if (/^M4A/.test(brand)) return 'audio/mp4';
    return 'video/mp4';
  }
  if (
    b.toString('ascii', 0, 3) === 'ID3' ||
    (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)
  )
    return 'audio/mpeg';
  return null;
}

/** The type to keep: what the bytes say, else the browser's name for it when it is allowed. */
export function consentFileMime(
  body: unknown,
  claimed: unknown,
): string | null {
  const sniffed = sniffConsentMime(body);
  if (sniffed) {
    // A browser WebM voice note sniffs as video/webm; keep the audio name it gave.
    if (sniffed === 'video/webm' && claimed === 'audio/webm')
      return 'audio/webm';
    return sniffed;
  }
  const c =
    typeof claimed === 'string'
      ? claimed.split(';')[0].trim().toLowerCase()
      : '';
  // Unrecognised bytes are kept only as an MP3 (frames without an ID3 tag are hard to sniff).
  return c === 'audio/mpeg' ? c : null;
}

/** What is wrong with a consent file, or null. */
export function consentFileProblem(
  body: unknown,
  mime: string | null,
): string | null {
  if (!Buffer.isBuffer(body) || body.length === 0)
    return CONSENT_ERRORS.fileEmpty;
  if (body.length > CONSENT_FILE_MAX_BYTES) return CONSENT_ERRORS.fileSize;
  if (!mime || !(CONSENT_FILE_MIMES as readonly string[]).includes(mime))
    return CONSENT_ERRORS.fileType;
  return null;
}

export const consentFileExtension = (mime: string): string =>
  ({
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'audio/webm': 'weba',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
  })[mime] ?? 'bin';

export interface ConsentRowLike {
  assetKey?: string | null;
  revokedAt?: Date | string | null;
}

/** Why a consent record cannot be used for a new avatar / twin, or null when it can. */
export function consentUnusable(
  row: ConsentRowLike | null | undefined,
): string | null {
  if (!row) return CONSENT_ERRORS.notFound;
  if (row.revokedAt) return CONSENT_ERRORS.revoked;
  if (!row.assetKey) return CONSENT_ERRORS.noFile;
  return null;
}

/** Kinds of avatar that show a real person (so need a consent record). Stock presenters do not. */
export function avatarNeedsConsent(kind: unknown): boolean {
  return kind === 'photo' || kind === 'vrm';
}
