import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../core/redis/redis.service.js';
import { randomInt } from 'crypto';

/**
 * Follow-up automation only — never use for live inbound AI replies.
 * - `official`: DoubleTick / Instagram / Messenger — no throttle unless the
 *   instance sets custom caps
 * - `evolution`: personal WA / bridge — ban-safe drip (60s / 15/hr / 100/day)
 * - `broadcast`: one-shot Evolution sends — own Redis keys; limits come from
 *   the broadcast channel (window + gap), never follow-up 100/day
 */
export type FollowupSendChannel = 'official' | 'evolution' | 'broadcast';

export type FollowupRateLimitOverrides = {
  minGapSeconds?: number | null;
  maxPerHour?: number | null;
  maxPerDay?: number | null;
};

type ResolvedLimits = {
  minGapSeconds: number;
  maxPerHour: number;
  maxPerDay: number;
};

@Injectable()
export class FollowupRateLimiterService {
  private readonly logger = new Logger(FollowupRateLimiterService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly configService: ConfigService,
  ) {}

  private envDefaults(channel: FollowupSendChannel): ResolvedLimits {
    if (channel === 'evolution') {
      return {
        minGapSeconds:
          this.configService.get<number>('FOLLOWUP_EVOLUTION_MIN_GAP_SECONDS') ??
          60,
        maxPerHour:
          this.configService.get<number>('FOLLOWUP_EVOLUTION_MAX_PER_HOUR') ??
          15,
        maxPerDay:
          this.configService.get<number>('FOLLOWUP_EVOLUTION_MAX_PER_DAY') ??
          100,
      };
    }
    // Official follow-ups and broadcasts: 0 = unlimited unless overrides.
    return {
      minGapSeconds: 0,
      maxPerHour: 0,
      maxPerDay: 0,
    };
  }

  resolveLimits(
    channel: FollowupSendChannel,
    overrides?: FollowupRateLimitOverrides,
  ): ResolvedLimits {
    const env = this.envDefaults(channel);
    return {
      minGapSeconds:
        overrides?.minGapSeconds != null && overrides.minGapSeconds > 0
          ? overrides.minGapSeconds
          : env.minGapSeconds,
      maxPerHour:
        overrides?.maxPerHour != null && overrides.maxPerHour > 0
          ? overrides.maxPerHour
          : env.maxPerHour,
      maxPerDay:
        overrides?.maxPerDay != null && overrides.maxPerDay > 0
          ? overrides.maxPerDay
          : env.maxPerDay,
    };
  }

  private utcStamp(): { hour: string; day: string } {
    const d = new Date();
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    return { hour: `${yyyy}${mm}${dd}${hh}`, day: `${yyyy}${mm}${dd}` };
  }

  private keys(instanceId: string, channel: FollowupSendChannel) {
    const { hour, day } = this.utcStamp();
    return {
      hourKey: `followup:rate:${channel}:${instanceId}:hour:${hour}`,
      dayKey: `followup:rate:${channel}:${instanceId}:day:${day}`,
      lastSentKey: `followup:rate:${channel}:${instanceId}:last_sent_at`,
    };
  }

  private isUnlimited(limits: ResolvedLimits): boolean {
    return (
      limits.minGapSeconds <= 0 &&
      limits.maxPerHour <= 0 &&
      limits.maxPerDay <= 0
    );
  }

  /** Ms until next UTC hour + small jitter (avoids 20–60m random storm). */
  private backoffUntilNextUtcHour(): number {
    const now = Date.now();
    const next = new Date(now);
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(next.getUTCHours() + 1);
    return Math.max(1_000, next.getTime() - now) + randomInt(0, 60_000);
  }

  private backoffUntilNextUtcDay(): number {
    const now = Date.now();
    const next = new Date(now);
    next.setUTCHours(24, 0, 0, 0);
    return Math.max(1_000, next.getTime() - now) + randomInt(0, 60_000);
  }

