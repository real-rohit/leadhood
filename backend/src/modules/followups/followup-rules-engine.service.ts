import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { orgModuleOn } from '../../shared/utils/org-modules-gate.util.js';
import { FollowupsService } from './followups.service.js';
import {
  OPEN_LEAD_WITH_CHAT,
  OTHER_FOLLOWUP_PLANNED,
  isRunnableTrigger,
  renderRuleTemplate,
  ruleTriggerParts,
} from './utils/followup-rule-trigger.util.js';

/** Most follow-ups one rule schedules per run, and one org per run (a safety valve, not a target). */
export const RULE_FOLLOWUPS_PER_RULE = 25;
export const RULE_FOLLOWUPS_PER_ORG = 60;

type LiveRule = {
  id: string;
  organization_id: string;
  rule_name: string;
  trigger_condition: string;
  trigger_value: unknown;
  delay_hours: number;
  message_template: string | null;
  ai_assisted: boolean;
  live_since: Date | string;
};

type Match = {
  lead_id: string;
  conversation_id: string;
  customer_name: string | null;
  agent_name: string | null;
  product_interest: string | null;
  event_at: Date | string;
};

const rowsOf = <T>(r: unknown): T[] =>
  Array.isArray(r) ? r : ((r as { rows?: T[] })?.rows ?? []);

const WHY: Record<string, string> = {
  no_reply: 'the customer has not answered our last message',
  proposal_sent: 'a proforma was sent and not accepted',
  stage_change: 'the lead moved stage',
  buying_signal: 'the lead shows buying signals',
};

/**
 * Follow-up rules (AI Orchestration → Follow-ups → Rules) turned into real follow-ups. Every 15
 * minutes, for each switched-on rule: open leads whose trigger happened after the rule went live
 * (`live_since`) and at least `delay_hours` ago get one `rule_triggered` follow-up, due now. It is
 * sent by the normal follow-up worker, so every send gate still applies (module off, AI off, stop
 * labels, vendors, auto-reply bots, WhatsApp number follow-ups off, cold bucket, window policy,
 * rate limits, banned words).
 *
 * Never acts on history: an event before `live_since` never fires. One follow-up per lead per event
 * (no_reply: once per silence, again only after the customer writes). Leads whose next touch is
 * already owned by an agent, a campaign or another rule are left alone; the AI's own automatic
 * follow-up is replaced (at most one scheduled follow-up per lead). Caps per rule and per org.
 */
@Injectable()
export class FollowupRulesEngineService {
  private readonly logger = new Logger(FollowupRulesEngineService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followups: FollowupsService,
  ) {}

  async runAll(): Promise<{ scheduled: number }> {
    if (this.config.get<string>('FOLLOWUP_RULES_ENABLED') === 'false')
      return { scheduled: 0 };
    const rules = rowsOf<LiveRule>(
      await this.db.db.execute(sql`
        SELECT id, organization_id, rule_name, trigger_condition, trigger_value, delay_hours,
               message_template, ai_assisted, live_since
        FROM followup_rules
        WHERE is_active = true AND live_since IS NOT NULL
        ORDER BY organization_id, priority DESC, created_at`),
    );
    const byOrg = new Map<string, LiveRule[]>();
    for (const r of rules) {
      if (!isRunnableTrigger(r.trigger_condition)) continue;
      byOrg.set(r.organization_id, [
        ...(byOrg.get(r.organization_id) ?? []),
        r,
      ]);
    }
    let scheduled = 0;
    for (const [orgId, orgRules] of byOrg) {
      try {
        if (!(await orgModuleOn(this.db.db, orgId, 'followups'))) continue;
        scheduled += await this.runOrg(orgId, orgRules);
      } catch (err: any) {
        this.logger.error(
          `Follow-up rules failed for org ${orgId}: ${err.message}`,
        );
      }
    }
    if (scheduled)
      this.logger.log(`Follow-up rules scheduled ${scheduled} follow-up(s)`);
    return { scheduled };
  }

  /** Rules run in priority order; a lead one rule took this run is not taken again by the next. */
  async runOrg(orgId: string, rules: LiveRule[]): Promise<number> {
    let left = RULE_FOLLOWUPS_PER_ORG;
    let made = 0;
    for (const rule of rules) {
      if (left <= 0) break;
      const matches = await this.matches(
        orgId,
        rule,
        Math.min(left, RULE_FOLLOWUPS_PER_RULE),
      );
      for (const m of matches) {
        if (left <= 0) break;
        if (await this.schedule(orgId, rule, m)) {
          made++;
          left--;
        }
      }
    }
    return made;
  }

