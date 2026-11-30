import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  resolveOrgTimezone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { EPISODE_BUILDS_PER_TICK, EPISODES_FLAG } from './contracts.js';
import { EpisodeBuilderService } from './episode-builder.service.js';
import { EpisodeSettingsService } from './episode-settings.service.js';
import { MorningListService } from './morning-list.service.js';
import { QuietPrepService } from './quiet-prep.service.js';

const TICK_MS = 60_000;
const LOCK_KEY = 'episodes:v3:tick';
/** Time budget of one tick (the builder continues on the next tick of the same hour). */
const TICK_BUDGET_MS = 45_000;

/**
 * Background thinking for chat brain v3 P7, next to the memory scheduler (same pattern: one replica at
 * a time through a Redis lock, not registered under DISABLE_BACKGROUND_WORKERS, idle under
 * NODE_ENV=test). Only orgs with the episodesV3 module on. Each tick:
 * - quiet chats → QuietPrepService (a few leads, one model call each);
 * - in the org's builder hour → EpisodeBuilderService, a few stretches per tick until nothing is left
 *   or the nightly cap is reached (resumable: the next tick or night continues);
 * - in the org's morning hour, once a day → MorningListService.build.
 * Nothing here sends a message to anyone.
 */
@Injectable()
export class EpisodesSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EpisodesSchedulerService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly settings: EpisodeSettingsService,
    private readonly builder: EpisodeBuilderService,
    private readonly quiet: QuietPrepService,
    private readonly morning: MorningListService,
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

  /** Orgs with the module on (explicit switch; the env var turns it on for every org). */
  async enabledOrgs(): Promise<
    { id: string; settings: Record<string, unknown> }[]
  > {
    const q = this.database.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations);
    const all = process.env.EPISODES_V3
      ? await q
      : await q.where(
          sql`${organizations.settings}->'enabledModules'->>${EPISODES_FLAG} = 'true'`,
        );
    return (all as { id: string; settings: Record<string, unknown> }[]).filter(
      (o) => isModuleOn(o.settings, EPISODES_FLAG),
    );
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    const claimed = await this.redis
      .setIfNotExists(
        LOCK_KEY,
        String(process.pid),
        Math.floor(TICK_MS / 1000) - 5,
      )
      .catch(() => false);
    if (!claimed) return;
    this.running = true;
    const deadline = Date.now() + TICK_BUDGET_MS;
    try {
      for (const org of await this.enabledOrgs()) {
        if (Date.now() > deadline) break;
        await this.forOrg(org, now, deadline);
      }
    } catch (e) {
      this.logger.warn(
        `episodes tick failed: ${e instanceof Error ? e.message : e}`,
      );
    } finally {
      this.running = false;
    }
  }

  async forOrg(
    org: { id: string; settings: Record<string, unknown> },
    now: Date,
    deadline: number,
  ): Promise<void> {
    const s = await this.settings.get(org.id);
    if (!s.moduleOn) return;
    const tz = resolveOrgTimezone(org.settings as any);
    const hour = zonedParts(now, tz).hour;
    const day = zonedDateKey(now, tz);
    try {
      if (s.quietPrepEnabled) {
        const r = await this.quiet.runDue(org.id, now);
        if (r.ran)
          this.logger.log(
            `quiet prep ${org.id}: ${r.ran} chats read, ${r.ready} ready`,
          );
      }
    } catch (e) {
      this.logger.warn(
        `quiet prep failed for ${org.id}: ${e instanceof Error ? e.message : e}`,
      );
    }
    if (s.builderEnabled && hour === s.builderHour) {
      const doneKey = `episodes:v3:built-done:${org.id}:${day}`;
      const countKey = `episodes:v3:built:${org.id}:${day}`;
      const done = await this.redis.get(doneKey).catch(() => null);
      if (!done) {
        const sofar = Number(
          (await this.redis.get(countKey).catch(() => '0')) || 0,
        );
        const left = s.maxEpisodesPerNight - sofar;
        if (left <= 0)
          await this.redis.set(doneKey, '1', 36 * 3600).catch(() => undefined);
        else {
          try {
            const ask = Math.min(EPISODE_BUILDS_PER_TICK, left);
            const r = await this.builder.run(org.id, {
              maxEpisodes: ask,
              now,
              deadline,
            });
            await this.redis
              .set(countKey, String(sofar + r.built), 36 * 3600)
              .catch(() => undefined);
            if (r.built)
              this.logger.log(
                `episodes ${org.id}: built ${r.built}, failed ${r.failed}, $${r.costUsd}`,
              );
            // Nothing left to build tonight (or the spend cap stopped it): stop until tomorrow.
            if (
              r.stoppedBy === 'budget' ||
              (r.stoppedBy === null && r.built < ask)
            )
              await this.redis
                .set(doneKey, '1', 36 * 3600)
                .catch(() => undefined);
          } catch (e) {
            this.logger.warn(
              `episode build failed for ${org.id}: ${e instanceof Error ? e.message : e}`,
            );
          }
        }
      }
    }
    if (
      s.morningListEnabled &&
      hour === s.morningHour &&
      Date.now() < deadline
    ) {
      const first = await this.redis
        .setIfNotExists(`episodes:v3:morning:${org.id}:${day}`, '1', 36 * 3600)
        .catch(() => false);
      if (first) {
        try {
          const r = await this.morning.build(org.id, now);
          this.logger.log(`morning list ${org.id} ${r.date}: ${r.leads} leads`);
        } catch (e) {
          this.logger.warn(
            `morning list failed for ${org.id}: ${e instanceof Error ? e.message : e}`,
          );
        }
      }
    }
  }
}
