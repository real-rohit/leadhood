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
  buildFalInput,
  decodeJobId,
  encodeJobId,
  falAppId,
  falJobState,
  isFalPath,
  isRemoteId,
  modelEndpoint,
  prepareVideoRequest,
  providerErrorText,
} from './video-provider.util.js';

const FAL_QUEUE = 'https://queue.fal.run';

/**
 * fal.ai (aggregator: Kling, Luma, Seedance, MiniMax Hailuo, Wan) through its queue API:
 * POST queue.fal.run/{endpoint} starts a job, GET …/requests/{id}/status follows it and
 * GET …/requests/{id} returns the clip link. The key goes only to queue.fal.run.
 */
@Injectable()
export class FalVideoProvider
  extends KeyedVideoProvider
  implements StudioVideoProvider
{
  readonly id = 'fal' as const;

  constructor(
    @Inject(forwardRef(() => AiCoreService))
    protected readonly ai: AiCoreService,
  ) {
    super();
  }

  private headers(key: string): Record<string, string> {
    return { Authorization: `Key ${key}` };
  }

  async start(
    orgId: string,
    req: StudioVideoStartRequest,
  ): Promise<StudioVideoStartResult> {
    const prepared = prepareVideoRequest(this.id, req);
    const endpoint = modelEndpoint(prepared.spec, prepared.useImage);
    if (!isFalPath(endpoint)) throw new Error('Unknown fal.ai model');
    const input = buildFalInput(prepared.spec, {
      prompt: prepared.prompt,
      aspect: prepared.aspect,
      seconds: prepared.seconds,
      imageUrl: this.imageUrl(prepared.useImage, req.referenceImage),
    });
    const key = await this.requireKey(orgId);
    // Never retried: a second POST could start (and bill) a second clip.
    const data = await providerJson('fal.ai', `${FAL_QUEUE}/${endpoint}`, {
      method: 'POST',
      headers: this.headers(key),
      body: input,
      start: true,
    });
    const requestId = String(data?.request_id || '');
    if (!isRemoteId(requestId)) {
      throw new Error(
        'fal.ai did not return a job to follow. Check fal.ai before trying again.',
      );
    }
    return { jobId: encodeJobId(prepared.seconds, requestId), dryRun: false };
  }

  async poll(
    orgId: string,
    modelId: string,
    jobId: string,
  ): Promise<StudioVideoPollResult> {
    const { seconds, remoteId } = decodeJobId(jobId);
    if (!isRemoteId(remoteId))
      return { done: true, error: 'Not a fal.ai job id' };
    const spec = findModelSpec(this.id, modelId);
    // Both endpoints of a model share one app id; an unlisted model falls back to its own id.
    const appId = falAppId(
      spec?.endpoints?.textToVideo ?? spec?.endpoints?.imageToVideo ?? modelId,
    );
    if (!isFalPath(appId)) return { done: true, error: 'Unknown fal.ai model' };
    const key = await this.requireKey(orgId);
    const base = `${FAL_QUEUE}/${appId}/requests/${remoteId}`;

    let status: any;
    try {
      status = await providerJson('fal.ai', `${base}/status`, {
        headers: this.headers(key),
      });
    } catch (err) {
      return this.pollFailure(err);
    }
    const state = falJobState(status?.status);
    if (state === 'pending') return { done: false };
    if (state === 'failed') {
      return {
        done: true,
        error: providerErrorText(status, 'fal.ai could not make the clip'),
      };
    }

    let result: any;
    try {
      result = await providerJson('fal.ai', base, {
        headers: this.headers(key),
      });
    } catch (err) {
      // A job that failed inside the model answers the result call with an error status.
      return this.pollFailure(err);
    }
    return this.finished(result, spec, seconds);
  }
}
