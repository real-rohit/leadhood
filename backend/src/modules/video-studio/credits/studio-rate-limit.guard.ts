import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RedisService } from '../../../core/redis/redis.service.js';

/** paid: starts that spend credits (AI edit, clips, render, translation). agent: studio agent chat turns. */
export type StudioRateBucket = 'paid' | 'agent' | 'events';

/** Per organization, per window: enough for a busy team, low enough to stop a runaway loop. */
export const STUDIO_RATE_LIMITS: Record<StudioRateBucket, { limit: number; windowSec: number }> = {
  paid: { limit: 30, windowSec: 600 },
  agent: { limit: 60, windowSec: 600 },
  events: { limit: 600, windowSec: 600 },
};

export const STUDIO_RATE_LIMITED =
  'Too many video requests from your team right now. Wait a few minutes and try again.';

const META = 'studio:rate-bucket';
export const StudioRateLimit = (bucket: StudioRateBucket) => SetMetadata(META, bucket);

/** Window key of a bucket (fixed windows: one counter per org per window). */
export function studioRateKey(orgId: string, bucket: StudioRateBucket, nowMs: number): string {
  const w = STUDIO_RATE_LIMITS[bucket].windowSec;
  return `studio:rl:${bucket}:${orgId}:${Math.floor(nowMs / 1000 / w)}`;
}

/**
 * Per-org rate limit of the paid Video Studio endpoints and the studio agent (Redis counter per
 * fixed window). A Redis outage lets the call through (the credit checks still run).
 */
@Injectable()
export class StudioRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(StudioRateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const bucket = this.reflector.get<StudioRateBucket | undefined>(META, ctx.getHandler());
    if (!bucket) return true;
    const orgId = ctx.switchToHttp().getRequest()?.user?.organizationId as string | undefined;
    if (!orgId) return true;
    const { limit, windowSec } = STUDIO_RATE_LIMITS[bucket];
    let count = 0;
    try {
      const client = this.redis.getClient();
      const key = studioRateKey(orgId, bucket, Date.now());
      count = Number(await client.incr(key)) || 0;
      if (count === 1) await client.expire(key, windowSec + 5);
    } catch (err) {
      this.logger.warn(`Studio rate limit not checked: ${(err as Error).message}`);
      return true;
    }
    if (count > limit) {
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: STUDIO_RATE_LIMITED, code: 'STUDIO_RATE_LIMITED' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
