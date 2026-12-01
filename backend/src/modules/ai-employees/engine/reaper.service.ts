import { Injectable, Logger, Optional } from '@nestjs/common';
import { RedisService } from '../../../core/redis/redis.service.js';
import { ErasureService } from '../erasure/erasure.service.js';
import { HoldsService } from '../holds/holds.service.js';
import { ProbationService } from '../probation/probation.service.js';
import { WakeupsService } from '../wakeups/wakeups.service.js';
import { OwnerDigestService } from '../diary/owner-digest.service.js';
import { PromotionService } from '../promotion/promotion.service.js';
import { RunEngineService } from './run-engine.service.js';

/**
 * The reaper (every 60 s on `ai-employee-reaper`, plan §4 "Holds, caps and recovery"): resumes stale
 * runs (at most twice), re-queues orphans (this is also the rebuild after a deploy), expires holds and
 * resumes their runs, sends half-time reminders, fires due wake-ups, resumes runs whose device came
 * back. Once a day: erasure sweep, probation scores; once a week: the review sample. (The nightly
 * journal chain verify is WS1's JournalVerifyService.)
 */
@Injectable()
export class ReaperService {
  private readonly logger = new Logger(ReaperService.name);

  constructor(
    private readonly engine: RunEngineService,
    private readonly holds: HoldsService,
    private readonly wakeups: WakeupsService,
    private readonly redis: RedisService,
    @Optional() private readonly erasure?: ErasureService,
    @Optional() private readonly probation?: ProbationService,
    @Optional() private readonly promotion?: PromotionService,
    @Optional() private readonly digest?: OwnerDigestService,
  ) {}

  private async once(key: string, ttlSec: number): Promise<boolean> {
    return this.redis.setIfNotExists(key, String(process.pid), ttlSec).catch(() => false);
  }

  async tick(now = new Date()): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    const step = async (name: string, fn: () => Promise<number>) => {
      try {
        out[name] = await fn();
      } catch (err) {
        this.logger.warn(`reaper ${name} failed: ${String(err)}`);
      }
    };
    await step('runs', async () => {
      const r = await this.engine.reapRuns(now);
      return r.resumed + r.failed + r.requeued;
    });
    await step('expiredHolds', async () => {
      const expired = await this.holds.expireDueWithRuns(now);
      for (const h of expired) if (h.runId) await this.engine.resume(h.runId, { holdId: h.id, reason: 'hold_decided' });
      return expired.length;
    });
    await step('reminders', () => this.holds.remindHalfTime(now));
    await step('wakeups', () => this.engine.fireDueWakeups(now));
    await step('staleWakeups', () => this.wakeups.skipStale(now));
    const day = now.toISOString().slice(0, 10);
    if (await this.once(`aiemp:v2:reaper:daily:${day}`, 26 * 3600)) {
      if (this.erasure) await step('erased', () => this.erasure!.sweep());
      if (this.erasure) await step('browserErased', () => this.erasure!.sweepBrowserUsers());
      if (this.erasure) await step('memoryMembersErased', () => this.erasure!.sweepMemoryMembers());
      if (this.probation) await step('probation', () => this.probation!.scoreDue(now));
      if (this.promotion) await step('promotions', () => this.promotion!.scanPromotions());
      if (this.promotion) await step('demotions', () => this.promotion!.scanDemotions());
    }
    // The owner's daily digest: each org after 09:00 its time, once a day.
    if (this.digest) await step('digests', () => this.digest!.sendDue(now));
    const week = `${now.getUTCFullYear()}-w${Math.floor((now.getTime() / 86_400_000 + 3) / 7)}`;
    if (this.probation && now.getUTCDay() === 1 && (await this.once(`aiemp:v2:reaper:weekly:${week}`, 8 * 86_400))) {
      await step('weeklySample', () => this.probation!.weeklySample(now));
    }
    return out;
  }
}
