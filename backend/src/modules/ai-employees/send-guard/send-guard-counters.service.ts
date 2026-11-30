import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { COUNTED_SEND_TOOLS } from './send-guard-recipients.util.js';

/** Two org days: a key outlives its day, never the next one. */
const COUNTER_TTL_SECONDS = 2 * 24 * 3600;
/** The org recipient count is a 24 h SQL count; cache it briefly. */
const ORG_COUNT_TTL_SECONDS = 60;

export type CounterScope =
  | { kind: 'lead'; id: string }
  | { kind: 'vendor'; id: string }
  | { kind: 'actor'; id: string }
  | { kind: 'actor_evolution'; id: string };

export const counterKey = (
  organizationId: string,
  day: string,
  scope: CounterScope,
) => `aie:sg:${organizationId}:${day}:${scope.kind}:${scope.id}`;

/** One key per actor: the employee, else the member and kind (the Agent and a dashboard count apart). */
export function actorCounterId(p: {
  actorKind: string;
  employeeId?: string | null;
  userId?: string | null;
}) {
  if (p.employeeId) return `emp:${p.employeeId}`;
  return `${p.actorKind}:${p.userId ?? 'none'}`;
}

/** Last 10 digits of a phone: the key the org recipient count compares on. */
export function phoneKey(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').replace(/\D/g, '');
  return d.length >= 7 ? d.slice(-10) : null;
}

/**
 * Daily send counters of the customer send guard (D8): 2 per lead, 30 per employee (15 on
 * Evolution numbers), vendor outreach per vendor. Counted in Redis when a send is allowed; when a
 * key is missing (new day, FLUSHALL) an employee's and a lead's counts are recounted from the
 * journal's write rows of send tools, so a Redis loss never resets an employee's cap.
 */
@Injectable()
export class SendGuardCountersService {
  private readonly logger = new Logger(SendGuardCountersService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  async get(
    organizationId: string,
    day: string,
    timeZone: string,
    scope: CounterScope,
  ): Promise<number> {
    const key = counterKey(organizationId, day, scope);
    try {
      const v = await this.redis.get(key);
      if (v !== null) return Number(v) || 0;
    } catch (err: any) {
      this.logger.warn(
        `send counter read failed (${key}): ${err?.message || err}`,
      );
    }
    const n = await this.recount(organizationId, day, timeZone, scope);
    try {
      await this.redis
        .getClient()
        .set(key, String(n), 'EX', COUNTER_TTL_SECONDS, 'NX');
    } catch {
      /* the next read recounts */
    }
    return n;
  }

  /** Count one allowed send on each scope. */
  async add(
    organizationId: string,
    day: string,
    timeZone: string,
    scopes: CounterScope[],
  ): Promise<void> {
    for (const scope of scopes) {
      const key = counterKey(organizationId, day, scope);
      try {
        // Seed a missing key from the journal first, so the INCR does not restart at 1.
        await this.get(organizationId, day, timeZone, scope);
        const client = this.redis.getClient();
        await client.incr(key);
        await client.expire(key, COUNTER_TTL_SECONDS);
      } catch (err: any) {
        this.logger.warn(
          `send counter write failed (${key}): ${err?.message || err}`,
        );
      }
    }
  }

  /** Journal write rows of send tools on this org day (employees only; the Agent has no journal rows). */
  private async recount(
    organizationId: string,
    day: string,
    timeZone: string,
    scope: CounterScope,
  ): Promise<number> {
    if (scope.kind === 'vendor') return 0;
    const tools = sql.join(
      COUNTED_SEND_TOOLS.map((t) => sql`${t}`),
      sql`, `,
    );
    let filter;
    if (scope.kind === 'lead') filter = sql`lead_id = ${scope.id}::uuid`;
    else if (scope.id.startsWith('emp:'))
      filter = sql`employee_id = ${scope.id.slice(4)}::uuid`;
    else return 0;
    const evolutionOnly =
      scope.kind === 'actor_evolution'
        ? sql` AND coalesce(after->>'provider', '') = 'evolution'`
        : sql``;
    try {
      const rows = (await this.database.db.execute(sql`
        SELECT count(*)::int AS n
        FROM ai_employee_journal
        WHERE organization_id = ${organizationId}::uuid
          AND kind = 'write'
          AND tool IN (${tools})
          AND ${filter}
          AND (created_at AT TIME ZONE ${timeZone})::date = ${day}::date
          ${evolutionOnly}
      `)) as unknown as Array<{ n: number }>;
      return Number(rows[0]?.n ?? 0);
    } catch (err: any) {
      this.logger.warn(`send counter recount failed: ${err?.message || err}`);
      return 0;
    }
  }

  /**
   * Unique business-initiated WhatsApp recipients of the whole org in the last 24 h (bot follow-up
   * templates, broadcasts, employees: every template send lands in whatsapp_outbound_template_sends),
   * and which of `phones` are already among them.
   */
  async orgRecipients24h(
    organizationId: string,
    phones: string[],
  ): Promise<{ count: number; counted: string[] }> {
    const cacheKey = `aie:sg:${organizationId}:org-recipients`;
    let count: number | null = null;
    try {
      const v = await this.redis.get(cacheKey);
      if (v !== null) count = Number(v) || 0;
    } catch {
      /* recount */
    }
    try {
      if (count === null) {
        const rows = (await this.database.db.execute(sql`
          SELECT count(DISTINCT right(regexp_replace(customer_phone, '\\D', '', 'g'), 10))::int AS n
          FROM whatsapp_outbound_template_sends
          WHERE organization_id = ${organizationId}::uuid
            AND sent_at > now() - interval '24 hours'
        `)) as unknown as Array<{ n: number }>;
        count = Number(rows[0]?.n ?? 0);
        try {
          await this.redis.set(cacheKey, String(count), ORG_COUNT_TTL_SECONDS);
        } catch {
          /* uncached */
        }
      }
      const keys = [...new Set(phones.filter(Boolean))];
      if (!keys.length) return { count, counted: [] };
      const list = sql.join(
        keys.map((k) => sql`${k}`),
        sql`, `,
      );
      const hit = (await this.database.db.execute(sql`
        SELECT DISTINCT right(regexp_replace(customer_phone, '\\D', '', 'g'), 10) AS k
        FROM whatsapp_outbound_template_sends
        WHERE organization_id = ${organizationId}::uuid
          AND sent_at > now() - interval '24 hours'
          AND right(regexp_replace(customer_phone, '\\D', '', 'g'), 10) IN (${list})
      `)) as unknown as Array<{ k: string }>;
      return { count, counted: hit.map((h) => h.k) };
    } catch (err: any) {
      this.logger.warn(
        `org recipient count failed for ${organizationId}: ${err?.message || err}`,
      );
      // Fail closed for business-initiated sends: an unknown count is treated as full.
      return { count: Number.MAX_SAFE_INTEGER, counted: [] };
    }
  }
}
