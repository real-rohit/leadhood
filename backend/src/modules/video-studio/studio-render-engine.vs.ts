/**
 * The real studio render engine: the vs-render ffmpeg engine (`render/`: LUT looks, loudnorm,
 * ducking, Ken Burns, transitions, ASS captions, overlays) behind the studio's render port.
 *
 * The studio queue already runs one render at a time, so this calls the engine's pure planner
 * and ffmpeg runner directly instead of the engine's own `video-studio-render` queue.
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prebuildAroll } from './render/aroll-prebuild.js';
import { probeMedia, runFfmpeg } from './render/ffmpeg-runner.js';
import { buildRenderPlan, type MediaInfo } from './render/filter-graph.js';
import { renderEmojiStickers } from './render/sticker-art.js';
import {
  parseTimeline,
  timelineMediaKeys,
  type TimelineV1 as EngineTimelineV1,
} from './render/timeline.types.js';
import type {
  StudioRenderEngine,
  StudioRenderEngineInput,
  StudioRenderEngineResult,
} from './studio-render-engine.port.js';
import type { TimelineV1, TimelineOverlay } from './studio.types.js';
import { CaptionsOverlayService } from './captions/captions-overlay.service.js';
import type { CaptionTimeline } from './captions/captions-core.js';

const env = (name: string) => process.env[name]?.trim() || undefined;

/**
 * Studio timeline → the engine's Timeline v1. Both are Timeline v1; this only fills the few
 * spellings older saved timelines used (logo `key` / `corner`, CTA `headline` / `ctaText` /
 * `contactLine`) and drops caption words when another layer draws the captions.
 */
export function toEngineTimeline(
  t: TimelineV1,
  opts: { withoutCaptions?: boolean; animated?: AnimatedLayers } = {},
): EngineTimelineV1 {
  const a = opts.animated;
  const kept = (t.overlays ?? []).filter(
    (o) =>
      !a || (o.kind !== 'text' && !(o.kind === 'lower_third' && a.lowerThirds)),
  );
  const overlays = kept.map((o) => {
    const p = { ...(o.props ?? {}) };
    if (o.kind === 'logo') {
      p.mediaKey ??= p.key;
      p.position ??= p.corner;
    }
    if (o.kind === 'cta') {
      p.title ??= p.headline;
      p.button ??= p.ctaText;
      p.subtitle ??= p.contactLine;
      // The animated overlay draws the card's words; the engine only dims the frame under it.
      if (a?.ctaCard) {
        for (const k of [
          'title',
          'subtitle',
          'button',
          'headline',
          'ctaText',
          'contactLine',
        ])
          delete p[k];
      }
    }
    return { ...o, props: p };
  });
  const raw: Record<string, unknown> = { ...t, overlays };
  if (opts.withoutCaptions) delete raw.captions;
  return parseTimeline(raw);
}

/** What the vs-captions overlay draws instead of the engine (from captions.options.polish). */
export interface AnimatedLayers {
  lowerThirds: boolean;
  ctaCard: boolean;
}

/** The overlay layers of a timeline whose captions are animated; null = plain (ASS) captions. */
export function animatedLayersOf(t: TimelineV1): AnimatedLayers | null {
  const cap = t.captions;
  if (!cap?.words?.length || !cap.options) return null;
  return {
    lowerThirds: cap.options.polish?.lowerThirds !== false,
    ctaCard: cap.options.polish?.ctaCard !== false,
  };
}

/** The part of the timeline the caption overlay draws (captions, lower thirds, CTA, text). */
export function captionOverlayTimeline(
  t: TimelineV1,
  durationMs: number,
): CaptionTimeline {
  return {
    version: 1,
    aspect: t.aspect,
    fps: 30,
    durationMs,
    captions: t.captions,
    overlays: (t.overlays ?? [])
      // Logos, stickers and shapes are drawn by the engine, not the caption overlay.
      .filter(
        (o) => o.kind !== 'logo' && o.kind !== 'sticker' && o.kind !== 'shape',
      )
      .map((o: TimelineOverlay) => {
        const p = { ...(o.props ?? {}) };
        if (o.kind === 'cta') {
          p.title ??= p.headline;
          p.button ??= p.ctaText;
          p.subtitle ??= p.contactLine;
        }
        return { ...o, props: p };
      }),
  } as CaptionTimeline;
}

@Injectable()
export class StudioVsRenderEngine implements StudioRenderEngine {
  private readonly logger = new Logger(StudioVsRenderEngine.name);

  constructor(@Optional() private readonly captions?: CaptionsOverlayService) {}

