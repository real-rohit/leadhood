import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  CHAIN_REASONS,
  ENGINE_BROKEN_OUTCOMES,
  ENGINE_STOPPED_OUTCOMES,
  chainReasonSql,
  emptyReasonCounts,
  isBrokenReason,
  isChainReason,
  type ChainPolicy,
} from './followup-chain-state.util.js';

const policy: ChainPolicy = {
  maxAttempts: 5,
  bucketsEnabled: true,
  coldAfterDays: 30,
  channels: ['whatsapp', 'instagram'],
};
const stopLabels = ['Type: Junk', "Not in WhatsApp's"];

const COLUMNS = {
  stageKind: sql`stage_kind`,
  stageName: sql`stage_name`,
  labels: sql`labels`,
  followupCount: sql`followup_count`,
  lastCustomerAt: sql`last_customer_at`,
  createdAt: sql`created_at`,
  followupsEnabled: sql`followups_enabled`,
  nurtureDeliveryState: sql`nurture_delivery_state`,
  channel: sql`channel`,
  lastCancelOutcome: sql`last_cancel_outcome`,
  blockedAt: sql`blocked_at`,
};

type Row = {
  stage_kind?: string | null;
  stage_name?: string | null;
  labels?: string[];
  followup_count?: number;
  last_customer_days_ago?: number | null;
  created_days_ago?: number;
  followups_enabled?: boolean | null;
  nurture_delivery_state?: string | null;
  channel?: string | null;
  last_cancel_outcome?: string | null;
  blocked?: boolean;
};

const lit = (v: string | null | undefined) =>
  v === null || v === undefined ? 'NULL' : `'${v.replace(/'/g, "''")}'`;

/** Runs chainReasonSql over the rows in a throwaway Postgres session; returns one reason per row. */
function reasonsFor(
  rows: Row[],
  p: ChainPolicy = policy,
  labels = stopLabels,
): string[] {
  const { sql: text, params } = new PgDialect().sqlToQuery(
    chainReasonSql(COLUMNS, p, labels),
  );
  const inlined = text.replace(/\$(\d+)/g, (_, n) => {
    const v = params[Number(n) - 1];
    return typeof v === 'number' ? String(v) : lit(String(v));
  });
  const values = rows
    .map((r, i) => {
      const d = (days: number | null | undefined) =>
        days === null || days === undefined
          ? 'NULL::timestamptz'
          : `now() - interval '${days} days'`;
      return `(${i}, ${lit(r.stage_kind ?? 'open')}, ${lit(r.stage_name ?? 'New Lead')}, ${lit(
        JSON.stringify(r.labels ?? []),
      )}::jsonb, ${r.followup_count ?? 2}, ${d(
        r.last_customer_days_ago === undefined ? 3 : r.last_customer_days_ago,
      )}, ${d(r.created_days_ago ?? 20)}, ${
        r.followups_enabled === undefined
          ? 'true'
          : r.followups_enabled === null
            ? 'NULL::boolean'
            : r.followups_enabled
      }, ${lit(r.nurture_delivery_state)}, ${lit(r.channel)}, ${lit(r.last_cancel_outcome)}, ${
        r.blocked ? 'now()' : 'NULL::timestamptz'
      })`;
    })
    .join(',\n');
  const query = `SELECT ${inlined} AS reason FROM (VALUES ${values}) t(i, stage_kind, stage_name, labels, followup_count,
    last_customer_at, created_at, followups_enabled, nurture_delivery_state, channel, last_cancel_outcome, blocked_at)
    ORDER BY i;`;
  const out = execFileSync(
    'psql',
    ['-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'],
    {
      input: query,
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
    },
  );
  return out.trim().split('\n');
}

