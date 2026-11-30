/**
 * A stand-in for the real `uploadTake`: waits a little per chunk, can fail some chunks on
 * purpose (to try resume), and remembers what it "stored". For the demo page and tests.
 */
import type { UploadChunkMeta, UploadChunkResult, UploadTake } from './types';

export interface MockUploadOptions {
  /** Wait per MB (ms). Default 400. */
  msPerMb?: number;
  /** Shortest wait per chunk (ms). Default 150. */
  minMs?: number;
  /** Chance (0..1) that a chunk attempt fails. Default 0. */
  failRate?: number;
  /** Fail every attempt of these chunk indexes until `heal()` is called. */
  failChunks?: number[];
  random?: () => number;
}

export interface MockUpload {
  uploadTake: UploadTake;
  /** Chunks received per upload id, in order. */
  received: Map<string, Array<{ chunkIndex: number; size: number; meta: Omit<UploadChunkMeta, 'signal'> }>>;
  /** Stop failing `failChunks`. */
  heal: () => void;
  setFailRate: (rate: number) => void;
}

export function createMockUpload(opts: MockUploadOptions = {}): MockUpload {
  const msPerMb = opts.msPerMb ?? 400;
  const minMs = opts.minMs ?? 150;
  const random = opts.random ?? Math.random;
  let failRate = opts.failRate ?? 0;
  let failChunks = new Set(opts.failChunks ?? []);
  let seq = 0;
  const received: MockUpload['received'] = new Map();

  const uploadTake: UploadTake = (chunk, meta) =>
    new Promise<UploadChunkResult>((resolve, reject) => {
      const wait = Math.max(minMs, (chunk.size / (1024 * 1024)) * msPerMb);
      const timer = setTimeout(() => {
        if (failChunks.has(meta.chunkIndex) || random() < failRate) {
          reject(new Error(`mock: chunk ${meta.chunkIndex + 1} failed`));
          return;
        }
        const uploadId = meta.uploadId ?? `mock-upload-${++seq}`;
        const list = received.get(uploadId) ?? [];
        // Idempotent per (uploadId, chunkIndex), like a real resumable endpoint.
        if (!list.some((c) => c.chunkIndex === meta.chunkIndex)) {
          const { signal: _signal, ...rest } = meta;
          void _signal;
          list.push({ chunkIndex: meta.chunkIndex, size: chunk.size, meta: rest });
        }
        received.set(uploadId, list);
        resolve(meta.isLast ? { uploadId, assetId: `mock-asset-${uploadId}` } : { uploadId });
      }, wait);
      meta.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    });

  return {
    uploadTake,
    received,
    heal: () => {
      failChunks = new Set();
    },
    setFailRate: (rate) => {
      failRate = rate;
    },
  };
}
