'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StudioRecorder } from '@/components/video-studio/recorder';
import type { ReadyTake, UploadChunkMeta, UploadChunkResult } from '@/components/video-studio/recorder';
import { STUDIO_UPLOAD_PART_BYTES, STUDIO_MAX_TAKE_SECONDS, videoStudioService } from '@/services/video-studio.service';
import type { StudioRecorderProps } from './component-ports';

/** Words per minute the teleprompter scrolls at for speed 1 (the settings' speed is a multiplier). */
const BASE_WPM = 140;

function speechLangFor(language?: string): string {
  if (language === 'hi') return 'hi-IN';
  return 'en-IN';
}

const statusOf = (err: unknown): number | undefined =>
  (err as { response?: { status?: number } } | null)?.response?.status;

/** What the server holds for one recorder take. */
interface TakeSession {
  /** One start per recording: a retried first part waits for the same request. */
  start: Promise<{ uploadId: string; takeId: string }>;
  uploadId?: string;
  takeId?: string;
  /** Every part is on the server; only the finish call is left (or done). */
  partsDone: boolean;
  completed: boolean;
}

/**
 * The vs-web-recorder component wired to the Studio upload API. The recorder sends each kept take
 * in parts of exactly the server's part size, one at a time: the first part starts the take
 * (multipart upload), every part is PUT by number (a re-sent part replaces the old one), and the
 * last one completes it. A take the person removes or re-records is aborted or deleted on the
 * server, and so is an unfinished upload when the step is left. The take id comes back as `assetId`.
 */
export default function RecorderAdapter({ projectId, script, maxTakes, settings, onTakesReady, startSignal, portrait }: StudioRecorderProps) {
  const sessions = useRef(new Map<string, TakeSession>());

  const startFor = useCallback(
    (meta: UploadChunkMeta): TakeSession => {
      const known = sessions.current.get(meta.takeId);
      if (known) return known;
      const session: TakeSession = {
        partsDone: false,
        completed: false,
        start: videoStudioService
          .startTake(projectId, { mimeType: meta.mimeType, totalBytes: meta.totalBytes, device: 'web', checks: {} })
          .then((res) => {
            if (res.partBytes !== STUDIO_UPLOAD_PART_BYTES) {
              // The recorder cuts parts before it starts; a different server size would fail every part.
              void videoStudioService.abortUpload(res.uploadId).catch(() => undefined);
              throw new Error('The server expects a different upload part size. Reload the page and try again.');
            }
            session.uploadId = res.uploadId;
            session.takeId = res.take.id;
            return { uploadId: res.uploadId, takeId: res.take.id };
          }),
      };
      // A failed start (refused, or no answer) may be asked again with a fresh request.
      session.start.catch(() => {
        if (sessions.current.get(meta.takeId) === session && !session.uploadId) sessions.current.delete(meta.takeId);
      });
      sessions.current.set(meta.takeId, session);
      return session;
    },
    [projectId],
  );

  const uploadTake = useCallback(
    async (chunk: Blob, meta: UploadChunkMeta): Promise<UploadChunkResult> => {
      const session = startFor(meta);
      const { uploadId, takeId } = await session.start;
      if (!(meta.isLast && session.partsDone)) {
        await videoStudioService.uploadPart(uploadId, meta.chunkIndex + 1, chunk);
      }
      if (meta.isLast && !session.completed) {
        session.partsDone = true;
        try {
          await videoStudioService.completeUpload(uploadId);
        } catch (err) {
          // The finish reached the server but its answer was lost: "already finished" is success.
          const status = statusOf(err);
          if (status !== 409) throw err;
          const state = await videoStudioService.uploadStatus(uploadId).catch(() => null);
          if (state?.status !== 'completed' && state?.status !== 'completing') throw err;
        }
        session.completed = true;
      }
      return { uploadId, assetId: takeId };
    },
    [startFor],
  );

  /** Drops what the server holds for a recorder take: an open upload is aborted, a finished take deleted. */
  const dropOnServer = useCallback((recorderTakeId: string) => {
    const session = sessions.current.get(recorderTakeId);
    sessions.current.delete(recorderTakeId);
    if (!session) return;
    void session.start
      .then(({ uploadId, takeId }) =>
        session.completed
          ? videoStudioService.deleteTake(takeId)
          : videoStudioService.abortUpload(uploadId),
      )
      .catch(() => undefined);
  }, []);

  // Leaving the step mid-upload: the half-sent takes are aborted so they do not hold a take slot.
  useEffect(() => {
    const map = sessions.current;
    return () => {
      for (const [id, session] of map) if (!session.completed) dropOnServer(id);
    };
  }, [dropOnServer]);

  const done = useCallback(
    (takes: ReadyTake[]) => {
      onTakesReady(
        takes.map((take) => ({ blob: take.blob, mimeType: take.mimeType, durationMs: take.durationMs, checks: {} })),
      );
    },
    [onTakesReady],
  );

  const lines = useMemo(() => script.lines.map((l) => ({ id: l.id, text: l.text })), [script.lines]);
  const tp = settings.teleprompter;

  return (
    <StudioRecorder
      script={lines}
      uploadTake={uploadTake}
      onTakesReady={done}
      onTakeDropped={dropOnServer}
      maxTakes={Math.max(1, maxTakes)}
      startSignal={startSignal}
      portrait={portrait}
      chunkSizeBytes={STUDIO_UPLOAD_PART_BYTES}
      speechLang={speechLangFor(script.language)}
      countdownSeconds={tp.countdown}
      maxTakeSeconds={STUDIO_MAX_TAKE_SECONDS}
      initialPrompter={{
        wpm: Math.round(BASE_WPM * (tp.speed || 1)),
        fontSize: tp.fontSize,
        mirror: tp.mirror,
        voiceFollow: tp.voiceFollow,
        countdown: tp.countdown > 0,
      }}
    />
  );
}
