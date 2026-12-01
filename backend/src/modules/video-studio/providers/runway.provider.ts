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
  buildRunwayBody,
  decodeJobId,
  encodeJobId,
  isRemoteId,
  prepareVideoRequest,
  providerErrorText,
  runwayJobState,
} from './video-provider.util.js';

const RUNWAY_API = 'https://api.dev.runwayml.com/v1';
const RUNWAY_VERSION = '2024-11-06';
/** Runway takes a data URL of about 5 MB at most; larger reference photos must be a link. */
const RUNWAY_MAX_INLINE_IMAGE_BYTES = 3 * 1024 * 1024;

/**
 * Runway (Gen-4 Turbo) through its tasks API: POST image_to_video starts a task (a reference
 * image is required), GET tasks/{id} follows it and lists the clip link in `output`. The key
 * goes only to api.dev.runwayml.com.
 */
@Injectable()
export class RunwayVideoProvider
  extends KeyedVideoProvider
  implements StudioVideoProvider
{
  readonly id = 'runway' as const;

  constructor(
    @Inject(forwardRef(() => AiCoreService))
    protected readonly ai: AiCoreService,
  ) {
    super();
  }

  private headers(key: string): Record<string, string> {
    return {
      Authorization: `Bearer ${key}`,
      'X-Runway-Version': RUNWAY_VERSION,
    };
  }

  async start(
    orgId: string,
    req: StudioVideoStartRequest,
  ): Promise<StudioVideoStartResult> {
    const prepared = prepareVideoRequest(this.id, req);
    const body = buildRunwayBody(prepared.spec, {
      prompt: prepared.prompt,
      aspect: prepared.aspect,
      seconds: prepared.seconds,
      imageUrl: this.imageUrl(
        prepared.useImage,
        req.referenceImage,
        RUNWAY_MAX_INLINE_IMAGE_BYTES,
      ),
    });
    const key = await this.requireKey(orgId);
    // Never retried: a second POST could start (and bill) a second clip.
    const data = await providerJson('Runway', `${RUNWAY_API}/image_to_video`, {
      method: 'POST',
      headers: this.headers(key),
      body,
      start: true,
    });
    const id = String(data?.id || '');
    if (!isRemoteId(id)) {
      throw new Error(
        'Runway did not return a task to follow. Check Runway before trying again.',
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
      return { done: true, error: 'Not a Runway task id' };
    const key = await this.requireKey(orgId);
    let data: any;
    try {
      data = await providerJson('Runway', `${RUNWAY_API}/tasks/${remoteId}`, {
        headers: this.headers(key),
      });
    } catch (err) {
      return this.pollFailure(err);
    }
    const state = runwayJobState(data?.status);
    if (state === 'pending') return { done: false };
    if (state === 'failed') {
      return {
        done: true,
        error: providerErrorText(
          data?.failure ?? data?.failureCode,
          'Runway could not make the clip',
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
