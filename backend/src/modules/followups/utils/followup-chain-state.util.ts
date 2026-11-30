import { sql, type SQL } from 'drizzle-orm';
import type { FollowupPolicy } from './resolve-followup-policy.util.js';

/**
 * Follow-up monitor: why a silent lead has no next follow-up (2026-10-29).
 *
 * The old "Chain Broke" count was every open lead with ≥1 completed follow-up, nothing scheduled
 * and 24h+ of silence. That mixed real breaks with leads the engine stopped on purpose — a lead in
 * Future / Not Interested, a finished ladder (maxAttempts), a lead past the cold bucket, a chat
 * carrying a stop label. On prod it showed 981 "broken" chains, most of them stopped by design, so
 * the number told the owner nothing about what to fix.
 *
 * Now every such lead gets ONE reason. "Stopped" reasons are by design (no action). "Broken"
 * reasons are leads that should still be followed up and are not — each names its fix.
 *
 * The reason is worked out in SQL (chainReasonSql) so the summary card, the lead list, its reason
 * filter and its page count all come from the same rule in one query. When the engine cancelled the
 * lead's latest follow-up it wrote why (lead_followups.outcome) — that is read first, the lead's
 * current state is only the fallback.
 */

/** Stopped by design — the engine is behaving as configured. */
export type ChainStoppedReason =
  | 'closed_stage' // Won / Lost / Not Interested / Future / Nurture
  | 'stop_label' // chat carries one of the org's AI stop labels
  | 'ladder_finished' // followup_count reached the policy's maxAttempts
  | 'cold_bucket' // no customer message for coldAfterDays (buckets on)
  | 'handed_to_agent' // engine gave the lead to a person (agent task / playbook / 24h window escalation)
  | 'not_a_customer' // typed as a vendor / supplier — no sales follow-ups
  | 'bot_only' // the contact has only ever sent WhatsApp Business auto-replies
  | 'campaign_only' // org sends follow-ups only inside campaigns and this one had none / was off
  | 'channel_off' // the chat's channel is not in the follow-up policy's channels
  | 'template_limit' // window closed and the paid-template limit since the last reply is used up (or set to 0)
  | 'personal_number' // window closed, template mode, but the chat runs on a personal (Evolution) number
  | 'blocked'; // chat is blocked

/** Should still be followed up but is not — each one has a fix. */
export type ChainBrokenReason =
  | 'number_followups_off' // the chat's WhatsApp number has auto follow-ups / AI switched off
  | 'window_blocked' // 24h window shut and no template could go out
  | 'unexplained'; // eligible on every rule and still nothing scheduled — engine bug / missed run

export type ChainReason = ChainStoppedReason | ChainBrokenReason;

export const CHAIN_STOPPED_REASONS: ChainStoppedReason[] = [
  'closed_stage',
  'stop_label',
  'ladder_finished',
  'cold_bucket',
  'handed_to_agent',
  'not_a_customer',
  'bot_only',
  'campaign_only',
  'channel_off',
  'template_limit',
  'personal_number',
  'blocked',
];

export const CHAIN_BROKEN_REASONS: ChainBrokenReason[] = [
  'number_followups_off',
  'window_blocked',
  'unexplained',
];

export const CHAIN_REASONS: ChainReason[] = [
  ...CHAIN_STOPPED_REASONS,
  ...CHAIN_BROKEN_REASONS,
];

/**
 * lead_followups.outcome values the follow-up worker writes when it cancels a follow-up, and the
 * reason each one means. Exact matches, except a trailing '%' (prefix). Keep in step with
 * followups.worker.ts / followup-campaigns.service.ts.
 */
export const ENGINE_STOPPED_OUTCOMES: Array<[string, ChainStoppedReason]> = [
  ['ai_stop_label', 'stop_label'],
  ['cold_bucket', 'cold_bucket'],
  ['customer_type_mode', 'not_a_customer'],
  ['only_auto_replies', 'bot_only'],
  ['campaign_only_audience', 'campaign_only'],
  ['campaign_inactive', 'campaign_only'],
  ['customer waiting: agent task', 'handed_to_agent'],
  ['Playbook assigned human', 'handed_to_agent'],
  // sendWindowClosedTemplate() skips — by design, so matched before the broken 'template: %'.
  ['template: template limit reached%', 'template_limit'],
  ['template: template follow-ups set to 0', 'template_limit'],
  ['template: chat is not on a DoubleTick number', 'personal_number'],
];

export const ENGINE_BROKEN_OUTCOMES: Array<[string, ChainBrokenReason]> = [
  ['Instance AI mode is disabled', 'number_followups_off'],
  // waitForCustomer(): the window was shut and no paid template fitted / was allowed.
  ['template: %', 'window_blocked'],
];

