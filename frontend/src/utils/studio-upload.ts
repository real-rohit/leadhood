import {
  STUDIO_MAX_TAKE_BYTES,
  videoStudioService,
  type StudioRecordingChecks,
  type StudioTake,
  type StudioUploadStatus,
} from '@/services/video-studio.service';

/**
 * Uploads one Studio take in parts (plan §5): start the take, send the file in `partBytes`
 * slices, then complete. Only one slice is ever read at a time (`Blob.slice` is lazy), so a
 * 400 MB take never sits in memory twice. A part that fails is sent again (a re-sent part
 * replaces the old one on the server); when the retries run out the error carries the session so
 * `resumeTake` can send just the missing parts later.
 */

/** Extra tries per part after the first one fails. */
export const STUDIO_UPLOAD_RETRIES = 3;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 15000;
const ONLINE_WAIT_MS = 60000;

export interface StudioUploadProgress {
  loadedBytes: number;
  totalBytes: number;
  /** 0..1 */
  fraction: number;
  partNumber: number;
  partCount: number;
  /** True while a failed part waits to be sent again. */
  retrying: boolean;
}

/** What is needed to continue an upload that stopped. The file itself stays with the caller. */
export interface StudioUploadSession {
  projectId: string;
  uploadId: string;
  take: StudioTake;
  partBytes: number;
  totalBytes: number;
  mimeType: string;
}

export interface StudioUploadOptions {
  signal?: AbortSignal;
  device?: 'web' | 'android' | 'ios';
  retries?: number;
  /** Called once the take row exists, so the caller can keep the session for a later resume. */
  onSession?: (session: StudioUploadSession) => void;
  /** Test seam: wait between retries. */
  sleep?: (ms: number) => Promise<void>;
}

export class StudioUploadError extends Error {
  /** Set when the take was started, so the upload can be continued with `resumeTake`. */
  readonly session: StudioUploadSession | null;
  readonly aborted: boolean;
  constructor(message: string, session: StudioUploadSession | null, aborted = false) {
    super(message);
    this.name = 'StudioUploadError';
    this.session = session;
    this.aborted = aborted;
  }
}

export interface StudioUploadPartRange {
  /** 1-based part number. */
  n: number;
  start: number;
  /** Exclusive. */
  end: number;
}

/** The byte range of every part: all `partBytes` long except the last. */
export function studioUploadParts(totalBytes: number, partBytes: number): StudioUploadPartRange[] {
  if (!(totalBytes > 0) || !(partBytes > 0)) return [];
  const parts: StudioUploadPartRange[] = [];
  for (let start = 0, n = 1; start < totalBytes; start += partBytes, n += 1) {
    parts.push({ n, start, end: Math.min(totalBytes, start + partBytes) });
  }
  return parts;
}

/** 1 s, 2 s, 4 s … capped at 15 s. `attempt` is the retry number, from 1. */
export function studioUploadBackoffMs(attempt: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

/** A dropped connection, a timeout or a busy server is worth another try; a refusal (4xx) is not. */
export function studioUploadRetryable(err: unknown): boolean {
  const status = (err as { status?: number; response?: { status?: number } } | null)?.response?.status
    ?? (err as { status?: number } | null)?.status;
  if (!status) return true;
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** `video/webm;codecs=vp9,opus` → `video/webm`; falls back to the file name, then to WebM. */
export function studioTakeMime(mimeType: string | null | undefined, fileName?: string): string {
  const base = String(mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (base.startsWith('video/')) return base;
  const ext = (fileName ?? '').split('.').pop()?.toLowerCase();
  if (ext === 'mp4') return 'video/mp4';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'm4v') return 'video/x-m4v';
  if (ext === 'mkv') return 'video/x-matroska';
  return 'video/webm';
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'The upload failed.';
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Offline: wait for the browser to come back (or a minute) instead of burning the retries. */
function waitForOnline(): Promise<void> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || navigator.onLine !== false) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = window.setTimeout(done, ONLINE_WAIT_MS);
    window.addEventListener('online', done);
  });
}

function throwIfAborted(signal: AbortSignal | undefined, session: StudioUploadSession | null) {
  if (signal?.aborted) throw new StudioUploadError('The upload was cancelled.', session, true);
}

