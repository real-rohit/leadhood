import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { STUDIO_OPS, type StudioVideoModel } from '../studio.types.js';
import {
  estimateModelUsd,
  findModelSpec,
  publicModels,
  VIDEO_PROVIDER_LABELS,
} from './price-table.js';
import { makeClipTempDir } from './video-provider.http.js';
import type {
  StudioVideoPollResult,
  StudioVideoProvider,
  StudioVideoReferenceImage,
  StudioVideoStartRequest,
  StudioVideoStartResult,
} from './video-provider.interface.js';
import { prepareVideoRequest } from './video-provider.util.js';
import type { VeoMode } from './veo-modes.util.js';

/**
 * Google Veo through AiCoreService (org Gemini key). AiCoreService owns the network calls, the
 * spend pre-flight and the usage row, so `logsOwnUsage` is true: the caller must not log a Veo
 * clip a second time. The job id is the Gemini operation name.
 */
@Injectable()
export class VeoVideoProvider implements StudioVideoProvider {
  readonly id = 'veo' as const;
  readonly label = VIDEO_PROVIDER_LABELS.veo;
  readonly logsOwnUsage = true;
  readonly picker = {
    costKind: 'credits' as const,
    speed: 'medium' as const,
    needs: ['gemini_key'],
    description:
      'Google Veo 3.1 on the Gemini API: real video with sound, charged in AI credits.',
  };

  constructor(
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
  ) {}

  models(): StudioVideoModel[] {
    return publicModels(this.id);
  }

  /** Veo runs on the org's Gemini key: available when that key can be used. */
  async isAvailable(orgId: string): Promise<boolean> {
    // The public "is a Gemini API key usable for this org" check of AiCoreService.
    return this.ai.canUseMultimodalEmbedding(orgId);
  }

  estimateUsd(modelId: string, seconds: number): number {
    const spec = findModelSpec(this.id, modelId);
    // AiCoreService logs the clip with its own Veo price: quote the same number.
    return spec
      ? this.ai.estimateVeoCostUsd(seconds, spec.id)
      : estimateModelUsd(spec, seconds);
  }

  /** The System Console price (what credits are charged at). */
  quoteUsd(modelId: string, seconds: number, mode?: VeoMode): Promise<number> {
    const spec = findModelSpec(this.id, modelId);
    return this.ai.veoClipCostUsd(seconds, spec?.id ?? modelId, mode ?? 'text');
  }

  async unavailableReason(orgId: string): Promise<string | null> {
    return (await this.isAvailable(orgId))
      ? null
      : 'No Gemini API key can be used for this organization (Settings → AI).';
  }

  async start(
    orgId: string,
    req: StudioVideoStartRequest,
  ): Promise<StudioVideoStartResult> {
    const prepared = prepareVideoRequest(this.id, req);
    const toRef = (r: StudioVideoReferenceImage | undefined) =>
      r ? ('url' in r ? r.url : { data: r.data, mimeType: r.mime }) : null;
    const veo = req.veo;
    const ref =
      prepared.useImage || veo?.mode === 'frames'
        ? req.referenceImage
        : undefined;
    const started = await this.ai.startVeoClip(orgId, prepared.prompt, {
      model: prepared.spec.id,
      aspect: prepared.aspect,
      seconds: prepared.seconds,
      referenceImage: toRef(ref),
      operationType: STUDIO_OPS.aiVideo,
      mode: veo?.mode ?? 'text',
      referenceImages: (veo?.referenceImages ?? [])
        .map(toRef)
        .filter((r): r is NonNullable<typeof r> => !!r),
      lastFrame: toRef(veo?.lastFrame),
      extendVideoUri: veo?.extendVideoUri ?? null,
    });
    return { jobId: started.operationName, dryRun: started.dryRun };
  }

  async poll(
    orgId: string,
    modelId: string,
    jobId: string,
  ): Promise<StudioVideoPollResult> {
    const result = await this.ai.pollVeoClip(orgId, jobId, {
      operationType: STUDIO_OPS.aiVideo,
      model: findModelSpec(this.id, modelId)?.id,
    });
    if (!result.done) return { done: false };
    if (result.error || !result.video?.length) {
      return {
        done: true,
        error: result.error || 'Veo finished without a clip',
        costUsd: result.costUsd ?? 0,
      };
    }
    // One shape for every provider: the clip goes to a temp file and the buffer is let go.
    const dir = await makeClipTempDir();
    const file = path.join(dir, 'clip.mp4');
    try {
      await fsp.writeFile(file, result.video);
    } catch (err) {
      await fsp
        .rm(dir, { recursive: true, force: true })
        .catch(() => undefined);
      throw err;
    }
    return {
      done: true,
      video: { path: file },
      mime: result.mime || 'video/mp4',
      costUsd: result.costUsd ?? 0,
      ...(result.videoUri ? { videoUri: result.videoUri } : {}),
    };
  }
}
