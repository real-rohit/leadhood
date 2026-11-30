import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { findModelSpec } from './price-table.js';
import { KeyedVideoProvider } from './keyed-video-provider.base.js';
import { providerJson } from './video-provider.http.js';
import type {
  StudioVideoPollResult,
  StudioVideoProvider,
  StudioVideoStartRequest,
  StudioVideoStartResult,
} from './video-provider.interface.js';
import {
  buildReplicateInput,
  decodeJobId,
  encodeJobId,
  isRemoteId,
  isReplicateModel,
  modelEndpoint,
  prepareVideoRequest,
  providerErrorText,
  replicateJobState,
} from './video-provider.util.js';

const REPLICATE_API = 'https://api.replicate.com/v1';

/**
 * Replicate (aggregator) through its predictions API: POST models/{owner}/{name}/predictions
 * starts a job, GET predictions/{id} follows it and carries the clip link in `output`. The key
 * goes only to api.replicate.com.
 */
@Injectable()
export class ReplicateVideoProvider
  extends KeyedVideoProvider
  implements StudioVideoProvider
{
  readonly id = 'replicate' as const;

  constructor(
    @Inject(forwardRef(() => AiCoreService))
    protected readonly ai: AiCoreService,
  ) {
    super();
  }

  private headers(key: string): Record<string, string> {
    return { Authorization: `Bearer ${key}` };
  }

  async start(
    orgId: string,
    req: StudioVideoStartRequest,
  ): Promise<StudioVideoStartResult> {
    const prepared = prepareVideoRequest(this.id, req);
    const model = modelEndpoint(prepared.spec, prepared.useImage);
    if (!isReplicateModel(model)) throw new Error('Unknown Replicate model');
    const input = buildReplicateInput(prepared.spec, {
      prompt: prepared.prompt,
      aspect: prepared.aspect,
      seconds: prepared.seconds,
      imageUrl: this.imageUrl(prepared.useImage, req.referenceImage),
    });
    const key = await this.requireKey(orgId);
    // Never retried: a second POST could start (and bill) a second clip.
    const data = await providerJson(
      'Replicate',
      `${REPLICATE_API}/models/${model}/predictions`,
      {
        method: 'POST',
        headers: this.headers(key),
        body: { input },
        start: true,
      },
    );
    const id = String(data?.id || '');
    if (!isRemoteId(id)) {
      throw new Error(
        'Replicate did not return a job to follow. Check Replicate before trying again.',
      );
    }
    return { jobId: encodeJobId(prepared.seconds, id), dryRun: false };
  }

  async poll(
    orgId: string,
    modelId: string,
    jobId: string,
  ): Promise<StudioVideoPollResult> {
    const { seconds, remoteId } = decodeJobId(jobId);
    if (!isRemoteId(remoteId))
      return { done: true, error: 'Not a Replicate job id' };
    const key = await this.requireKey(orgId);
    let data: any;
    try {
      data = await providerJson(
        'Replicate',
        `${REPLICATE_API}/predictions/${remoteId}`,
        {
          headers: this.headers(key),
        },
      );
    } catch (err) {
      return this.pollFailure(err);
    }
    const state = replicateJobState(data?.status);
    if (state === 'pending') return { done: false };
    if (state === 'failed') {
      return {
        done: true,
        error: providerErrorText(
          data?.error,
          'Replicate could not make the clip',
        ),
      };
    }
    return this.finished(
      data?.output,
      findModelSpec(this.id, modelId),
      seconds,
    );
  }
}
