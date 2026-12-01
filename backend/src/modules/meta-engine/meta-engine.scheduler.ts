import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service.js';
import { MetaAdsManagerStore } from '../meta-ads-manager/meta-ads-manager.store.js';
import { zonedDateKey, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { MetaEngineRepository } from './meta-engine.repository.js';
import { MetaEngineService } from './meta-engine.service.js';

const TICK_MS = 30 * 60 * 1000;

/**
 * The Meta engine's daily loop: every 30 minutes, for each org whose engine is on (propose or
 * apply), once a day at the org's run hour. Not started under DISABLE_BACKGROUND_WORKERS or in tests.
 */
@Injectable()
export class MetaEngineScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetaEngineScheduler.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repo: MetaEngineRepository,
    private readonly store: MetaAdsManagerStore,
    private readonly engine: MetaEngineService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<number> {
    const claimed = await this.redis.setIfNotExists('meta:engine:tick', String(process.pid), TICK_MS / 1000 - 60).catch(() => false);
    if (!claimed) return 0;
    let ran = 0;
    for (const id of await this.repo.engineOrgIds().catch(() => [] as string[])) {
      try {
        const [org, settings] = await Promise.all([this.store.orgInfo(id), this.engine.settings(id)]);
        if (settings.mode === 'off' || zonedParts(now, org.timezone).hour !== settings.runHour) continue;
        if (!(await this.redis.setIfNotExists(`meta:engine:${id}:${zonedDateKey(now, org.timezone)}`, '1', 36 * 3600).catch(() => false))) continue;
        await this.engine.runDaily(id, now);
        ran++;
      } catch (err) {
        this.logger.warn(`Meta engine tick failed for ${id}: ${(err as Error).message}`);
      }
    }
    return ran;
  }
}