describe('chain reasons', () => {
  it('splits reasons into stopped vs broken', () => {
    expect(isBrokenReason('unexplained')).toBe(true);
    expect(isBrokenReason('cold_bucket')).toBe(false);
    expect(isChainReason('bot_only')).toBe(true);
    expect(isChainReason("x' OR 1=1")).toBe(false);
    const c = emptyReasonCounts();
    expect(Object.keys(c.broken).sort()).toEqual([
      'number_followups_off',
      'unexplained',
      'window_blocked',
    ]);
    expect(Object.keys(c.stopped).length + Object.keys(c.broken).length).toBe(
      CHAIN_REASONS.length,
    );
  });

  it('every engine outcome it maps is still written by the follow-up engine', () => {
    const src = [
      '../workers/followups.worker.ts',
      '../followup-campaigns.service.ts',
      './template-followup.util.ts',
    ]
      .map((f) => readFileSync(join(__dirname, f), 'utf8'))
      .join('\n');
    for (const [outcome] of [
      ...ENGINE_STOPPED_OUTCOMES,
      ...ENGINE_BROKEN_OUTCOMES,
    ]) {
      const literal = outcome.endsWith('%')
        ? outcome.slice(0, -1).trim()
        : outcome;
      // The worker writes `template: ${decision.reason}`; the reason text lives in template-followup.util.
      const found =
        src.includes(literal) ||
        src.includes(literal.replace(/^template: /, ''));
      expect({ outcome, found }).toEqual({ outcome, found: true });
    }
  });
});

const describePg =
  process.env.CRM_LOCAL_PG_TESTS === '1' ? describe : describe.skip;

describePg('chainReasonSql on Postgres', () => {
  it('stopped on purpose: stage, block, stop label, ladder, cold, channel', () => {
    expect(
      reasonsFor([
        { stage_kind: 'future', stage_name: 'Future / Nurture Later' },
        { stage_kind: 'lost', stage_name: 'Not Interested' },
        { stage_name: 'Not Interested' }, // kind still open, named like a closed stage
        { blocked: true },
        { labels: ["not in whatsapp's"] },
        { followup_count: 5 },
        { last_customer_days_ago: 45 },
        { channel: 'messenger' },
      ]),
    ).toEqual([
      'closed_stage',
      'closed_stage',
      'closed_stage',
      'blocked',
      'stop_label',
      'ladder_finished',
      'cold_bucket',
      'channel_off',
    ]);
  });

  it("reads the engine's own cancel reason first", () => {
    expect(
      reasonsFor([
        { last_cancel_outcome: 'customer_type_mode' },
        { last_cancel_outcome: 'only_auto_replies' },
        { last_cancel_outcome: 'campaign_only_audience' },
        { last_cancel_outcome: 'customer waiting: agent task' },
        { nurture_delivery_state: 'human_required' },
        { last_cancel_outcome: 'ai_stop_label' }, // label removed since, still a stop
        { last_cancel_outcome: 'template: no fitting template' },
        { last_cancel_outcome: 'Instance AI mode is disabled' },
        // A deliberate stop beats a broken outcome.
        { last_cancel_outcome: 'template: x', followup_count: 6 },
        // Template skips that are by design are stops, not "24h window".
        {
          last_cancel_outcome:
            'template: template limit reached (4 since last reply)',
        },
        { last_cancel_outcome: 'template: template follow-ups set to 0' },
        {
          last_cancel_outcome: 'template: chat is not on a DoubleTick number',
        },
        {
          last_cancel_outcome:
            'template: no approved template for this follow-up',
        },
      ]),
    ).toEqual([
      'not_a_customer',
      'bot_only',
      'campaign_only',
      'handed_to_agent',
      'handed_to_agent',
      'stop_label',
      'window_blocked',
      'number_followups_off',
      'ladder_finished',
      'template_limit',
      'template_limit',
      'personal_number',
      'window_blocked',
    ]);
  });

  it('broken: should still be followed up', () => {
    expect(
      reasonsFor([
        { followups_enabled: false },
        { nurture_delivery_state: 'window_blocked' },
        {},
        { followups_enabled: null }, // unknown number is not "follow-ups off"
        { stage_kind: 'lost', followups_enabled: false }, // closed stage wins
      ]),
    ).toEqual([
      'number_followups_off',
      'window_blocked',
      'unexplained',
      'unexplained',
      'closed_stage',
    ]);
  });

  it('cold bucket follows the policy', () => {
    expect(
      reasonsFor(
        [
          { last_customer_days_ago: 45 },
          { last_customer_days_ago: null, created_days_ago: 60 },
        ],
        { ...policy, bucketsEnabled: false },
      ),
    ).toEqual(['unexplained', 'unexplained']);
    expect(
      reasonsFor([{ last_customer_days_ago: null, created_days_ago: 60 }]),
    ).toEqual(['cold_bucket']);
    expect(reasonsFor([{ labels: ['Type: Junk'] }], policy, [])).toEqual([
      'unexplained',
    ]);
  });
});
