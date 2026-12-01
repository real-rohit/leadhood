/**
 * Facts the "don't disturb" follow-up rules need for one customer (follow-up-fix 2026-10-05):
 * last customer message, last outbound, last time a person on the team messaged or called, and how
 * many AI follow-ups already went out today (org day).
 */
import { Injectable } from '@nestjs/common';
import { notAutoReplySql } from '../ai/utils/auto-reply.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { eq, sql } from 'drizzle-orm';
import { resolveOrgTimezone, zonedDayStart } from '../../shared/utils/org-timezone.util.js';
import type { FollowupContactFacts } from './utils/followup-contact-guard.util.js';

/** Messages a person on the team sent: from the CRM (sentBy = user id) or their own phone (sentByPhone). */
export const AGENT_MESSAGE_SQL = sql`(
  m.sender_type = 'user' AND m.is_internal = false AND m.deleted_at IS NULL AND (
    m.metadata->>'sentBy' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' OR m.metadata ? 'sentByPhone'
  )
)`;

@Injectable()
export class FollowupContactService {
  constructor(private readonly db: DatabaseService) {}

  async facts(
    organizationId: string,
    leadId: string,
    conversationId: string,
    now = new Date(),
  ): Promise<FollowupContactFacts> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = (org?.settings || {}) as Record<string, any>;
    const tz = resolveOrgTimezone(settings);
    const startRaw = String(settings?.businessHours?.start || '10:00');
    const [hh, mm] = startRaw.split(':').map((x) => Number(x));
    const startOffsetMs = ((Number.isFinite(hh) ? hh : 10) * 60 + (Number.isFinite(mm) ? mm : 0)) * 60_000;
    const todayStart = zonedDayStart(now, tz);
    const nextDayStart = new Date(zonedDayStart(now, tz, 1).getTime() + startOffsetMs);

    const rows = (await this.db.db.execute(sql`
      SELECT
        (SELECT max(m.created_at) FROM messages m
          WHERE m.conversation_id = ${conversationId} AND m.sender_type = 'customer'
            AND m.is_internal = false AND m.deleted_at IS NULL
            AND ${notAutoReplySql('m')}) AS last_customer_at,
        (SELECT max(m.created_at) FROM messages m
          WHERE m.conversation_id = ${conversationId} AND m.sender_type = 'user'
            AND m.is_internal = false AND m.deleted_at IS NULL) AS last_outbound_at,
        GREATEST(
          (SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = ${conversationId} AND ${AGENT_MESSAGE_SQL}),
          (SELECT max(a.created_at) FROM lead_activities a WHERE a.lead_id = ${leadId} AND a.type = 'call')
        ) AS last_agent_contact_at,
        (SELECT count(*)::int FROM lead_followups f
          WHERE f.lead_id = ${leadId} AND f.status = 'completed' AND f.type <> 'human_initiated'
            AND f.completed_at >= ${todayStart.toISOString()}::timestamptz) AS sent_today`)) as unknown as Array<{
      last_customer_at: string | Date | null;
      last_outbound_at: string | Date | null;
      last_agent_contact_at: string | Date | null;
      sent_today: number;
    }>;
    const r = rows[0];
    const d = (v: string | Date | null | undefined) => (v ? new Date(v) : null);
    return {
      now,
      lastCustomerAt: d(r?.last_customer_at),
      lastOutboundAt: d(r?.last_outbound_at),
      lastAgentContactAt: d(r?.last_agent_contact_at),
      sentToday: Number(r?.sent_today) || 0,
      nextDayStart,
    };
  }
}
