import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  StudioTranslationProvider,
  TranslationPollResult,
  TranslationStartRequest,
  TranslationStartResult,
} from './translation-provider.port.js';

const MOCK_ID = /^mock-tr-[0-9a-f-]{36}$/;

/**
 * Tests and VIDEO_STUDIO_AI_DRY_RUN: answers at once and sends nothing. The "translated" video
 * is the source video itself (the service copies it), so the whole flow can be checked for free.
 */
@Injectable()
export class MockTranslationProvider implements StudioTranslationProvider {
  readonly id = 'mock' as const;
  readonly lipSync = true;
  /** Polls before it says done (tests set it). */
  pollsUntilDone = 1;
  private readonly seen = new Map<string, number>();

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async languages(): Promise<string[] | null> {
    return null;
  }

  async start(_orgId: string, req: TranslationStartRequest): Promise<TranslationStartResult> {
    if (!req.videoUrl) throw new Error('No video link');
    return { jobId: `mock-tr-${randomUUID()}` };
  }

  async poll(_orgId: string, jobId: string): Promise<TranslationPollResult> {
    if (!MOCK_ID.test(jobId)) return { done: true, error: 'Not a test translation id' };
    const n = (this.seen.get(jobId) ?? 0) + 1;
    this.seen.set(jobId, n);
    if (n < this.pollsUntilDone) return { done: false };
    this.seen.delete(jobId);
    // No file and no link: the service uses the source video as the result.
    return { done: true, costUsd: 0 };
  }
}
