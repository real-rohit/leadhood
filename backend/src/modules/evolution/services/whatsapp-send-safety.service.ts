import { Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  SEND_SAFETY_DEFAULTS,
  SEND_SAFETY_LIMITS,
  cleanSendSafetyPatch,
  resolveSendSafety,
  type WhatsappSendSafetySettings,
} from '../utils/send-safety.util.js';
import {
  RESERVE_SLOT_LUA,
  burstRules,
} from '../utils/send-burst-guard.util.js';

const SETTINGS_CACHE_MS = 60_000;

/**
 * WhatsApp Web (Evolution) send safety: the org setting (deaf-number watchdog + send burst guard)
 * and the burst guard's slot reservation used by the outbound worker.
 */
@Injectable()
export class WhatsappSendSafetyService {
  private readonly logger = new Logger(WhatsappSendSafetyService.name);
  private readonly cache = new Map<
    string,
    { at: number; value: WhatsappSendSafetySettings }
  >();

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  async get(organizationId: string) {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return {
      settings: resolveSendSafety(org?.settings),
      defaults: SEND_SAFETY_DEFAULTS,
      limits: SEND_SAFETY_LIMITS,
    };
  }

  /** Cached for a minute: the outbound worker reads this on every send. */
  async settingsFor(
    organizationId: string | undefined | null,
  ): Promise<WhatsappSendSafetySettings> {
    if (!organizationId) return SEND_SAFETY_DEFAULTS;
    const hit = this.cache.get(organizationId);
    if (hit && Date.now() - hit.at < SETTINGS_CACHE_MS) return hit.value;
    const value =
      (await this.get(organizationId).catch(() => null))?.settings ??
      SEND_SAFETY_DEFAULTS;
    this.cache.set(organizationId, { at: Date.now(), value });
    return value;
  }

  /** Saves only the fields sent; the rest of the saved setting stays. */
  async update(organizationId: string, patch: unknown) {
    const clean = cleanSendSafetyPatch(patch);
    if (Object.keys(clean).length) {
      await this.db.db
        .update(organizations)
        .set({
          settings: sql`jsonb_set(
            coalesce(${organizations.settings}, '{}'::jsonb),
            '{whatsappSendSafety}',
            coalesce(${organizations.settings}->'whatsappSendSafety', '{}'::jsonb) || ${JSON.stringify(clean)}::jsonb,
            true
          )`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, organizationId));
      this.cache.delete(organizationId);
    }
    return this.get(organizationId);
  }

  /**
   * Burst guard for one WhatsApp Web send: reserves the next free slot per number, per chat and
   * per repeated text, and returns how long the send must wait (0 = go now). Never blocks a send:
   * Redis trouble or the guard switched off means 0.
   */
  async reserveSendSlot(input: {
    organizationId?: string | null;
    providerInstanceId: string;
    to: string;
    text?: string | null;
  }): Promise<number> {
    const settings = await this.settingsFor(input.organizationId);
    if (!settings.burstGuard) return 0;
    const rules = burstRules(settings, input);
    const now = Date.now();
    try {
      const args: string[] = [String(now)];
      for (const r of rules) args.push(String(r.intervalMs), String(r.burst));
      const allow = Number(
        await this.redis
          .getClient()
          .eval(
            RESERVE_SLOT_LUA,
            rules.length,
            ...rules.map((r) => r.key),
            ...args,
          ),
      );
      return Number.isFinite(allow) ? Math.max(0, Math.ceil(allow - now)) : 0;
    } catch (err: any) {
      this.logger.warn(
        `Send burst guard skipped for ${input.providerInstanceId}: ${err?.message || err}`,
      );
      return 0;
    }
  }
}