  /**
   * Send-time gate for scheduled follow-ups / Evolution nurture only.
   * Do not call from inbound AI reply path.
   *
   * Official (DoubleTick / Instagram / Messenger) is unlimited unless the
   * instance sets custom caps. Evolution keeps balanced throttling.
   */
  async checkRateLimit(
    whatsappInstanceId: string,
    channel: FollowupSendChannel = 'official',
    overrides?: FollowupRateLimitOverrides,
  ): Promise<{
    allowed: boolean;
    reason?: 'hour_limit' | 'gap_limit' | 'day_limit';
    backoffMs?: number;
  }> {
    if (!whatsappInstanceId) {
      return { allowed: true };
    }

    const limits = this.resolveLimits(channel, overrides);
    if (this.isUnlimited(limits)) {
      return { allowed: true };
    }

    const { hourKey, dayKey, lastSentKey } = this.keys(
      whatsappInstanceId,
      channel,
    );

    if (limits.maxPerDay > 0) {
      const dayCountStr = await this.redis.get(dayKey);
      const dayCount = dayCountStr ? parseInt(dayCountStr, 10) : 0;
      if (dayCount >= limits.maxPerDay) {
        return {
          allowed: false,
          reason: 'day_limit',
          backoffMs: this.backoffUntilNextUtcDay(),
        };
      }
    }

    if (limits.maxPerHour > 0) {
      const hourCountStr = await this.redis.get(hourKey);
      const hourCount = hourCountStr ? parseInt(hourCountStr, 10) : 0;
      if (hourCount >= limits.maxPerHour) {
        return {
          allowed: false,
          reason: 'hour_limit',
          backoffMs: this.backoffUntilNextUtcHour(),
        };
      }
    }

    if (limits.minGapSeconds > 0) {
      const lastSentStr = await this.redis.get(lastSentKey);
      if (lastSentStr) {
        const elapsedMs = Date.now() - parseInt(lastSentStr, 10);
        const minGapMs = limits.minGapSeconds * 1000;
        if (elapsedMs < minGapMs) {
          const remaining = minGapMs - elapsedMs;
          const backoffMs = remaining + randomInt(0, Math.min(5_000, minGapMs));
          return { allowed: false, reason: 'gap_limit', backoffMs };
        }
      }
    }

    return { allowed: true };
  }

  async peekUsage(
    whatsappInstanceId: string,
    channel: FollowupSendChannel = 'official',
  ): Promise<{ dayCount: number; hourCount: number; lastSentAt: number | null }> {
    if (!whatsappInstanceId) {
      return { dayCount: 0, hourCount: 0, lastSentAt: null };
    }
    const { hourKey, dayKey, lastSentKey } = this.keys(
      whatsappInstanceId,
      channel,
    );
    const [dayCountStr, hourCountStr, lastSentStr] = await Promise.all([
      this.redis.get(dayKey),
      this.redis.get(hourKey),
      this.redis.get(lastSentKey),
    ]);
    return {
      dayCount: dayCountStr ? parseInt(dayCountStr, 10) || 0 : 0,
      hourCount: hourCountStr ? parseInt(hourCountStr, 10) || 0 : 0,
      lastSentAt: lastSentStr ? parseInt(lastSentStr, 10) || null : null,
    };
  }

  async recordSend(
    whatsappInstanceId: string,
    channel: FollowupSendChannel = 'official',
    overrides?: FollowupRateLimitOverrides,
  ): Promise<void> {
    if (!whatsappInstanceId) return;

    const limits = this.resolveLimits(channel, overrides);
    if (this.isUnlimited(limits)) return;

    const { hourKey, dayKey, lastSentKey } = this.keys(
      whatsappInstanceId,
      channel,
    );

    try {
      const client = this.redis.getClient();
      const tx = client.multi();
      tx.incr(hourKey);
      tx.expire(hourKey, 7200);
      tx.incr(dayKey);
      tx.expire(dayKey, 172800);
      tx.set(lastSentKey, Date.now().toString());
      await tx.exec();
    } catch (err: any) {
      this.logger.error(
        `Failed to record ${channel} followup rate stats for ${whatsappInstanceId}: ${err.message}`,
      );
    }
  }
}