/** Column expressions chainReasonSql reads, as SQL in the caller's query. */
export type ChainReasonColumns = {
  stageKind: SQL;
  stageName: SQL;
  /** conversations.labels (jsonb array of strings). */
  labels: SQL;
  followupCount: SQL;
  /** Latest customer message time; NULL = never wrote (lead creation date decides cold). */
  lastCustomerAt: SQL;
  createdAt: SQL;
  /** whatsapp_instances.followups_enabled of the chat's last number; NULL = unknown. */
  followupsEnabled: SQL;
  nurtureDeliveryState: SQL;
  /** Channel of the chat's last message (metadata.channel); NULL = whatsapp, as the scanner does. */
  channel: SQL;
  /** outcome of the lead's latest follow-up when that one was cancelled, else NULL. */
  lastCancelOutcome: SQL;
  blockedAt: SQL;
};

export type ChainPolicy = Pick<
  FollowupPolicy,
  'maxAttempts' | 'bucketsEnabled' | 'coldAfterDays' | 'channels'
>;

const CLOSED_NAME_RE = String.raw`\m(won|lost|not interested|junk|future|nurture)\M`;

function outcomeWhens(col: SQL, pairs: Array<[string, ChainReason]>): SQL[] {
  return pairs.map(([outcome, reason]) =>
    outcome.endsWith('%')
      ? sql`WHEN ${col} LIKE ${outcome} THEN ${reason}`
      : sql`WHEN ${col} = ${outcome} THEN ${reason}`,
  );
}

/**
 * SQL CASE giving the single reason a silent lead with no scheduled follow-up has none. Checked in
 * this order so the most deliberate stop wins (a Lost lead past the cold bucket is "closed_stage");
 * broken reasons come only after every by-design stop is ruled out.
 */
export function chainReasonSql(
  c: ChainReasonColumns,
  policy: ChainPolicy,
  stopLabels: string[],
): SQL {
  const stopLower = stopLabels
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
  const stopLabelWhen = stopLower.length
    ? sql`WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(${c.labels}) = 'array' THEN ${c.labels} ELSE '[]'::jsonb END
        ) lbl(v)
        WHERE lower(trim(lbl.v)) = ANY(${sql.raw(pgTextArray(stopLower))})
      ) THEN 'stop_label'`
    : sql``;
  const coldWhen = policy.bucketsEnabled
    ? sql`WHEN COALESCE(${c.lastCustomerAt}, ${c.createdAt}) < now() - make_interval(days => ${policy.coldAfterDays}) THEN 'cold_bucket'`
    : sql``;
  const channels = policy.channels.length ? policy.channels : ['whatsapp'];

  return sql`(CASE
    WHEN lower(COALESCE(${c.stageKind}, '')) IN ('won', 'lost', 'future')
      OR COALESCE(${c.stageName}, '') ~* ${CLOSED_NAME_RE} THEN 'closed_stage'
    WHEN ${c.blockedAt} IS NOT NULL THEN 'blocked'
    ${sql.join(outcomeWhens(c.lastCancelOutcome, ENGINE_STOPPED_OUTCOMES), sql` `)}
    WHEN ${c.nurtureDeliveryState} = 'human_required' THEN 'handed_to_agent'
    ${stopLabelWhen}
    WHEN COALESCE(${c.followupCount}, 0) >= ${policy.maxAttempts} THEN 'ladder_finished'
    ${coldWhen}
    WHEN NOT (COALESCE(${c.channel}, 'whatsapp') = ANY(${sql.raw(pgTextArray(channels))})) THEN 'channel_off'
    WHEN ${c.followupsEnabled} = false THEN 'number_followups_off'
    ${sql.join(outcomeWhens(c.lastCancelOutcome, ENGINE_BROKEN_OUTCOMES), sql` `)}
    WHEN ${c.nurtureDeliveryState} = 'window_blocked' THEN 'window_blocked'
    ELSE 'unexplained'
  END)`;
}

/** ARRAY['a','b']::text[] literal (drizzle binds a JS array as a record, not text[]). */
function pgTextArray(values: string[]): string {
  return `ARRAY[${values.map((v) => `'${v.replace(/'/g, "''")}'`).join(',')}]::text[]`;
}

export function isBrokenReason(r: string): r is ChainBrokenReason {
  return (CHAIN_BROKEN_REASONS as string[]).includes(r);
}

export function isChainReason(r: unknown): r is ChainReason {
  return typeof r === 'string' && (CHAIN_REASONS as string[]).includes(r);
}

/** Zeroed counters for every reason, so the dashboard always gets every key. */
export function emptyReasonCounts(): {
  stopped: Record<ChainStoppedReason, number>;
  broken: Record<ChainBrokenReason, number>;
} {
  return {
    stopped: Object.fromEntries(
      CHAIN_STOPPED_REASONS.map((r) => [r, 0]),
    ) as Record<ChainStoppedReason, number>,
    broken: Object.fromEntries(
      CHAIN_BROKEN_REASONS.map((r) => [r, 0]),
    ) as Record<ChainBrokenReason, number>,
  };
}