async function sendParts(
  session: StudioUploadSession,
  blob: Blob,
  parts: StudioUploadPartRange[],
  alreadyBytes: number,
  onProgress: ((p: StudioUploadProgress) => void) | undefined,
  options: StudioUploadOptions,
): Promise<void> {
  const retries = options.retries ?? STUDIO_UPLOAD_RETRIES;
  const sleep = options.sleep ?? defaultSleep;
  const partCount = studioUploadParts(session.totalBytes, session.partBytes).length;
  let doneBytes = alreadyBytes;

  const report = (partNumber: number, loadedInPart: number, retrying: boolean) => {
    const loadedBytes = Math.min(session.totalBytes, doneBytes + loadedInPart);
    onProgress?.({
      loadedBytes,
      totalBytes: session.totalBytes,
      fraction: session.totalBytes ? loadedBytes / session.totalBytes : 0,
      partNumber,
      partCount,
      retrying,
    });
  };

  for (const part of parts) {
    const size = part.end - part.start;
    for (let attempt = 0; ; attempt += 1) {
      throwIfAborted(options.signal, session);
      try {
        report(part.n, 0, attempt > 0);
        // Sliced per attempt: the browser reads these bytes from disk only while sending them.
        await videoStudioService.uploadPart(
          session.uploadId,
          part.n,
          blob.slice(part.start, part.end, 'application/octet-stream'),
          (loaded) => report(part.n, Math.min(size, loaded), false),
        );
        break;
      } catch (err) {
        throwIfAborted(options.signal, session);
        if (attempt >= retries || !studioUploadRetryable(err)) {
          throw new StudioUploadError(messageOf(err), session);
        }
        report(part.n, 0, true);
        await sleep(studioUploadBackoffMs(attempt + 1));
        await waitForOnline();
      }
    }
    doneBytes += size;
    report(part.n, 0, false);
  }
}

async function finish(session: StudioUploadSession, options: StudioUploadOptions): Promise<StudioTake> {
  const retries = options.retries ?? STUDIO_UPLOAD_RETRIES;
  const sleep = options.sleep ?? defaultSleep;
  let lostAnswer = false;
  for (let attempt = 0; ; attempt += 1) {
    throwIfAborted(options.signal, session);
    try {
      return await videoStudioService.completeUpload(session.uploadId);
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      // The first try reached the server but its answer was lost: "already finished" is success.
      if (lostAnswer && status === 409) return { ...session.take, status: 'uploaded' };
      if (attempt >= retries || !studioUploadRetryable(err)) {
        throw new StudioUploadError(messageOf(err), session);
      }
      lostAnswer = true;
      await sleep(studioUploadBackoffMs(attempt + 1));
      await waitForOnline();
    }
  }
}

/**
 * Uploads a recorded or picked take. Resolves with the take row once the server holds the whole
 * file; rejects with `StudioUploadError` (`.session` set when it can be resumed).
 */
export async function uploadTake(
  projectId: string,
  blob: Blob,
  mimeType: string,
  checks: StudioRecordingChecks = {},
  onProgress?: (p: StudioUploadProgress) => void,
  options: StudioUploadOptions = {},
): Promise<StudioTake> {
  if (!blob || blob.size <= 0) throw new StudioUploadError('This video file is empty.', null);
  if (blob.size > STUDIO_MAX_TAKE_BYTES) {
    throw new StudioUploadError(
      `This video is larger than ${Math.round(STUDIO_MAX_TAKE_BYTES / (1024 * 1024))} MB.`,
      null,
    );
  }
  throwIfAborted(options.signal, null);
  const mime = studioTakeMime(mimeType || blob.type, (blob as File).name);

  let session: StudioUploadSession;
  try {
    const started = await videoStudioService.startTake(projectId, {
      mimeType: mime,
      totalBytes: blob.size,
      device: options.device ?? 'web',
      checks: checks ?? {},
    });
    session = {
      projectId,
      uploadId: started.uploadId,
      take: started.take,
      partBytes: started.partBytes,
      totalBytes: blob.size,
      mimeType: mime,
    };
  } catch (err) {
    throw new StudioUploadError(messageOf(err), null);
  }
  options.onSession?.(session);

  await sendParts(session, blob, studioUploadParts(session.totalBytes, session.partBytes), 0, onProgress, options);
  return finish(session, options);
}

/**
 * Continues an upload that stopped: asks the server which parts it holds and sends only the rest.
 * `blob` must be the same file the session was started with.
 */
export async function resumeTake(
  session: StudioUploadSession,
  blob: Blob,
  onProgress?: (p: StudioUploadProgress) => void,
  options: StudioUploadOptions = {},
): Promise<StudioTake> {
  if (!blob || blob.size !== session.totalBytes) {
    throw new StudioUploadError('This is not the file the upload was started with.', null);
  }
  throwIfAborted(options.signal, session);

  let status: StudioUploadStatus;
  try {
    status = await videoStudioService.uploadStatus(session.uploadId);
  } catch (err) {
    // 404 / 410: the upload expired or was removed, so it cannot be continued.
    const gone = !studioUploadRetryable(err);
    throw new StudioUploadError(messageOf(err), gone ? null : session);
  }
  if (status.status && status.status !== 'open') {
    if (status.status === 'completed') return { ...session.take, status: 'uploaded' };
    if (status.status === 'completing') {
      throw new StudioUploadError('The server is still finishing this upload. Try again in a moment.', session);
    }
    throw new StudioUploadError('This upload can no longer be continued. Upload the video again.', null);
  }

  const live: StudioUploadSession = { ...session, partBytes: status.partBytes || session.partBytes };
  const all = studioUploadParts(live.totalBytes, live.partBytes);
  const held = new Set(status.receivedParts ?? []);
  const missing = all.filter((part) => !held.has(part.n));
  const alreadyBytes = all
    .filter((part) => held.has(part.n))
    .reduce((sum, part) => sum + (part.end - part.start), 0);

  await sendParts(live, blob, missing, alreadyBytes, onProgress, options);
  return finish(live, options);
}
