/**
 * Video Studio take uploads: pure rules (no DB, no storage). A take goes up in fixed-size parts
 * through the API and lands in the private `studio/{org}/{project}/takes/` prefix.
 * Plan: docs/video-studio/plan.md §5.
 */
import {
  STUDIO_DEFAULT_SETTINGS,
  STUDIO_MAX_TAKES,
  STUDIO_MAX_TAKE_BYTES,
  STUDIO_UPLOAD_PART_BYTES,
  type StudioProjectStatus,
  type StudioRecordingChecks,
} from './studio.types.js';

/** An unfinished upload is thrown away after this long. */
export const STUDIO_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

/** Files of a deleted project are removed after this grace period, whatever the keep-days setting. */
export const STUDIO_DELETED_PROJECT_GRACE_MS = 24 * 60 * 60 * 1000;

export const STUDIO_KEEP_RAW_DAYS_MIN = 1;
export const STUDIO_KEEP_RAW_DAYS_MAX = 365;

/** Largest JSON size of the recorder's checks we store with a take. */
const MAX_CHECKS_JSON_CHARS = 4000;

/** One stored part of an upload (studio_uploads.parts). */
export interface StudioUploadPart {
  n: number;
  etag: string;
  size: number;
}

export type StudioTakeDevice = 'web' | 'android' | 'ios';

/** Take containers the recorders produce, and the file extension each is stored with. */
export const STUDIO_TAKE_MIME_EXT: Record<string, string> = {
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/x-matroska': 'mkv',
};

const TAKE_MIME_ALIASES: Record<string, string> = {
  'video/m4v': 'video/x-m4v',
  'video/mov': 'video/quicktime',
  'video/mkv': 'video/x-matroska',
};

/** `video/webm;codecs=vp9,opus` → `video/webm`; null when the type is not a take container. */
export function normalizeTakeMime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = raw.split(';')[0].trim().toLowerCase();
  const mime = TAKE_MIME_ALIASES[base] ?? base;
  return STUDIO_TAKE_MIME_EXT[mime] ? mime : null;
}

export function normalizeTakeDevice(raw: unknown): StudioTakeDevice {
  return raw === 'android' || raw === 'ios' ? raw : 'web';
}

/** The recorder's checks as a plain object; dropped when it is not one or is oversized. */
export function sanitizeTakeChecks(raw: unknown): StudioRecordingChecks {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  try {
    const json = JSON.stringify(raw);
    if (json.length > MAX_CHECKS_JSON_CHARS) return {};
    return JSON.parse(json) as StudioRecordingChecks;
  } catch {
    return {};
  }
}

/** Takes allowed per project: the saved setting, never above the product limit. */
export function effectiveMaxTakes(...saved: unknown[]): number {
  for (const value of saved) {
    const n = Number(value);
    if (value !== null && value !== undefined && Number.isFinite(n) && n >= 1) {
      return Math.min(STUDIO_MAX_TAKES, Math.floor(n));
    }
  }
  return Math.min(STUDIO_MAX_TAKES, STUDIO_DEFAULT_SETTINGS.maxTakes);
}

/** Lowest free take number in 1..max; null when every slot is used. */
export function nextTakeNumber(used: number[], max: number): number | null {
  const taken = new Set(used);
  for (let n = 1; n <= max; n += 1) {
    if (!taken.has(n)) return n;
  }
  return null;
}

/** Why a take upload cannot start (English, shown to the person); null when it can. */
export function studioTakeStartError(input: {
  mimeType: unknown;
  totalBytes: unknown;
}): string | null {
  if (!normalizeTakeMime(input.mimeType)) {
    return 'This video type is not supported. Record or upload a WebM, MP4 or MOV video.';
  }
  const total = Number(input.totalBytes);
  if (!Number.isSafeInteger(total) || total <= 0) {
    return 'The size of the video (totalBytes) is required.';
  }
  if (total > STUDIO_MAX_TAKE_BYTES) {
    return `This take is too big. One take can be up to ${Math.floor(
      STUDIO_MAX_TAKE_BYTES / (1024 * 1024),
    )} MB.`;
  }
  return null;
}

/** Projects that are busy in the queue cannot take a new recording. */
export function projectAcceptsTakes(status: string): boolean {
  return status !== 'processing' && status !== 'rendering';
}

/**
 * Project status after a take finishes uploading: back to 'recorded' so the AI edit runs with it.
 * Finished videos (rendered, posted) and busy projects keep their status.
 */
export function projectStatusAfterTake(
  status: string,
): StudioProjectStatus | null {
  return ['draft', 'ready_to_record', 'recorded', 'editing', 'failed'].includes(
    status,
  )
    ? 'recorded'
    : null;
}

export function expectedPartCount(
  totalBytes: number,
  partBytes: number = STUDIO_UPLOAD_PART_BYTES,
): number {
  return Math.max(1, Math.ceil(totalBytes / partBytes));
}

