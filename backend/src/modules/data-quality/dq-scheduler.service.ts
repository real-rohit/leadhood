import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  resolveOrgTimezone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import { DQ_OWN_KINDS } from './contracts.js';
import { DqSettingsService } from './dq-settings.service.js';
import { StructuringService } from './structuring/structuring.service.js';
import { ValueListsService } from './value-lists/value-lists.service.js';

const TICK_MS = 10 * 60_000;
/** Org-local hour of the nightly jobs. */
const NIGHT_HOUR = 2;

/**
 * Nightly S4 jobs, only for orgs that switched them on (both off by default): the structuring job
 * (proposals only) and the resolver for new leads. One run per org per night (Redis key per day).
 * Not registered under DISABLE_BACKGROUND_WORKERS (the module leaves it out), idle under NODE_ENV=test.
 */
@Injectable()
export class DqSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DqSchedulerService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly settings: DqSettingsService,
    private readonly structuring: StructuringService,
    private readonly lists: ValueListsService,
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

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const orgs = new Set([
        ...(await this.settings.orgsWith('structuringJob')),
        ...(await this.settings.orgsWith('resolverNightly')),
      ]);
      for (const orgId of orgs) {
        const [org] = await this.database.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, orgId))
          .limit(1);
        const tz = resolveOrgTimezone(org?.settings as any);
        if (zonedParts(now, tz).hour !== NIGHT_HOUR) continue;
        const claimed = await this.redis
          .setIfNotExists(
            `dq:nightly:${orgId}:${zonedDateKey(now, tz)}`,
            String(process.pid),
            26 * 3600,
          )
          .catch(() => false);
        if (!claimed) continue;
        const s = await this.settings.get(orgId);
        try {
          if (s.resolverNightly)
            for (const kind of DQ_OWN_KINDS)
              await this.lists.resolve(orgId, kind, {
                dryRun: false,
                useModel: s.resolverUseModel,
              });
          if (s.structuringJob)
            await this.structuring.run(orgId, { dryRun: false });
        } catch (e) {
          this.logger.warn(
            `Data health nightly job failed for ${orgId}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
    } catch (e) {
      this.logger.warn(
        `Data health tick failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      this.running = false;
    }
  }
}
