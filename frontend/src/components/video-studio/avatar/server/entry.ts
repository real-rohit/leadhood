/**
 * Headless render entry. `scripts/build-avatar-render-bundle.mjs` bundles this (with the core and the
 * Canvas 2D renderers) into backend/src/modules/video-studio/avatar/render/avatar-render.bundle.ts;
 * the backend loads it in headless Chromium and pulls JPEG frames one batch at a time for ffmpeg.
 * Same code as the browser preview, so a server render looks exactly like the web one.
 */
import type { Aspect, VisemeKey, WordTiming } from '../core/types';
import { buildPerformance } from '../core/performance';
import { outputSize, type Quality } from '../core/layout';
import { AvatarStage } from '../export/stage';
import { BACKGROUND_PRESETS, type AvatarBackground } from '../renderers/background';
import { StockAvatarRenderer, stockAvatarById } from '../renderers/stock';

export interface ServerRenderSpec {
  aspect: Aspect;
  quality: Quality;
  avatarId: string;
  /** Background preset id, or a photo URL the page may load. */
  backgroundId?: string;
  backgroundUrl?: string;
  durationMs: number;
  words: WordTiming[];
  visemes?: VisemeKey[];
  fps: number;
}

interface RenderApi {
  setup(spec: ServerRenderSpec): Promise<{ width: number; height: number; frames: number; durationMs: number; faceBox: { x: number; y: number; w: number; h: number } }>;
  /** JPEG frames (base64, no data: prefix) from `from` for `count` frames. */
  frames(from: number, count: number, jpegQuality: number): string[];
}

let stage: AvatarStage | null = null;
let canvas: HTMLCanvasElement | null = null;
let fps = 30;

const api: RenderApi = {
  async setup(spec) {
    const size = outputSize(spec.aspect, spec.quality);
    canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    document.body.appendChild(canvas);
    const preset = BACKGROUND_PRESETS.find((b) => b.id === spec.backgroundId) ?? BACKGROUND_PRESETS[0];
    const bg: AvatarBackground = spec.backgroundUrl ? { kind: 'image', url: spec.backgroundUrl } : preset.bg;
    const perf = buildPerformance({ durationMs: spec.durationMs, words: spec.words, visemes: spec.visemes });
    stage = new AvatarStage(canvas, new StockAvatarRenderer(stockAvatarById(spec.avatarId)), bg, spec.aspect, perf);
    await stage.setBackground(bg);
    fps = spec.fps;
    return {
      width: size.width,
      height: size.height,
      frames: Math.ceil((perf.durationMs / 1000) * fps),
      durationMs: perf.durationMs,
      faceBox: stage.faceBox,
    };
  },
  frames(from, count, jpegQuality) {
    if (!stage || !canvas) throw new Error('setup() first');
    const out: string[] = [];
    for (let i = from; i < from + count; i += 1) {
      stage.drawAt((i * 1000) / fps);
      out.push(canvas.toDataURL('image/jpeg', jpegQuality).slice('data:image/jpeg;base64,'.length));
    }
    return out;
  },
};

(globalThis as unknown as { __avatarRender: RenderApi }).__avatarRender = api;
