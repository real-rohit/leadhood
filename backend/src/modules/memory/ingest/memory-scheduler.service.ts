import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/index.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { resolveOrgTimezone, zonedDateKey, zonedParts } from '../../../shared/utils/org-timezone.util.js';
import { isModuleOn } from '../../admin/org-modules.registry.js';
import { AGENT_MEMORY_V2_FLAG } from '../contracts.js';
import { MemoryIngestService } from './memory-ingest.service.js';
import { MemoryReflectService } from './memory-reflect.service.js';
import { MemoryBackfillService } from '../memory-backfill.service.js';
import { BuyerMindService } from '../customer-file/buyer-mind.service.js';

const TICK_MS = 60_000;
const LOCK_KEY = 'memory:v2:tick';
const REFLECT_HOUR = 3;
/** Low concurrency: prod DB has 2 CPUs. */
const RUNS_PER_TICK = 8;

/**
 * Debounced ingest + nightly reflect for memory v2. One replica at a time (Redis lock). Not
 * registered under DISABLE_BACKGROUND_WORKERS (module) and idle under NODE_ENV=test.
 */
@Injectable()
export class MemorySchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MemorySchedulerService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly ingest: MemoryIngestService,
    private readonly reflect: MemoryReflectService,
    private readonly backfill: MemoryBackfillService,
    private readonly buyerMind: BuyerMindService,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    const claimed = await this.redis.setIfNotExists(LOCK_KEY, String(process.pid), Math.floor(TICK_MS / 1000) - 5).catch(() => false);
    if (!claimed) return;
    this.running = true;
    try {
      const due = await this.ingest.due(now, RUNS_PER_TICK);
      for (const c of due) await this.ingest.run(c);
      await this.backfillNext();
      await this.quietChats(now);
      await this.nightly(now);
    } catch (e) {
      this.logger.warn(`memory tick failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.running = false;
    }
  }

  /** Orgs that switched agentMemoryV2 on (explicit true; the module defaults off). */
  async enabledOrgs(): Promise<{ id: string; settings: Record<string, unknown> }[]> {
    const rows = await this.database.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations)
      // On by default: every org that has not switched it off (the registry decides the rest).
      .where(sql`coalesce(${organizations.settings}->'enabledModules'->>${AGENT_MEMORY_V2_FLAG}, '') <> 'false'`);
    return (rows as { id: string; settings: Record<string, unknown> }[]).filter((o) => isModuleOn(o.settings, AGENT_MEMORY_V2_FLAG));
  }

  /**
   * Copy one org's old memory per tick (no AI call) for orgs where memory v2 is on but the copy has
   * not run yet; its live reads start right after. Low and steady on the 2-CPU prod DB.
   */
  async backfillNext(): Promise<string | null> {
    const pending = (await this.enabledOrgs()).filter((o) => {
      const m = (o.settings?.memory ?? {}) as Record<string, unknown>;
      return typeof m.backfilledAt !== 'string';
    });
    let org: { id: string } | undefined;
    for (const o of pending) {
      // One try per org per hour, so an org whose copy keeps failing never blocks the others.
      if (await this.redis.setIfNotExists(`memory:v2:backfill:${o.id}`, '1', 3600).catch(() => false)) {
        org = o;
        break;
      }
    }
    if (!org) return null;
    try {
      const r = await this.backfill.backfillOrg(org.id);
      this.logger.log(`memory backfill ${org.id}: ${JSON.stringify(r)}`);
    } catch (e) {
      this.logger.warn(`memory backfill failed for ${org.id}: ${e instanceof Error ? e.message : e}`);
    }
    return org.id;
  }

  /**
   * Chat brain v3 P5: buyer-mind state for chats that went quiet (one model call per quiet chat,
   * a few per tick), only in orgs that switched the customer file on.
   */
  private async quietChats(now: Date) {
    const orgs = (await this.enabledOrgs()).filter((o) => ((o.settings?.memory ?? {}) as Record<string, unknown>).customerFile === true);
    if (!orgs.length) return;
    const r = await this.buyerMind.runDue(orgs.map((o) => o.id), now);
    if (r.ran) this.logger.log(`buyer mind: ${r.ran} quiet chats read, ${r.updated} updated`);
  }

  private async nightly(now: Date) {
    for (const org of await this.enabledOrgs()) {
      const tz = resolveOrgTimezone(org.settings as any);
      if (zonedParts(now, tz).hour !== REFLECT_HOUR) continue;
      const key = `memory:v2:reflect:${org.id}:${zonedDateKey(now, tz)}`;
      const first = await this.redis.setIfNotExists(key, '1', 36 * 3600).catch(() => false);
      if (!first) continue;
      try {
        const r = await this.reflect.reflectOrg(org.id, now);
        this.logger.log(`memory reflect ${org.id}: ${JSON.stringify(r)}`);
      } catch (e) {
        this.logger.warn(`memory reflect failed for ${org.id}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
}
