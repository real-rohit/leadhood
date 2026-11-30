/**
 * Where the heavy video queues run (ffmpeg / Chromium renders).
 *
 * VIDEO_WORKER_MODE:
 * - `local` (default): this backend runs them, like every other queue
 *   (off under DISABLE_BACKGROUND_WORKERS).
 * - `remote`: the main server. It does not run them; it starts the video worker machine when
 *   a video job is waiting (VideoWorkerLauncherService).
 * - `only`: the video worker machine. It runs only these queues (everything else is off with
 *   DISABLE_BACKGROUND_WORKERS=true), relays its socket events to the main server through Redis
 *   and stops its own machine after VIDEO_WORKER_IDLE_MINUTES with nothing to do.
 */
export type VideoWorkerMode = 'local' | 'remote' | 'only';

export function videoWorkerMode(): VideoWorkerMode {
  const m = process.env.VIDEO_WORKER_MODE?.trim().toLowerCase();
  return m === 'remote' || m === 'only' ? m : 'local';
}

/** Whether this process registers the video queue processors. */
export function runsVideoWorkers(): boolean {
  const mode = videoWorkerMode();
  if (mode === 'only') return true;
  if (mode === 'remote') return false;
  return process.env.DISABLE_BACKGROUND_WORKERS !== 'true';
}

/** The queues the video worker runs (STUDIO_QUEUE, VIDEO_STUDIO_RENDER_QUEUE, videos). */
export const VIDEO_WORKER_QUEUES = [
  'video-studio',
  'video-studio-render',
  'video-render',
] as const;

/** Redis channel the worker publishes socket emits on; the main server re-emits them. */
export const REALTIME_RELAY_CHANNEL = 'realtime:relay';
