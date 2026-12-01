import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { findModelSpec, type StudioVideoModelSpec } from './price-table.js';
import { KeyedVideoProvider } from './keyed-video-provider.base.js';
import { providerJson } from './video-provider.http.js';
import type {
  StudioVideoPollResult,
  StudioVideoProvider,
  StudioVideoStartRequest,
  StudioVideoStartResult,
} from './video-provider.interface.js';
import {
  decodeJobId,
  encodeJobId,
  isRemoteId,
  prepareVideoRequest,
  providerErrorText,
} from './video-provider.util.js';

export const HIGGSFIELD_API = 'https://api.higgsfield.ai';

/**
 * The Authorization header Higgsfield wants: `Key <key id>:<key secret>`. The saved key is the
 * two parts joined with a colon (that is how Higgsfield shows them together); a key saved with a
 * leading "Key " is accepted too.
 */
export function higgsfieldAuth(saved: string): string {
  const key = String(saved ?? '').trim().replace(/^Key\s+/i, '');
  return `Key ${key}`;
}

/** The JSON for one clip: text-to-video, or image-to-video when a reference image is given. */
export function buildHiggsfieldBody(
  spec: Pick<StudioVideoModelSpec, 'input'> | null | undefined,
  input: { prompt: string; aspect: string; seconds: number; imageUrl?: string | null },
): Record<string, unknown> {
  return {
    ...(spec?.input ?? {}),
    prompt: input.prompt,
    aspect_ratio: input.aspect,
    duration: input.seconds,
    ...(input.imageUrl ? { image_url: input.imageUrl } : {}),
  };
}

export type HiggsfieldState = 'pending' | 'done' | 'failed';

/** Higgsfield request status → ours. Unknown words count as still running. */
export function higgsfieldState(raw: unknown): HiggsfieldState {
  const s = String(raw ?? '').toLowerCase();
  if (['completed', 'complete', 'succeeded', 'success', 'done'].includes(s)) return 'done';
  if (['failed', 'error', 'nsfw', 'canceled', 'cancelled', 'rejected', 'expired'].includes(s))
    return 'failed';
  return 'pending';
}

/** The request id of a submit answer (`request_id`, `id`, or the tail of `status_url`). */
export function higgsfieldRequestId(data: any): string {
  const direct = data?.request_id ?? data?.requestId ?? data?.id;
  if (typeof direct === 'string' && direct) return direct;
  const m = /\/requests\/([^/?#]+)/.exec(String(data?.status_url ?? ''));
  return m ? decodeURIComponent(m[1]) : '';
}

/**
 * Higgsfield (api.higgsfield.ai): one API for its own and partner video models (Seedance, Kling
 * and more), paid from the Higgsfield API balance. POST /<model path> starts a request,
 * GET /requests/<id>/status follows it. Key = "KEY_ID:KEY_SECRET": only the Leadhood platform key
 * (Super Admin → AI platform), charged to the org in credits; orgs never save their own.
 * Prices in the price table are estimates: check them in the Higgsfield console before the first run.
 */
@Injectable()
export class HiggsfieldVideoProvider extends KeyedVideoProvider implements StudioVideoProvider {
  readonly id = 'higgsfield' as const;

  constructor(
    @Inject(forwardRef(() => AiCoreService))
    protected readonly ai: AiCoreService,
  ) {
    super();
  }

  async unavailableReason(orgId: string): Promise<string | null> {
    return (await this.isAvailable(orgId))
      ? null
      : 'Higgsfield is not set up on Leadhood yet (platform key, Super Admin → AI platform).';
  }

  private headers(key: string): Record<string, string> {
    return { Authorization: higgsfieldAuth(key), Accept: 'application/json' };
  }

  async start(orgId: string, req: StudioVideoStartRequest): Promise<StudioVideoStartResult> {
    const prepared = prepareVideoRequest(this.id, req);
    const imageUrl = this.imageUrl(prepared.useImage, req.referenceImage);
    const path = imageUrl
      ? (prepared.spec.endpoints?.imageToVideo ?? prepared.spec.id)
      : (prepared.spec.endpoints?.textToVideo ?? prepared.spec.id);
    const key = await this.requireKey(orgId);
    // Never retried: a second POST could start (and bill) a second clip.
    const data = await providerJson('Higgsfield', `${HIGGSFIELD_API}/${path}`, {
      method: 'POST',
      headers: this.headers(key),
      body: buildHiggsfieldBody(prepared.spec, {
        prompt: prepared.prompt,
        aspect: prepared.aspect,
        seconds: prepared.seconds,
        imageUrl,
      }),
      start: true,
    });
    const id = higgsfieldRequestId(data);
    if (!isRemoteId(id)) {
      throw new Error('Higgsfield did not return a request to follow. Check Higgsfield before trying again.');
    }
    return { jobId: encodeJobId(prepared.seconds, id), dryRun: false };
  }

  async poll(orgId: string, modelId: string, jobId: string): Promise<StudioVideoPollResult> {
    const { seconds, remoteId } = decodeJobId(jobId);
    if (!isRemoteId(remoteId)) return { done: true, error: 'Not a Higgsfield request id' };
    const key = await this.requireKey(orgId);
    let data: any;
    try {
      data = await providerJson(
        'Higgsfield',
        `${HIGGSFIELD_API}/requests/${encodeURIComponent(remoteId)}/status`,
        { headers: this.headers(key) },
      );
    } catch (err) {
      return this.pollFailure(err);
    }
    const state = higgsfieldState(data?.status);
    if (state === 'pending') return { done: false };
    if (state === 'failed') {
      return {
        done: true,
        error: providerErrorText(data?.error ?? data?.detail ?? data?.status, 'Higgsfield could not make the clip'),
      };
    }
    return this.finished(data, findModelSpec(this.id, modelId), seconds);
  }
}
