/**
 * Network and disk helpers for the AI video providers: JSON calls with a time limit and a
 * streamed download of the finished clip to a private temp folder (a clip never sits whole in
 * memory). Keys are sent only in the headers the caller passes, to the URL the caller built.
 */

import { createWriteStream, promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PROVIDER_TEMP_PREFIX } from './video-provider.interface.js';
import {
  MAX_CLIP_BYTES,
  providerErrorText,
  safeHttpsUrl,
} from './video-provider.util.js';

const JSON_TIMEOUT_MS = 30_000;
const START_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;

/** The provider answered with an error status. `transient` = worth polling again later. */
export class ProviderHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly transient: boolean,
  ) {
    super(message);
    this.name = 'ProviderHttpError';
  }
}

/** A timeout, a dropped connection, a 429 or a 5xx: the job may still be fine. */
export function isTransientProviderError(err: unknown): boolean {
  if (err instanceof ProviderHttpError) return err.transient;
  const e = err as { name?: string; message?: string; code?: string } | null;
  const text = `${e?.name || ''} ${e?.code || ''} ${e?.message || ''}`;
  return /TimeoutError|AbortError|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|fetch failed|socket hang up/i.test(
    text,
  );
}

/**
 * One JSON request to a provider. Throws ProviderHttpError with the provider's own words on an
 * error status (the message never holds a header or key).
 */
export async function providerJson(
  label: string,
  url: string,
  init: {
    method?: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: unknown;
    /** A start call may take longer than a status check. */
    start?: boolean;
  },
): Promise<any> {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(
      init.start ? START_TIMEOUT_MS : JSON_TIMEOUT_MS,
    ),
  });
  const raw = await res.text();
  let data: any = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const why = providerErrorText(data, raw.slice(0, 200) || res.statusText);
    throw new ProviderHttpError(
      `${label} answered ${res.status}: ${why}`.slice(0, 400),
      res.status,
      res.status === 429 || res.status >= 500,
    );
  }
  return data ?? {};
}

/** A private temp folder for one clip. discardProviderVideo() removes it. */
export async function makeClipTempDir(): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), PROVIDER_TEMP_PREFIX));
}

/**
 * Streams a finished clip to a temp file. No key is sent: providers hand out signed or public
 * CDN links. Refuses anything that is not a public https link, and stops past the size limit.
 */
export async function downloadClipToTempFile(
  url: string,
  options: { maxBytes?: number } = {},
): Promise<{ path: string; bytes: number; mime: string }> {
  if (!safeHttpsUrl(url))
    throw new Error('The provider gave a clip link that cannot be used');
  const maxBytes = options.maxBytes ?? MAX_CLIP_BYTES;
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok || !res.body) {
    throw new ProviderHttpError(
      `The clip download failed (${res.status})`,
      res.status,
      res.status === 429 || res.status >= 500,
    );
  }
  // A redirect must not lead off the public https web either.
  if (res.url && !safeHttpsUrl(res.url)) {
    await res.body.cancel().catch(() => undefined);
    throw new Error('The provider gave a clip link that cannot be used');
  }
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    await res.body.cancel().catch(() => undefined);
    throw new Error('The clip is too large to load');
  }
  const mime =
    (res.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase() || 'video/mp4';
  const ext =
    mime === 'video/webm'
      ? '.webm'
      : mime === 'video/quicktime'
        ? '.mov'
        : '.mp4';
  const dir = await makeClipTempDir();
  const file = path.join(dir, `clip${ext}`);
  let bytes = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      bytes += chunk.length;
      if (bytes > maxBytes) done(new Error('The clip is too large to load'));
      else done(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(res.body as any),
      limit,
      createWriteStream(file),
    );
    if (!bytes) throw new Error('The clip came back empty');
  } catch (err) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
  return {
    path: file,
    bytes,
    mime: mime.startsWith('video/') ? mime : 'video/mp4',
  };
}
