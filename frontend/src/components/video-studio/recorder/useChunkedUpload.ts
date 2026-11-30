'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChunkUploadError, UploadAbortedError, extensionFor, planChunks, uploadInChunks } from './logic';
import type { RecordedTake, UploadState, UploadTake } from './types';

export const DEFAULT_CHUNK_BYTES = 5 * 1024 * 1024;

export function emptyUpload(totalBytes = 0, chunkCount = 0): UploadState {
  return {
    status: 'idle',
    progress: 0,
    uploadedBytes: 0,
    totalBytes,
    doneChunks: 0,
    chunkCount,
    uploadId: null,
    error: null,
    result: null,
  };
}

export interface ChunkedUpload {
  uploads: Record<string, UploadState>;
  /** Start, or resume from the first chunk that was not accepted. */
  upload: (take: RecordedTake) => void;
  /** Stop a running upload; `upload` again resumes it. */
  pause: (takeId: string) => void;
  /** Forget a take's upload (after redo / remove). */
  forget: (takeId: string) => void;
}

/**
 * Chunked, resumable uploads through the host's `uploadTake`. Each chunk is retried with
 * backoff; if it still fails the take shows "failed" and `upload(take)` resumes it.
 */
export function useChunkedUpload(uploadTake: UploadTake, chunkSize = DEFAULT_CHUNK_BYTES): ChunkedUpload {
  const [uploads, setUploads] = useState<Record<string, UploadState>>({});
  const stateRef = useRef(uploads);
  const controllers = useRef(new Map<string, AbortController>());
  const fnRef = useRef(uploadTake);
  useEffect(() => {
    fnRef.current = uploadTake;
    stateRef.current = uploads;
  });

  const patch = useCallback((id: string, p: Partial<UploadState>) => {
    setUploads((all) => {
      const next = { ...all, [id]: { ...(all[id] ?? emptyUpload()), ...p } };
      stateRef.current = next;
      return next;
    });
  }, []);

  const upload = useCallback(
    (take: RecordedTake) => {
      if (controllers.current.has(take.id)) return;
      const prev = stateRef.current[take.id];
      if (prev?.status === 'done') return;
      const chunkCount = planChunks(take.blob.size, chunkSize).length;
      const ctrl = new AbortController();
      controllers.current.set(take.id, ctrl);
      // False once the take was forgotten: late callbacks must not bring it back.
      const alive = () => controllers.current.get(take.id) === ctrl;
      const set = (p: Partial<UploadState>) => alive() && patch(take.id, p);
      set({
        status: 'uploading',
        error: null,
        totalBytes: take.blob.size,
        chunkCount,
      });
      uploadInChunks({
        blob: take.blob,
        chunkSize,
        uploadTake: (chunk, meta) => fnRef.current(chunk, meta),
        meta: {
          takeId: take.id,
          takeNumber: take.number,
          mimeType: take.mimeType,
          fileName: `take-${take.number}.${extensionFor(take.mimeType)}`,
          durationMs: take.durationMs,
          marks: take.marks,
        },
        startAt: prev ? { doneChunks: prev.doneChunks, uploadId: prev.uploadId } : undefined,
        signal: ctrl.signal,
        onProgress: (p) =>
          set({
            doneChunks: p.doneChunks,
            uploadedBytes: p.uploadedBytes,
            uploadId: p.uploadId,
            progress: take.blob.size ? p.uploadedBytes / take.blob.size : p.doneChunks / chunkCount,
          }),
      })
        .then((p) => set({ status: 'done', progress: 1, result: p.result, uploadId: p.uploadId }))
        .catch((err) => {
          if (err instanceof UploadAbortedError) set({ status: 'paused' });
          else if (err instanceof ChunkUploadError) {
            set({
              status: 'failed',
              error: err.message,
              doneChunks: err.progress.doneChunks,
              uploadedBytes: err.progress.uploadedBytes,
              uploadId: err.progress.uploadId,
            });
          } else set({ status: 'failed', error: err instanceof Error ? err.message : String(err) });
        })
        .finally(() => {
          if (alive()) controllers.current.delete(take.id);
        });
    },
    [chunkSize, patch],
  );

  const pause = useCallback((takeId: string) => controllers.current.get(takeId)?.abort(), []);

  const forget = useCallback((takeId: string) => {
    const ctrl = controllers.current.get(takeId);
    controllers.current.delete(takeId);
    ctrl?.abort();
    setUploads((all) => {
      const next = { ...all };
      delete next[takeId];
      stateRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    const map = controllers.current;
    return () => map.forEach((c) => c.abort());
  }, []);

  return { uploads, upload, pause, forget };
}
