import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  resolveOrgTimezone,
  zonedParts,
} from '../../../shared/utils/org-timezone.util.js';
import { rowsOf } from '../../sales/sales-db.util.js';
import { CreativeLearningRepository } from './creative-learning.repository.js';
import { CreativeLearningService } from './creative-learning.service.js';
import { readCreativeSettings } from './creative-settings.util.js';
import { weekStartOf } from './creative-checks.util.js';

const TICK_MS = 15 * 60_000;
const LOCK_KEY = 'meta:creative-learning:tick';

/**
 * The weekly job (package M3): for orgs that switched it on, on their day and hour, sync the
 * creatives, write the report and this week's proposals. Never runs under
 * DISABLE_BACKGROUND_WORKERS or in tests. Proposals stay open until a person decides; nothing is
 * published.
 */
@Injectable()
export class CreativeLearningScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(CreativeLearningScheduler.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly repo: CreativeLearningRepository,
    private readonly service: CreativeLearningService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    const claimed = await this.redis
      .setIfNotExists(
        LOCK_KEY,
        String(process.pid),
        Math.floor(TICK_MS / 1000) - 30,
      )
      .catch(() => false);
    if (!claimed) return;
    for (const org of await this.repo.weeklyOrgIds().catch(() => [])) {
      try {
        const settings = readCreativeSettings(await this.repo.settingsRaw(org));
        const [o] = rowsOf<any>(
          await this.db.db.execute(
            sql`select settings from organizations where id = ${org}`,
          ),
        );
        const tz = resolveOrgTimezone(o?.settings ?? {});
        const p = zonedParts(now, tz);
        const isoDay = p.weekday === 0 ? 7 : p.weekday;
        if (isoDay !== settings.weeklyDay || p.hour !== settings.weeklyHour)
          continue;
        const last = await this.repo.latestReport(org);
        if (last?.weekStart === weekStartOf(now)) continue;
        await this.service.runReport(
          org,
          { userId: null, role: 'owner', source: 'auto' },
          { now },
        );
      } catch (e) {
        this.logger.warn(
          `creative learning weekly run failed for ${org}: ${(e as Error).message}`,
        );
      }
    }
  }
}
