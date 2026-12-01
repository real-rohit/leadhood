import type { AiCoreService } from '../../ai/services/ai-core.service.js';
import type { VideoKeyProvider } from '../../ai/utils/ai-model-settings.util.js';
import type {
  StudioVideoModel,
  StudioVideoProviderId,
} from '../studio.types.js';
import {
  estimateModelUsd,
  findModelSpec,
  publicModels,
  snapModelSeconds,
  VIDEO_PROVIDER_LABELS,
  type StudioVideoModelSpec,
} from './price-table.js';
import {
  downloadClipToTempFile,
  isTransientProviderError,
} from './video-provider.http.js';
import type {
  StudioVideoPollResult,
  StudioVideoReferenceImage,
} from './video-provider.interface.js';
import {
  finishedCostUsd,
  pickVideoUrl,
  referenceImageUrl,
} from './video-provider.util.js';

/**
 * What fal.ai, Replicate and Runway share: a key read through AiCoreService (the one seam for
 * provider keys), models and prices from the price table, and the "finished clip to a temp
 * file" step.
 */
export abstract class KeyedVideoProvider {
  abstract readonly id: StudioVideoProviderId & VideoKeyProvider;
  protected abstract readonly ai: AiCoreService;

  get label(): string {
    return VIDEO_PROVIDER_LABELS[this.id];
  }

  models(): StudioVideoModel[] {
    return publicModels(this.id);
  }

  readonly picker = {
    costKind: 'credits' as const,
    speed: 'medium' as const,
    needs: ['api_key'],
  };

  async isAvailable(orgId: string): Promise<boolean> {
    return !!(await this.ai.getVideoProviderKey(orgId, this.id));
  }

  /** The key is one the org saved itself (Settings → AI), not Leadhood's: 0 credits. */
  async ownKey(orgId: string): Promise<boolean> {
    const info = await this.ai.videoProviderKeyInfo(orgId, this.id);
    return info?.ownKey === true;
  }

  async unavailableReason(orgId: string): Promise<string | null> {
    return (await this.isAvailable(orgId))
      ? null
      : `No ${this.label} API key is saved (Settings → AI).`;
  }

  estimateUsd(modelId: string, seconds: number): number {
    return estimateModelUsd(findModelSpec(this.id, modelId), seconds);
  }

  /**
   * The price credits are charged at: a System Console "vendor:model" override row when there is
   * one, else the price table. finished() charges the clip with this same number.
   */
  async quoteUsd(modelId: string, seconds: number): Promise<number> {
    const spec = findModelSpec(this.id, modelId);
    if (!spec) return 0;
    return this.priceUsd(spec, snapModelSeconds(spec, seconds));
  }

  /** Price of `seconds` of a clip (already snapped / as made). 4 decimals. */
  protected async priceUsd(
    spec: StudioVideoModelSpec,
    seconds: number,
  ): Promise<number> {
    const tableUsd = Math.round(seconds * spec.usdPerSecond * 10_000) / 10_000;
    let usd = tableUsd;
    try {
      usd = await this.ai.mediaQuoteUsd(this.id, spec.id, { seconds }, tableUsd);
    } catch {
      usd = tableUsd; // the System Console read failed: the table price
    }
    return Math.round(usd * 10_000) / 10_000;
  }

  protected async requireKey(orgId: string): Promise<string> {
    const key = await this.ai.getVideoProviderKey(orgId, this.id);
    if (!key) {
      throw new Error(
        `A ${this.label} API key is needed to make this clip (Settings → AI)`,
      );
    }
    return key;
  }

  protected imageUrl(
    useImage: boolean,
    ref: StudioVideoReferenceImage | undefined,
    maxInlineBytes?: number,
  ): string | null {
    return useImage && ref ? referenceImageUrl(ref, maxInlineBytes) : null;
  }

  /** A status call failed: keep polling on a hiccup, end the job on a clear refusal. */
  protected pollFailure(err: unknown): StudioVideoPollResult {
    if (isTransientProviderError(err)) return { done: false };
    return {
      done: true,
      error: String(
        (err as Error)?.message || `${this.label} could not be reached`,
      ).slice(0, 300),
    };
  }

  /** The job is finished: stream its clip to a temp file and state the cost. */
  protected async finished(
    output: unknown,
    spec: StudioVideoModelSpec | null,
    seconds: number | null,
  ): Promise<StudioVideoPollResult> {
    const url = pickVideoUrl(output);
    if (!url)
      return { done: true, error: `${this.label} finished without a clip` };
    // The clip is paid for whether or not it can be saved, so the cost is stated either way.
    // Unknown length: the longest clip (finishedCostUsd), never too little.
    const costUsd = spec
      ? await this.priceUsd(spec, seconds ?? spec.maxSeconds)
      : finishedCostUsd(spec, seconds);
    try {
      const file = await downloadClipToTempFile(url);
      return {
        done: true,
        video: { path: file.path },
        mime: file.mime,
        costUsd,
      };
    } catch (err) {
      if (isTransientProviderError(err)) return { done: false };
      return {
        done: true,
        error:
          `The ${this.label} clip could not be saved: ${(err as Error)?.message || err}`.slice(
            0,
            300,
          ),
        costUsd,
      };
    }
  }
}
