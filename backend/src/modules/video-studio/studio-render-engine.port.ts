/**
 * Port between the studio and its render engine. The real engine is built on the vs-render branch
 * (`video-studio/render/`: LUT looks, loudnorm, ducking, Ken Burns, transitions, ASS captions,
 * overlays). Until it is merged, `StudioFallbackRenderEngine` (studio-render-fallback.ts) stands in.
 * Plan: docs/video-studio/plan.md §0 Revision 2.
 */
import type { TimelineV1 } from './studio.types.js';

export type StudioRenderQuality = 'preview' | 'final';

export interface StudioRenderEngineInput {
  timeline: TimelineV1;
  /**
   * Downloads one R2 media key of the timeline and returns the local file path (cached for the
   * job; the file keeps the key's extension). Rejects when the file is missing or not allowed.
   */
  resolveMedia(key: string): Promise<string /* local file path */>;
  /** Where the engine writes the MP4 (H.264 + AAC). */
  outPath: string;
  /** preview = 480p, fast; final = 1080p. */
  quality: StudioRenderQuality;
  /** 0..100. */
  onProgress?(pct: number): void;
  /** Scratch folder for this job. The caller deletes it afterwards. */
  workDir: string;
  /** Optional: set when the caller gave up (timeout). An engine may stop early; it may also ignore it. */
  signal?: AbortSignal;
}

export interface StudioRenderEngineResult {
  durationMs: number;
  width: number;
  height: number;
}

export interface StudioRenderEngine {
  render(input: StudioRenderEngineInput): Promise<StudioRenderEngineResult>;
}

/** Nest injection token for the engine (`{ provide: STUDIO_RENDER_ENGINE, useClass: ... }`). */
export const STUDIO_RENDER_ENGINE = Symbol('STUDIO_RENDER_ENGINE');