  /** Leads this rule should follow up now. */
  async matches(
    orgId: string,
    rule: LiveRule,
    limit: number,
  ): Promise<Match[]> {
    const t = ruleTriggerParts(rule.trigger_condition, rule.trigger_value);
    const delay = Math.max(0, Math.min(Number(rule.delay_hours) || 0, 24 * 90));
    const liveSince = new Date(rule.live_since).toISOString();
    return rowsOf<Match>(
      await this.db.db.execute(sql`
        SELECT x.lead_id, x.conversation_id, x.customer_name, x.agent_name, x.product_interest, x.event_at
        FROM (
          SELECT l.id AS lead_id, l.conversation_id, l.name AS customer_name,
            COALESCE((SELECT NULLIF(bp.agent_identity_name, '') FROM business_profiles bp
              WHERE bp.organization_id = l.organization_id LIMIT 1), u.name) AS agent_name,
            (SELECT p.name FROM lead_products lp JOIN products p ON p.id = lp.product_id
              WHERE lp.lead_id = l.id ORDER BY p.name LIMIT 1) AS product_interest,
            ${t.eventAt} AS event_at,
            ${t.answeredSince} AS answered_since
          FROM leads l
          LEFT JOIN lead_stages s ON s.id = l.stage_id
          LEFT JOIN users u ON u.id = l.assigned_user_id
          WHERE l.organization_id = ${orgId} AND ${OPEN_LEAD_WITH_CHAT} AND ${t.extra}
            AND NOT ${OTHER_FOLLOWUP_PLANNED}
        ) x
        WHERE x.event_at IS NOT NULL
          AND x.event_at >= ${liveSince}::timestamptz
          AND x.event_at <= now() - make_interval(hours => ${delay})
          AND NOT EXISTS (
            SELECT 1 FROM lead_followups f
            WHERE f.lead_id = x.lead_id AND f.triggered_by_rule_id = ${rule.id}
              AND f.created_at >= x.answered_since
          )
        ORDER BY x.event_at
        LIMIT ${limit}`),
    );
  }

  private async schedule(
    orgId: string,
    rule: LiveRule,
    m: Match,
  ): Promise<boolean> {
    const template = (rule.message_template || '').trim();
    const planned = template
      ? renderRuleTemplate(template, {
          customerName: m.customer_name,
          agentName: m.agent_name,
          productInterest: m.product_interest,
        })
      : null;
    // A few minutes apart, so one run does not send a burst from one number.
    const dueAt = new Date(
      Date.now() + 60_000 + Math.floor(Math.random() * 10 * 60_000),
    );
    const row = await this.followups.scheduleFollowupWithQueue(orgId, {
      leadId: m.lead_id,
      conversationId: m.conversation_id,
      type: 'rule_triggered',
      subject: `Rule: ${rule.rule_name}`.slice(0, 500),
      // Empty text = the AI writes it at send time (as for its own follow-ups).
      plannedMessage: planned || null,
      aiRationale: `Follow-up rule "${rule.rule_name}": ${WHY[rule.trigger_condition] ?? rule.trigger_condition}${
        Number(rule.delay_hours) ? ` (${rule.delay_hours}h ago)` : ''
      }.`,
      dueAt,
      triggeredByRuleId: rule.id,
    });
    if (row) return true;
    // Refused by a send gate (vendor, won / lost, follow-ups off on the number…): note it as
    // answered so this event is not tried again every run (and does not hold back other leads).
    await this.db.db.execute(sql`
      INSERT INTO lead_followups (organization_id, lead_id, conversation_id, type, status, subject,
        ai_rationale, due_at, outcome, triggered_by_rule_id)
      VALUES (${orgId}, ${m.lead_id}, ${m.conversation_id}, 'rule_triggered', 'cancelled',
        ${`Rule: ${rule.rule_name}`.slice(0, 500)}, 'Follow-up rule matched, but this lead takes no automatic follow-ups.',
        now(), 'rule_skipped', ${rule.id})`);
    return false;
  }
}