  /**
   * Animated captions (vs-captions) when the timeline asks for them: the base video without
   * captions, then the transparent caption overlay composited on top (with punch-in zooms and
   * SFX). If the overlay cannot be made (no Chromium, a page error), the engine's ASS captions
   * are burnt in instead, so a render never fails because of the captions.
   */
  async render(
    input: StudioRenderEngineInput,
  ): Promise<StudioRenderEngineResult> {
    const animated = animatedLayersOf(input.timeline);
    if (
      !animated ||
      !this.captions ||
      process.env.STUDIO_ANIMATED_CAPTIONS === 'false'
    )
      return this.renderBase(input);
    try {
      const base = join(input.workDir, 'base.mp4');
      const res = await this.renderBase(
        {
          ...input,
          outPath: base,
          onProgress: (p) => input.onProgress?.(Math.round(p * 0.7)),
        },
        { withoutCaptions: true, animated },
      );
      // A render that timed out stops here instead of starting Chromium.
      input.signal?.throwIfAborted();
      const overlay = await this.captions.renderOverlay(
        captionOverlayTimeline(input.timeline, res.durationMs),
        {
          workDir: input.workDir,
          width: res.width,
          height: res.height,
          onProgress: (p) =>
            input.onProgress?.(70 + Math.round((p <= 1 ? p * 100 : p) * 0.25)),
        },
      );
      input.signal?.throwIfAborted();
      await this.captions.composite(base, overlay, input.outPath, {
        baseHasAudio: true,
      });
      return res;
    } catch (err) {
      if (input.signal?.aborted) throw err;
      this.logger.warn(
        `Animated captions failed, using plain captions: ${(err as Error).message}`,
      );
      return this.renderBase(input);
    }
  }

  private async renderBase(
    input: StudioRenderEngineInput,
    opts: { withoutCaptions?: boolean; animated?: AnimatedLayers } = {},
  ): Promise<StudioRenderEngineResult> {
    const timeline = toEngineTimeline(input.timeline, opts);
    const keys = timelineMediaKeys(timeline);
    const takeKeys = new Set(timeline.aroll.map((c) => c.takeKey));
    const media: Record<string, MediaInfo> = {};
    const warnings: string[] = [];
    for (const [i, key] of keys.entries()) {
      input.signal?.throwIfAborted();
      input.onProgress?.(Math.round((i / Math.max(1, keys.length)) * 10));
      try {
        media[key] = await probeMedia(await input.resolveMedia(key));
      } catch (err) {
        // A missing take cannot be covered; B-roll, music or a logo is left out.
        if (takeKeys.has(key)) throw err;
        warnings.push(`Left out ${key}: ${(err as Error).message}`);
      }
    }

    const options = {
      font: env('VIDEO_STUDIO_FONT'),
      fontsDir: env('VIDEO_STUDIO_FONTS_DIR'),
      x264Preset: env('VIDEO_STUDIO_X264_PRESET'),
      threads: Number(env('VIDEO_STUDIO_FFMPEG_THREADS')) || undefined,
    };
    const deadline =
      Date.now() +
      (Number(env('VIDEO_STUDIO_RENDER_TIMEOUT_MS')) ||
        (input.quality === 'final' ? 45 : 15) * 60 * 1000);
    const left = () => Math.max(1000, deadline - Date.now());

    // A-roll first, one clip at a time, so memory does not grow with the number of clips.
    input.onProgress?.(10);
    const aroll = await prebuildAroll(
      {
        timeline,
        quality: input.quality,
        media,
        output: input.outPath,
        options,
      },
      {
        cwd: input.workDir,
        timeoutMs: left(),
        signal: input.signal,
        onProgress: (f) => input.onProgress?.(Math.round(10 + f * 30)),
      },
    );
    warnings.push(...aroll.warnings);

    const stickerFiles = await renderEmojiStickers(
      timeline,
      input.workDir,
      (m) => warnings.push(m),
    );
    const plan = buildRenderPlan({
      timeline,
      quality: input.quality,
      media,
      output: input.outPath,
      options: { ...options, prebuiltAroll: aroll.path, stickerFiles },
    });
    warnings.push(...plan.warnings);
    for (const asset of plan.assets)
      await writeFile(join(input.workDir, asset.name), asset.content);
    // Focused own pictures / clips: one small ffmpeg each, one after another (bounded memory).
    for (const step of plan.preRenders) {
      await runFfmpeg(step.args, {
        cwd: input.workDir,
        durationMs: step.durationMs,
        timeoutMs: 5 * 60 * 1000,
        signal: input.signal,
      });
    }

    input.onProgress?.(40);
    try {
      await runFfmpeg(plan.args, {
        cwd: input.workDir,
        durationMs: plan.durationMs,
        timeoutMs: left(),
        signal: input.signal,
        onProgress: (f) => input.onProgress?.(Math.round(40 + f * 60)),
      });
    } finally {
      await rm(aroll.path, { force: true }).catch(() => undefined);
    }
    if (warnings.length)
      this.logger.warn(`Studio render warnings: ${warnings.join('; ')}`);
    return {
      durationMs: plan.durationMs,
      width: plan.width,
      height: plan.height,
    };
  }
}