/** Every part is `partBytes` long except the last, which carries the rest. */
export function expectedPartSize(
  partNumber: number,
  totalBytes: number,
  partBytes: number = STUDIO_UPLOAD_PART_BYTES,
): number {
  const count = expectedPartCount(totalBytes, partBytes);
  if (partNumber < count) return partBytes;
  return totalBytes - partBytes * (count - 1);
}

/** Why a part is refused; null when it fits the upload. The bucket needs equal-sized parts. */
export function studioPartError(
  partNumber: number,
  sizeBytes: number,
  totalBytes: number,
  partBytes: number = STUDIO_UPLOAD_PART_BYTES,
): string | null {
  const count = expectedPartCount(totalBytes, partBytes);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) {
    return `Part number must be between 1 and ${count}.`;
  }
  const expected = expectedPartSize(partNumber, totalBytes, partBytes);
  if (sizeBytes !== expected) {
    return `Part ${partNumber} must be ${expected} bytes, got ${sizeBytes}.`;
  }
  return null;
}

/** studio_uploads.parts as stored, cleaned and sorted by part number. */
export function normalizeUploadParts(raw: unknown): StudioUploadPart[] {
  if (!Array.isArray(raw)) return [];
  const byNumber = new Map<number, StudioUploadPart>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { n, etag, size } = item as Record<string, unknown>;
    if (
      typeof n !== 'number' ||
      !Number.isInteger(n) ||
      n < 1 ||
      typeof etag !== 'string' ||
      !etag ||
      typeof size !== 'number' ||
      !Number.isFinite(size) ||
      size <= 0
    ) {
      continue;
    }
    byNumber.set(n, { n, etag, size });
  }
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}

/** Adds a part; a part sent again replaces the earlier one. */
export function mergeUploadPart(
  parts: StudioUploadPart[],
  part: StudioUploadPart,
): StudioUploadPart[] {
  return [...parts.filter((p) => p.n !== part.n), part].sort(
    (a, b) => a.n - b.n,
  );
}

export function uploadReceivedBytes(parts: StudioUploadPart[]): number {
  return parts.reduce((sum, part) => sum + part.size, 0);
}

/** Part numbers still to send before the upload can be completed. */
export function missingUploadParts(
  parts: StudioUploadPart[],
  totalBytes: number,
  partBytes: number = STUDIO_UPLOAD_PART_BYTES,
): number[] {
  const have = new Set(parts.map((p) => p.n));
  const missing: number[] = [];
  for (let n = 1; n <= expectedPartCount(totalBytes, partBytes); n += 1) {
    if (!have.has(n)) missing.push(n);
  }
  return missing;
}

export function uploadExpired(
  expiresAt: Date,
  now: Date = new Date(),
): boolean {
  return expiresAt.getTime() <= now.getTime();
}

/** `take-2-1731312000000-ab12cd34.webm` */
export function studioTakeFileName(
  takeNumber: number,
  mimeType: string,
  unique: string,
): string {
  const ext = STUDIO_TAKE_MIME_EXT[normalizeTakeMime(mimeType) ?? ''] ?? 'bin';
  return `take-${takeNumber}-${unique.replace(/[^a-zA-Z0-9-]/g, '')}.${ext}`;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

// ---------------- Cleanup ----------------

/** Days raw takes are kept (organizations.settings.videoStudio.keepRawTakesDays), within 1..365. */
export function clampKeepRawTakesDays(raw: unknown): number {
  const n = Number(raw);
  if (raw === null || raw === undefined || raw === '' || !Number.isFinite(n)) {
    return STUDIO_DEFAULT_SETTINGS.keepRawTakesDays;
  }
  return Math.min(
    STUDIO_KEEP_RAW_DAYS_MAX,
    Math.max(STUDIO_KEEP_RAW_DAYS_MIN, Math.floor(n)),
  );
}

/** Only private studio footage of this org is ever deleted by the cleanup (never `products/`). */
export function isStudioKeyOfOrg(
  key: string | null | undefined,
  orgId: string,
): key is string {
  return !!key && !key.includes('..') && key.startsWith(`studio/${orgId}/`);
}

/**
 * True when a project's raw files (takes, proxies, temp clips) are due for deletion:
 * the file and the project's last change are both older than the keep-days, or the project was
 * deleted more than a day ago. A project the queue is working on is never touched.
 */
export function studioRawFilesExpired(input: {
  fileCreatedAt: Date;
  projectUpdatedAt: Date;
  projectDeletedAt: Date | null;
  projectStatus: string;
  keepDays: number;
  now: Date;
}): boolean {
  if (!projectAcceptsTakes(input.projectStatus)) return false;
  const now = input.now.getTime();
  if (input.projectDeletedAt) {
    return (
      input.projectDeletedAt.getTime() < now - STUDIO_DELETED_PROJECT_GRACE_MS
    );
  }
  const cutoff =
    now - clampKeepRawTakesDays(input.keepDays) * 24 * 60 * 60 * 1000;
  return (
    input.fileCreatedAt.getTime() < cutoff &&
    input.projectUpdatedAt.getTime() < cutoff
  );
}
