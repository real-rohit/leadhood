import { Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  resolveFollowupPolicy,
  type FollowupPolicy,
} from './utils/resolve-followup-policy.util.js';
import { notAutoReplySql } from '../ai/utils/auto-reply.util.js';
import {
  HOT_BUYING_SIGNAL_SCORE,
  followupBucket,
  type FollowupBucket,
} from './utils/followup-bucket.util.js';

/** Buying-signal score from leads.ai_memory; legacy non-numeric values count as 0. */
export const BUYING_SIGNAL_SCORE_SQL = sql.raw(
  `(CASE WHEN (l.ai_memory->>'buying_signals') ~ '^[0-9]+(\\.[0-9]+)?$' THEN (l.ai_memory->>'buying_signals')::numeric ELSE 0 END)`,
);

/**
 * SQL for the follow-up bucket (§10bh) of lead alias `l`, given `lastCustomerAt` (an expression for
 * the customer's latest message time, NULL when they never wrote). Same rules as followupBucket().
 */
export function followupBucketSql(policy: FollowupPolicy, lastCustomerAt: SQL): SQL {
  return sql`(CASE
    WHEN COALESCE(${lastCustomerAt}, l.created_at) < now() - make_interval(days => ${policy.coldAfterDays}) THEN 'cold'
    WHEN ${BUYING_SIGNAL_SCORE_SQL} >= ${HOT_BUYING_SIGNAL_SCORE}
      OR ${lastCustomerAt} >= now() - make_interval(days => ${policy.hotWithinDays}) THEN 'hot'
    ELSE 'warm' END)`;
}

@Injectable()
export class FollowupBucketService {
  constructor(private readonly db: DatabaseService) {}

  async policyFor(organizationId: string): Promise<FollowupPolicy> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveFollowupPolicy(org?.settings as Record<string, unknown>);
  }

  /** The lead's bucket, or null when buckets are switched off for the org. */
  async bucketForLead(organizationId: string, leadId: string): Promise<FollowupBucket | null> {
    const policy = await this.policyFor(organizationId);
    if (!policy.bucketsEnabled) return null;
    const [row] = (await this.db.db.execute(sql`
      SELECT l.created_at AS "leadCreatedAt", ${BUYING_SIGNAL_SCORE_SQL} AS "score",
        (SELECT max(m.created_at) FROM messages m
          WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer'
            AND NOT m.is_internal AND m.deleted_at IS NULL
            AND ${notAutoReplySql('m')}) AS "lastCustomerAt"
      FROM leads l WHERE l.id = ${leadId}
    `)) as any[];
    if (!row) return null;
    return followupBucket(
      { lastCustomerAt: row.lastCustomerAt, leadCreatedAt: row.leadCreatedAt, buyingSignalScore: row.score },
      policy,
    );
  }

  /**
   * Open, silent leads (our message is the last one) per bucket, and scheduled auto follow-ups per
   * bucket — for AI Orchestration → Follow-ups.
   */
  async overview(organizationId: string) {
    const policy = await this.policyFor(organizationId);
    const lastCustomer = sql`lc.created_at`;
    const bucket = followupBucketSql(policy, lastCustomer);
    const rows = (await this.db.db.execute(sql`
      SELECT ${bucket} AS bucket, count(*)::int AS silent,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM lead_followups f
          WHERE f.lead_id = l.id AND f.status = 'scheduled' AND f.type <> 'human_initiated' AND f.campaign_id IS NULL
        ))::int AS scheduled
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN LATERAL (
        SELECT sender_type FROM messages m
        WHERE m.conversation_id = l.conversation_id AND NOT m.is_internal AND m.deleted_at IS NULL
          AND ${notAutoReplySql('m')}
        ORDER BY created_at DESC LIMIT 1
      ) lm ON true
      LEFT JOIN LATERAL (
        SELECT created_at FROM messages m
        WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer'
          AND NOT m.is_internal AND m.deleted_at IS NULL
          AND ${notAutoReplySql('m')}
        ORDER BY created_at DESC LIMIT 1
      ) lc ON true
      WHERE l.organization_id = ${organizationId} AND l.deleted_at IS NULL
        AND c.blocked_at IS NULL
        AND COALESCE(s.kind::text, 'open') NOT IN ('won', 'lost', 'future')
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%future%'
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%nurture%'
        AND (lm.sender_type IS NULL OR lm.sender_type <> 'customer')
      GROUP BY 1
    `)) as Array<{ bucket: FollowupBucket; silent: number; scheduled: number }>;
    const by = (b: FollowupBucket) => rows.find((r) => r.bucket === b) || { silent: 0, scheduled: 0 };
    return {
      enabled: policy.bucketsEnabled,
      hotWithinDays: policy.hotWithinDays,
      coldAfterDays: policy.coldAfterDays,
      hot: { silent: by('hot').silent, scheduled: by('hot').scheduled },
      warm: { silent: by('warm').silent, scheduled: by('warm').scheduled },
      cold: { silent: by('cold').silent, scheduled: by('cold').scheduled },
    };
  }
}
