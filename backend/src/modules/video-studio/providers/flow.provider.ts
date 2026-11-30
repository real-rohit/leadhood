import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type { StudioVideoModel } from '../studio.types.js';
import { StudioFlowService } from '../flow/studio-flow.service.js';
import {
  FLOW_ERROR_TEXT,
  FLOW_JOB_TTL_MS,
  FLOW_LEASE_MS,
  cleanErrorCode,
  flowJobId,
  parseFlowJobId,
} from '../flow/studio-flow.util.js';
import { publicModels, VIDEO_PROVIDER_LABELS } from './price-table.js';
import type {
  StudioVideoPollResult,
  StudioVideoProvider,
  StudioVideoStartRequest,
  StudioVideoStartResult,
} from './video-provider.interface.js';
import { prepareVideoRequest } from './video-provider.util.js';

/**
 * "Google Flow (your Chrome)": the clip is made in Google Flow by the member's own signed-in
 * Chrome (Leadhood Capture 1.10.0+), with their Google AI plan credits. 0 Leadhood credits, nothing
 * against the AI spend caps (usdPerSecond 0 in the price table). start() only adds a job that
 * waits for the person's OK in the Chrome panel; poll() reads the job. The Flow service finishes
 * the B-roll row itself when Chrome reports back, so a clip that waited hours still lands.
 */
@Injectable()
export class FlowVideoProvider implements StudioVideoProvider {
  readonly id = 'flow' as const;
  readonly label = VIDEO_PROVIDER_LABELS.flow;
  /** The OK can take a while, then one job at a time per Chrome. */
  readonly waitsForPersonMs = FLOW_JOB_TTL_MS * 2 + FLOW_LEASE_MS;

  constructor(
    @Inject(forwardRef(() => StudioFlowService))
    private readonly flow: StudioFlowService,
  ) {}

  models(): StudioVideoModel[] {
    return publicModels(this.id);
  }

  /** Flow on for the org and the member has a paired Chrome (1.10.0+). Without a member: any. */
  async isAvailable(orgId: string, userId?: string | null): Promise<boolean> {
    if (userId) return this.flow.availableFor(orgId, userId);
    return (await this.flow.usable(orgId)).usable;
  }

  /** The member's Chrome is online now (the planner prefers Flow then). */
  async isOnline(orgId: string, userId?: string | null): Promise<boolean> {
    return !!userId && this.flow.availableFor(orgId, userId, { online: true });
  }

  estimateUsd(): number {
    return 0;
  }

  async start(orgId: string, req: StudioVideoStartRequest): Promise<StudioVideoStartResult> {
    const prepared = prepareVideoRequest(this.id, req);
    if (!req.requestedBy) {
      throw new Error('Google Flow clips are made in a member\'s own Chrome: the video needs an owner.');
    }
    const job = await this.flow.enqueue(orgId, {
      userId: req.requestedBy,
      projectId: req.projectId ?? null,
      assetId: req.assetId ?? null,
      kind: 'video',
      mode: req.flowMode ?? null,
      model: prepared.spec.id,
      aspect: prepared.aspect,
      seconds: prepared.seconds,
      prompt: prepared.prompt,
      refs: req.referenceKeys ?? [],
    });
    return { jobId: flowJobId(job.id), dryRun: false };
  }

  async poll(orgId: string, _modelId: string, jobId: string): Promise<StudioVideoPollResult> {
    const id = parseFlowJobId(jobId);
    const job = id ? await this.flow.get(orgId, id) : null;
    if (!job) return { done: true, error: 'The Google Flow job is gone.', costUsd: 0 };
    if (job.status === 'done') {
      try {
        const file = await this.flow.resultToTempFile(job);
        return { done: true, video: { path: file }, mime: job.resultMime || 'video/mp4', costUsd: 0 };
      } catch (err) {
        return { done: true, error: String((err as Error)?.message || err).slice(0, 300), costUsd: 0 };
      }
    }
    if (['failed', 'declined', 'cancelled', 'expired'].includes(job.status)) {
      return {
        done: true,
        error: `Google Flow: ${job.error || FLOW_ERROR_TEXT[cleanErrorCode(job.errorCode)]}`.slice(0, 300),
        costUsd: 0,
      };
    }
    return { done: false };
  }
}
