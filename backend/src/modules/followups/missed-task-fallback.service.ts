import { isVendorOrStopLabelled } from '../vendors/vendor-guard.js';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  resolveTeamDataScope,
  type RequestScope,
} from '../../core/auth/rbac/scope.util.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { leads } from '../../core/database/schema/leads.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { whatsappTemplates } from '../../core/database/schema/whatsapp_templates.js';
import {
  followupFallbacks,
  type FollowupFallbackSkipReason,
} from '../../core/database/schema/followup_fallbacks.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  AiStopLabelsService,
  matchStopLabel,
} from '../inbox/ai-stop-labels/ai-stop-labels.service.js';
import { WhatsappTemplateSendService } from '../evolution/services/whatsapp-template-send.service.js';
import { notAutoReplySql } from '../ai/utils/auto-reply.util.js';
import { isOptOutPause } from '../ai/utils/customer-opt-out.util.js';
import {
  resolveOrgTimezone,
  zonedDayStart,
} from '../../shared/utils/org-timezone.util.js';
import {
  resolveFollowupPolicy,
  type FollowupPolicy,
} from './utils/resolve-followup-policy.util.js';
import { isWithinBusinessHours } from './utils/silent-lead.util.js';
import { AGENT_MESSAGE_SQL } from './followup-contact.service.js';
import { isSellMode } from '../ai/services/orchestration-v2/customer-type-mode.util.js';
import { customerTypeModeForLead } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import { LeadKnowledgeService } from './context-v3/lead-knowledge.service.js';
import {
  hasMoneyFigure,
  isHandedOverToTeam,
  templateAsksKnown,
} from './utils/template-known-question.util.js';
import {
  FALLBACK_STOP_LABELS,
  HOT_STAGE_SQL_REGEX,
  NOT_HOT_STAGE_SQL_REGEX,
  isClosedStage,
  isFallbackOptOutText,
  isIndianNumber,
  localHour,
  looksLikeNotOnWhatsapp,
  looksLikeWalletProblem,
  pickFallbackTemplate,
  withinCustomerHours,
} from './utils/missed-task-fallback.util.js';

/** Org settings key: the org-local day the 7 pm summary last went out. */
const SUMMARY_SENT_KEY = 'missedTaskFallbackSummaryDate';
/** Hours a fallback runs in when the org has no business hours set (10:00–19:30, Mon–Sat). */
const DEFAULT_FALLBACK_HOURS = {
  start: '10:00',
  end: '19:30',
  days: [1, 2, 3, 4, 5, 6],
};
/** Overdue tasks looked at per run — the daily cap is the real limit. */
const CANDIDATES_PER_RUN = 400;
/** Sent fallbacks are watched this long for delivery status and a customer reply. */
const WATCH_DAYS = 14;

/** Lead task with no agent work and no customer reply since it was opened. */
type Candidate = {
  taskId: string;
  taskCreatedAt: string | Date;
  leadId: string;
  leadName: string | null;
  agentUserId: string;
  conversationId: string;
  customerPhone: string;
  labels: unknown;
  aiPauseReason: string | null;
  stageName: string | null;
  stageKind: string | null;
};

export type ListFollowupFallbacksFilter = {
  from?: string;
  to?: string;
  agentId?: string;
  /** sent | skipped | replied | failed */
  status?: string;
  limit?: number;
};

/**
 * Missed task → DoubleTick fallback (PRD 2026-10-25). Every 30 minutes, in business hours:
 * a lead task overdue by `fallbackAfterHours` with no agent message / call / note and no customer
 * reply since it opened gets ONE approved Utility template from the org's DoubleTick number, into
 * the customer's chat. Max `fallbackMaxPerDay` per org (hot stages first), one per phone per
 * `fallbackRepeatDays`. Personal (Evolution) numbers never send it; team alerts are in-app only.
 * Every sent task, and every task skipped for good (stop label, closed stage, vendor, opt-out,
 * agent acted), is a row in followup_fallbacks; "no template yet" / "number contacted recently"
 * write no row and are tried again on later runs.
 */
@Injectable()
export class MissedTaskFallbackService {
  private readonly logger = new Logger(MissedTaskFallbackService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly aiStopLabels?: AiStopLabelsService,
    @Optional()
    @Inject(forwardRef(() => WhatsappTemplateSendService))
    private readonly templateSender?: WhatsappTemplateSendService,
    @Optional() private readonly leadKnowledge?: LeadKnowledgeService,
  ) {}

  async runAll(now: Date = new Date()): Promise<void> {
    const orgs = await this.db.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations);
    for (const org of orgs) {
      const settings = (org.settings as Record<string, unknown>) || {};
      if (!resolveFollowupPolicy(settings).missedTaskFallbackEnabled) continue;
      try {
        await this.runOrg(org.id, settings, now);
      } catch (err: any) {
        this.logger.error(
          `Missed-task fallback failed for org ${org.id}: ${err.message}`,
        );
      }
    }
  }

  async runOrg(
    orgId: string,
    settings: Record<string, unknown>,
    now: Date = new Date(),
  ): Promise<{ sent: number; skipped: number }> {
    const policy = resolveFollowupPolicy(settings);
    // Bookkeeping must never stop today's sends.
    try {
      await this.syncOutcomes(orgId, now);
    } catch (err: any) {
      this.logger.error(
        `Missed-task fallback sync failed for org ${orgId}: ${err.message}`,
      );
    }
    try {
      await this.maybeSendDailySummary(orgId, settings, now);
    } catch (err: any) {
      this.logger.error(
        `Missed-task fallback summary failed for org ${orgId}: ${err.message}`,
      );
    }

    const hours = (settings as any)?.businessHours?.start
      ? settings
      : {
          ...settings,
          businessHours: {
            ...DEFAULT_FALLBACK_HOURS,
            timezone: (settings as any)?.businessHours?.timezone,
          },
        };
    if (!isWithinBusinessHours(hours, now)) return { sent: 0, skipped: 0 };
    if (!this.templateSender) {
      this.logger.warn(
        'Missed-task fallback: template sending is not available in this process',
      );
      return { sent: 0, skipped: 0 };
    }

    const instance = await this.fallbackInstance(orgId, policy);
    if (!instance) {
      this.logger.warn(
        `Missed-task fallback: org ${orgId} has no connected DoubleTick number`,
      );
      return { sent: 0, skipped: 0 };
    }

    const tz = resolveOrgTimezone(settings as Record<string, any>);
    const [{ sentToday }] = (await this.db.db
      .select({ sentToday: sql<number>`count(*)::int` })
      .from(followupFallbacks)
      .where(
        and(
          eq(followupFallbacks.organizationId, orgId),
          gte(followupFallbacks.sentAt, zonedDayStart(now, tz)),
        ),
      )) as Array<{ sentToday: number }>;
    let room = policy.fallbackMaxPerDay - Number(sentToday || 0);
    if (room <= 0) return { sent: 0, skipped: 0 };

    const candidates = await this.findCandidates(orgId, policy, now);
    if (!candidates.length) return { sent: 0, skipped: 0 };

    const stopLabels = [
      ...FALLBACK_STOP_LABELS,
      ...((await this.aiStopLabels?.get(orgId)) || []),
    ];
    const templates = await this.db.db
      .select({
        id: whatsappTemplates.id,
        name: whatsappTemplates.name,
        category: whatsappTemplates.category,
        status: whatsappTemplates.status,
        bodyText: whatsappTemplates.bodyText,
      })
      .from(whatsappTemplates)
      .where(
        and(
          eq(whatsappTemplates.organizationId, orgId),
          eq(whatsappTemplates.whatsappInstanceId, instance.id),
        ),
      );
    const phonesThisRun = new Set<string>();
    let sent = 0;
    let skipped = 0;
    /** Not sent this run but tried again later (no row): no template yet, number contacted recently. */
    const waiting: Record<string, number> = {};

    for (const c of candidates) {
      if (room <= 0) break;
      const phone = c.customerPhone;
      const skip = async (
        reason: FollowupFallbackSkipReason,
        detail?: string,
      ) => {
        skipped++;
        await this.record(orgId, c, instance.id, {
          skippedReason: reason,
          detail,
        });
      };

      if (isClosedStage(c.stageKind, c.stageName)) {
        await skip('closed_stage', c.stageName || undefined);
        continue;
      }
      // Vendors / suppliers (collect / ignore customer types) never get a sales template.
      const typeMode = await customerTypeModeForLead(this.db, orgId, c.leadId);
      if (!isSellMode(typeMode)) {
        await skip('customer_type', String(typeMode));
        continue;
      }
      const vendorGuard = await isVendorOrStopLabelled(this.db, orgId, {
        leadId: c.leadId,
        conversationId: c.conversationId,
      });
      if (vendorGuard.vendor) {
        await skip('customer_type', vendorGuard.reason || 'vendor');
        continue;
      }
      const stopLabel = matchStopLabel(c.labels, stopLabels);
      if (stopLabel) {
        await skip('stop_label', stopLabel);
        continue;
      }
      if (
        isOptOutPause(c.aiPauseReason) ||
        (await this.customerOptedOut(c.conversationId))
      ) {
        await skip('opted_out');
        continue;
      }
      if (
        phonesThisRun.has(phone) ||
        (await this.recentlyContacted(
          orgId,
          c.conversationId,
          phone,
          policy,
          now,
        ))
      ) {
        // Tried again once the repeat window has passed.
        waiting.repeat_window = (waiting.repeat_window || 0) + 1;
        continue;
      }
      const indian = isIndianNumber(phone);
      // International: their daytime only — try again on a later run, no row.
      if (!indian && !withinCustomerHours(phone, now, tz)) continue;

      // F4: the chat is with the team (AI paused + open hand-over task) → no automatic template.
      if (
        !policy.followupsOnHandedOverChats &&
        (await isHandedOverToTeam(this.db.db, orgId, c.conversationId).catch(() => false))
      ) {
        await skip('handed_over');
        continue;
      }
      // F4: no template that asks what the customer already told us (use, quantity, city, product),
      // nor a first question once the requirement is known or a rate was quoted; the next one fits.
      const known = await this.knownForTemplates(orgId, c.leadId, c.conversationId);
      const interest = await this.interestText(c.leadId);
      const excluded = await this.sentTemplateNames(c.conversationId);
      const knownSkips: string[] = [];
      let pick = pickFallbackTemplate({
        templates,
        ...interest,
        sentTemplateNames: excluded,
        isIndianNumber: indian,
        defaultTemplateId: policy.fallbackDefaultTemplateId,
      });
      while (pick.template && known) {
        const reason = templateAsksKnown({ text: (pick.template as any).bodyText || '', ...known });
        if (!reason) break;
        knownSkips.push(`${pick.template.name}: ${reason}`);
        excluded.push(pick.template.name);
        pick = pickFallbackTemplate({
          templates,
          ...interest,
          sentTemplateNames: excluded,
          isIndianNumber: indian,
          // The default asked a known question: no other default stands in for it.
          defaultTemplateId: null,
        });
        if (pick.template && pick.kind === 'default') {
          const again = templateAsksKnown({ text: (pick.template as any).bodyText || '', ...known });
          if (again) {
            knownSkips.push(`${pick.template.name}: ${again}`);
            pick = { template: null, reason: 'asks_known' };
          }
        }
      }
      if (!pick.template && knownSkips.length) {
        await skip('asks_known', knownSkips.join('; ').slice(0, 480));
        continue;
      }
      if (!pick.template) {
        // Tried again on later runs (e.g. once the default template is approved).
        waiting.no_template = (waiting.no_template || 0) + 1;
        continue;
      }
      // The agent may have acted since the candidate query — check right before sending.
      if (
        await this.agentActedSince(
          c.leadId,
          c.conversationId,
          new Date(c.taskCreatedAt),
        )
      ) {
        await skip('agent_acted');
        continue;
      }

      const fallbackId = await this.record(orgId, c, instance.id, {
        templateId: pick.template.id,
        templateName: pick.template.name,
      });
      // Another run already took this task.
      if (!fallbackId) continue;
      try {
        const result = await this.templateSender.send({
          organizationId: orgId,
          userId: 'system',
          conversationId: c.conversationId,
          templateId: pick.template.id,
          isFollowup: true,
          decisionTrace: {
            intent: 'MISSED_TASK_FALLBACK',
            intentConfidence: 1,
            rulesUsed: [],
            toolsCalled: ['missed_task_fallback'],
            whatsappTemplate: {
              id: pick.template.id,
              name: pick.template.name,
            },
            escalationReason: `Agent task overdue ${policy.fallbackAfterHours}h+ with no activity`,
          },
          extraMetadata: {
            autoFallback: {
              reason: 'task_missed',
              taskId: c.taskId,
              fallbackId,
            },
          },
        });
        const messageId = (result.message as any)?.id || null;
        const sentAt = new Date();
        await this.db.db
          .update(followupFallbacks)
          .set({ messageId, sentAt, deliveryStatus: 'queued' })
          .where(eq(followupFallbacks.id, fallbackId));
        await this.db.db
          .update(tasks)
          .set({
            metadata: sql`COALESCE(${tasks.metadata}, '{}'::jsonb) || ${JSON.stringify(
              {
                fallbackSentAt: sentAt.toISOString(),
                fallbackId,
                fallbackTemplateName: pick.template.name,
              },
            )}::jsonb`,
            updatedAt: sentAt,
          })
          .where(eq(tasks.id, c.taskId));
        phonesThisRun.add(phone);
        room--;
        sent++;
        await this.notifySafe(
          orgId,
          c.agentUserId,
          'Task missed — DoubleTick follow-up sent',
          `You missed the task for ${c.leadName || 'a lead'}, so a DoubleTick follow-up was sent (${pick.template.name}).`,
          {
            leadId: c.leadId,
            taskId: c.taskId,
            conversationId: c.conversationId,
            event: 'missed_task_fallback',
          },
        );
      } catch (err: any) {
        const message = String(err?.message || err).slice(0, 480);
        await this.db.db
          .update(followupFallbacks)
          .set({ skippedReason: 'send_failed', detail: message })
          .where(eq(followupFallbacks.id, fallbackId));
        skipped++;
        if (looksLikeWalletProblem(message)) {
          // Wallet / account problem: every further send would fail the same way today.
          await this.notifyOwners(
            orgId,
            'DoubleTick follow-ups stopped',
            `Missed-task fallback could not send: ${message}. Please check the DoubleTick wallet / account.`,
            { event: 'missed_task_fallback_error' },
          );
          break;
        }
      }
    }
    if (Object.keys(waiting).length) {
      this.logger.log(
        `Org ${orgId}: missed-task fallback waiting ${JSON.stringify(waiting)}`,
      );
    }
    if (sent || skipped) {
      this.logger.log(
        `Org ${orgId}: missed-task fallback sent ${sent}, skipped ${skipped}`,
      );
    }
    return { sent, skipped };
  }

  /** The official template number (DoubleTick or WhatsApp Cloud API) to send from: the configured one if connected, else the org's first connected one. */
  private async fallbackInstance(orgId: string, policy: FollowupPolicy) {
    const rows = await this.db.db
      .select({
        id: whatsappInstances.id,
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, orgId),
          inArray(whatsappInstances.provider, ['doubletick', 'meta_cloud']),
          eq(whatsappInstances.status, 'CONNECTED'),
        ),
      )
      .orderBy(whatsappInstances.createdAt);
    const usable = rows.filter((r) => r.providerInstanceId);
    return ((policy.fallbackInstanceId &&
      usable.find((r) => r.id === policy.fallbackInstanceId)) ||
      (policy.fallbackInstanceId ? null : usable[0]) ||
      null) as { id: string; providerInstanceId: string } | null;
  }

  /**
   * One overdue open lead task per lead (the oldest), hot stages first. "Overdue" = due (or, with
   * no due date, opened) more than fallbackAfterHours ago; since it opened no agent message, call
   * or note and no customer reply; no fallback row for it yet.
   */
  private async findCandidates(
    orgId: string,
    policy: FollowupPolicy,
    now: Date,
  ): Promise<Candidate[]> {
    const cutoff = new Date(
      now.getTime() - policy.fallbackAfterHours * 3600_000,
    ).toISOString();
    // The chat must currently run on a WhatsApp number of this org: a personal (Evolution) one for
    // personal_only, any for all_chats. Instagram / Messenger threads (customer_phone = a page-scoped
    // id) and chats we never wrote from a number (imports, IndiaMART) never qualify. After a fallback
    // the chat moves to DoubleTick on purpose (follow-ups continue there with approved templates).
    const providers =
      policy.fallbackScope === 'all_chats'
        ? ['evolution', 'doubletick', 'meta_cloud']
        : ['evolution'];
    const scopeSql = sql`EXISTS (
      SELECT 1 FROM whatsapp_instances wi
      WHERE wi.organization_id = ${orgId}
        AND wi.provider IN (${sql.join(
          providers.map((p) => sql`${p}`),
          sql`, `,
        )})
        AND wi.provider_instance_id = (
          SELECT pm.metadata->>'providerInstanceId' FROM messages pm
          WHERE pm.conversation_id = c.id AND pm.deleted_at IS NULL
            AND COALESCE(pm.metadata->>'providerInstanceId', '') <> ''
          ORDER BY pm.created_at DESC LIMIT 1
        )
    )`;
    const rows = await this.db.db.execute(sql`
      SELECT * FROM (
        SELECT DISTINCT ON (l.id)
               t.id AS "taskId", t.created_at AS "taskCreatedAt", t.assigned_to_id AS "agentUserId",
               l.id AS "leadId", l.name AS "leadName",
               c.id AS "conversationId", c.customer_phone AS "customerPhone", c.labels AS "labels",
               c.ai_pause_reason AS "aiPauseReason",
               s.name AS "stageName", s.kind::text AS "stageKind",
               COALESCE(t.due_at, t.created_at) AS "dueAt",
               (lower(COALESCE(s.name, '')) ~ ${HOT_STAGE_SQL_REGEX}
                 AND lower(COALESCE(s.name, '')) !~ ${NOT_HOT_STAGE_SQL_REGEX}) AS "hot"
        FROM tasks t
        JOIN leads l ON l.id = t.lead_id
        JOIN conversations c ON c.id = l.conversation_id
        LEFT JOIN lead_stages s ON s.id = l.stage_id
        WHERE t.organization_id = ${orgId}
          AND t.deleted_at IS NULL
          AND t.work_kind = 'lead'
          AND t.status IN ('todo', 'in_progress')
          AND t.assigned_to_id IS NOT NULL
          AND COALESCE(t.due_at, t.created_at) < ${cutoff}::timestamptz
          AND l.deleted_at IS NULL
          AND c.deleted_at IS NULL AND c.blocked_at IS NULL
          AND c.customer_phone ~ '^\\+?[0-9]{8,15}$'
          AND NOT EXISTS (SELECT 1 FROM followup_fallbacks f WHERE f.task_id = t.id)
          AND NOT EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = c.id AND m.created_at > t.created_at AND ${AGENT_MESSAGE_SQL}
          )
          AND NOT EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = c.id AND m.sender_type = 'customer' AND m.created_at > t.created_at
              AND NOT m.is_internal AND m.deleted_at IS NULL AND ${notAutoReplySql('m')}
          )
          AND NOT EXISTS (
            SELECT 1 FROM lead_activities a
            WHERE a.lead_id = l.id AND a.created_at > t.created_at AND a.performed_by_id IS NOT NULL
              AND a.type IN ('call', 'note', 'note_added', 'undo')
          )
          AND NOT EXISTS (
            SELECT 1 FROM agent_phone_call_events e WHERE e.lead_id = l.id AND e.created_at > t.created_at
          )
          AND ${scopeSql}
        ORDER BY l.id, COALESCE(t.due_at, t.created_at) ASC
      ) x
      -- Hot stages first (before the LIMIT), oldest first inside each group.
      ORDER BY x."hot" DESC, x."dueAt" ASC
      LIMIT ${CANDIDATES_PER_RUN}
    `);
    return rows as unknown as Candidate[];
  }

  private async customerOptedOut(conversationId: string): Promise<boolean> {
    const rows = (await this.db.db.execute(sql`
      SELECT m.content FROM messages m
      WHERE m.conversation_id = ${conversationId} AND m.sender_type = 'customer'
        AND NOT m.is_internal AND m.deleted_at IS NULL AND length(m.content) < 200
      ORDER BY m.created_at DESC LIMIT 50
    `)) as unknown as Array<{ content: string }>;
    return rows.some((r) => isFallbackOptOutText(r.content));
  }

  /** A fallback to this phone, or any paid template in this chat, within fallbackRepeatDays. */
  private async recentlyContacted(
    orgId: string,
    conversationId: string,
    phone: string,
    policy: FollowupPolicy,
    now: Date,
  ): Promise<boolean> {
    const since = new Date(
      now.getTime() - policy.fallbackRepeatDays * 86400_000,
    ).toISOString();
    const rows = (await this.db.db.execute(sql`
      SELECT 1 FROM followup_fallbacks f
      WHERE f.organization_id = ${orgId} AND f.customer_phone = ${phone}
        AND f.sent_at >= ${since}::timestamptz AND f.skipped_reason IS NULL
      UNION ALL
      SELECT 1 FROM messages m
      WHERE m.conversation_id = ${conversationId} AND m.deleted_at IS NULL
        AND m.metadata ? 'templateName' AND m.created_at >= ${since}::timestamptz
      LIMIT 1
    `)) as unknown as unknown[];
    return rows.length > 0;
  }

  private async agentActedSince(
    leadId: string,
    conversationId: string,
    since: Date,
  ): Promise<boolean> {
    const at = since.toISOString();
    const rows = (await this.db.db.execute(sql`
      SELECT 1 FROM messages m
      WHERE m.conversation_id = ${conversationId} AND m.created_at > ${at}::timestamptz
        AND (${AGENT_MESSAGE_SQL} OR (m.sender_type = 'customer' AND NOT m.is_internal AND m.deleted_at IS NULL))
      UNION ALL
      SELECT 1 FROM lead_activities a
      WHERE a.lead_id = ${leadId} AND a.created_at > ${at}::timestamptz AND a.performed_by_id IS NOT NULL
        AND a.type IN ('call', 'note', 'note_added', 'undo')
      UNION ALL
      SELECT 1 FROM agent_phone_call_events e WHERE e.lead_id = ${leadId} AND e.created_at > ${at}::timestamptz
      LIMIT 1
    `)) as unknown as unknown[];
    return rows.length > 0;
  }

  /** Templates this chat already had (any time) — the same visit template is not sent twice. */
  /** F4: what the lead already told us (P14 lead knowledge, no AI) and whether a rate was quoted. */
  private async knownForTemplates(orgId: string, leadId: string, conversationId: string) {
    const k = await this.leadKnowledge?.load(orgId, leadId, conversationId).catch(() => null);
    if (!k) return null;
    return {
      known: k.known,
      vocab: k.vocab,
      rateQuoted: k.chat.some((m: { role: string; text: string }) => m.role !== 'customer' && hasMoneyFigure(m.text)),
    };
  }

  private async sentTemplateNames(conversationId: string): Promise<string[]> {
    const rows = (await this.db.db.execute(sql`
      SELECT DISTINCT m.metadata->>'templateName' AS name FROM messages m
      WHERE m.conversation_id = ${conversationId} AND m.metadata ? 'templateName' AND m.deleted_at IS NULL
    `)) as unknown as Array<{ name: string | null }>;
    return rows.map((r) => r.name || '').filter(Boolean);
  }

  /**
   * The lead's category + colour words: its linked products (category, name, colour) first, then
   * what the AI extracted from the chat (material / category / colour facts).
   */
  private async interestText(
    leadId: string,
  ): Promise<{ categoryText: string; colourText: string }> {
    const products = (await this.db.db.execute(sql`
      SELECT pc.name AS category, p.name AS product,
             COALESCE(p.metadata->>'colour', p.metadata->>'color', '') AS colour
      FROM lead_products lp
      JOIN products p ON p.id = lp.product_id
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      WHERE lp.lead_id = ${leadId}
      ORDER BY lp.created_at DESC LIMIT 5
    `)) as unknown as Array<{
      category: string | null;
      product: string | null;
      colour: string | null;
    }>;
    const [state] = (await this.db.db.execute(sql`
      SELECT ls.facts, ls.extracted_data AS "extractedData" FROM lead_states ls WHERE ls.lead_id = ${leadId} LIMIT 1
    `)) as unknown as Array<{ facts: unknown; extractedData: unknown }>;
    const profileWords: string[] = [];
    for (const src of [state?.facts, state?.extractedData]) {
      if (!src || typeof src !== 'object') continue;
      for (const [key, value] of Object.entries(
        src as Record<string, unknown>,
      )) {
        if (!/categor|colou?r|material|stone|product|marble|granite/i.test(key))
          continue;
        const v =
          typeof value === 'object' && value && 'value' in (value as any)
            ? (value as any).value
            : value;
        if (typeof v === 'string' || Array.isArray(v))
          profileWords.push(String(v));
      }
    }
    const productCategories = products
      .map((p) => `${p.category || ''} ${p.product || ''}`)
      .join(' ');
    return {
      categoryText: productCategories.trim() || profileWords.join(' '),
      colourText: [
        ...products.map((p) => `${p.colour || ''} ${p.product || ''}`),
        ...profileWords,
      ].join(' '),
    };
  }

  private async record(
    orgId: string,
    c: Candidate,
    instanceId: string,
    values: Partial<typeof followupFallbacks.$inferInsert>,
  ): Promise<string | null> {
    // ON CONFLICT: the unique (task_id) index — another run already has a row for this task.
    const [row] = await this.db.db
      .insert(followupFallbacks)
      .values({
        organizationId: orgId,
        leadId: c.leadId,
        taskId: c.taskId,
        agentUserId: c.agentUserId,
        sourceConversationId: c.conversationId,
        doubletickInstanceId: instanceId,
        customerPhone: c.customerPhone,
        ...values,
      })
      .onConflictDoNothing()
      .returning({ id: followupFallbacks.id });
    return row?.id ?? null;
  }

  /**
   * Mirror delivery status from the sent message; a failed send becomes `send_failed` (a number not
   * on WhatsApp → the agent is told to label it Invalid Number, no retry). A customer reply after
   * the template → `customerRepliedAt` + a task for the lead's agent.
   */
  async syncOutcomes(orgId: string, now: Date = new Date()): Promise<void> {
    const since = new Date(now.getTime() - WATCH_DAYS * 86400_000);
    const open = (await this.db.db.execute(sql`
      SELECT f.id, f.lead_id AS "leadId", f.task_id AS "taskId", f.agent_user_id AS "agentUserId",
             f.source_conversation_id AS "conversationId", f.sent_at AS "sentAt",
             f.delivery_status AS "deliveryStatus", f.template_name AS "templateName",
             m.metadata->>'deliveryStatus' AS "messageStatus", m.metadata->>'deliveryError' AS "messageError",
             l.name AS "leadName", l.assigned_user_id AS "leadOwnerId",
             (SELECT min(cm.created_at) FROM messages cm
               WHERE cm.conversation_id = f.source_conversation_id AND cm.sender_type = 'customer'
                 AND NOT cm.is_internal AND cm.deleted_at IS NULL AND cm.created_at > f.sent_at
                 AND ${notAutoReplySql('cm')}) AS "repliedAt"
      FROM followup_fallbacks f
      JOIN leads l ON l.id = f.lead_id
      LEFT JOIN messages m ON m.id = f.message_id
      WHERE f.organization_id = ${orgId} AND f.sent_at >= ${since.toISOString()}::timestamptz
        AND f.skipped_reason IS NULL AND f.customer_replied_at IS NULL
    `)) as unknown as Array<{
      id: string;
      leadId: string;
      taskId: string | null;
      agentUserId: string | null;
      conversationId: string | null;
      sentAt: string | Date;
      deliveryStatus: string | null;
      templateName: string | null;
      messageStatus: string | null;
      messageError: string | null;
      leadName: string | null;
      leadOwnerId: string | null;
      repliedAt: string | Date | null;
    }>;

    let walletAlerted = false;
    for (const f of open) {
      const status = (f.messageStatus || '').toLowerCase();
      if (status === 'failed') {
        await this.db.db
          .update(followupFallbacks)
          .set({
            deliveryStatus: 'failed',
            skippedReason: 'send_failed',
            detail: (f.messageError || 'delivery failed').slice(0, 480),
          })
          .where(eq(followupFallbacks.id, f.id));
        if (looksLikeNotOnWhatsapp(f.messageError) && f.agentUserId) {
          await this.notifySafe(
            orgId,
            f.agentUserId,
            'Number not on WhatsApp',
            `${f.leadName || 'Lead'}: the DoubleTick follow-up was not delivered — the number does not appear to be on WhatsApp. Please add the "Invalid Number" label.`,
            {
              leadId: f.leadId,
              conversationId: f.conversationId,
              event: 'missed_task_fallback_invalid_number',
            },
          );
        } else if (looksLikeWalletProblem(f.messageError) && !walletAlerted) {
          walletAlerted = true;
          await this.notifyOwners(
            orgId,
            'DoubleTick follow-up failed',
            `${f.leadName || 'Lead'}: ${f.messageError}. Please check the DoubleTick wallet / account.`,
            { event: 'missed_task_fallback_error' },
          );
        }
        continue;
      }
      if (status && status !== f.deliveryStatus) {
        await this.db.db
          .update(followupFallbacks)
          .set({ deliveryStatus: status.slice(0, 20) })
          .where(eq(followupFallbacks.id, f.id));
      }
      if (!f.repliedAt) continue;

      const agent = f.leadOwnerId || f.agentUserId;
      if (!agent) {
        await this.db.db
          .update(followupFallbacks)
          .set({ customerRepliedAt: new Date(f.repliedAt) })
          .where(eq(followupFallbacks.id, f.id));
        continue;
      }
      // The lead already has open work for its agent (the missed task, or a reply task opened by the
      // inbox) — raise it to high and tell them instead of adding a second task. Silent-lead tasks
      // close themselves on the reply, so those leads get the new task.
      const [openTask] = await this.db.db
        .select({ id: tasks.id })
        .from(tasks)
        .where(
          and(
            eq(tasks.leadId, f.leadId),
            eq(tasks.assignedToId, agent),
            inArray(tasks.status, ['todo', 'in_progress']),
            isNull(tasks.deletedAt),
          ),
        )
        .limit(1);
      if (openTask) {
        await this.db.db
          .update(tasks)
          .set({
            priority: 'high',
            metadata: sql`COALESCE(${tasks.metadata}, '{}'::jsonb) || ${JSON.stringify(
              {
                fallbackCustomerRepliedAt: new Date(f.repliedAt).toISOString(),
              },
            )}::jsonb`,
            updatedAt: now,
          })
          .where(eq(tasks.id, openTask.id));
      }
      const [task] = openTask
        ? [openTask]
        : await this.db.db
            .insert(tasks)
            .values({
              organizationId: orgId,
              title: `${(f.leadName || 'Customer').slice(0, 180)} replied to the DoubleTick follow-up`,
              description: `The customer replied to ${f.templateName || 'the template'}. Please review the chat and follow up.`,
              priority: 'high',
              assignedToId: agent,
              leadId: f.leadId,
              conversationId: f.conversationId,
              taskType: 'human_owned_follow_up',
              source: 'missed_task_fallback_reply',
              dueAt: now,
              metadata: { fallbackId: f.id, previousTaskId: f.taskId },
            })
            .returning({ id: tasks.id });
      await this.notifySafe(
        orgId,
        agent,
        'Customer replied',
        `${f.leadName || 'Customer'} ne DoubleTick follow-up ka jawab diya.`,
        {
          leadId: f.leadId,
          taskId: task?.id,
          conversationId: f.conversationId,
          event: 'missed_task_fallback_reply',
        },
      );
      // Saved last, so a failure above retries on the next run.
      await this.db.db
        .update(followupFallbacks)
        .set({ customerRepliedAt: new Date(f.repliedAt) })
        .where(eq(followupFallbacks.id, f.id));
    }
  }

  /** Once a day after 19:00 org time: owners / admins get agent-wise missed / sent / replied counts. */
  async maybeSendDailySummary(
    orgId: string,
    settings: Record<string, unknown>,
    now: Date = new Date(),
  ): Promise<boolean> {
    const tz = resolveOrgTimezone(settings as Record<string, any>);
    if (localHour(now, tz) < 19) return false;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
    if ((settings as any)?.[SUMMARY_SENT_KEY] === day) return false;
    await this.db.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ [SUMMARY_SENT_KEY]: day })}::jsonb`,
      })
      .where(eq(organizations.id, orgId));

    const dayStart = zonedDayStart(now, tz);
    const rows = await this.db.db
      .select({
        agent: users.name,
        missed: sql<number>`count(*)::int`,
        sent: sql<number>`count(${followupFallbacks.sentAt}) FILTER (WHERE ${followupFallbacks.skippedReason} IS NULL)::int`,
        replied: sql<number>`count(${followupFallbacks.customerRepliedAt})::int`,
      })
      .from(followupFallbacks)
      .leftJoin(users, eq(users.id, followupFallbacks.agentUserId))
      .where(
        and(
          eq(followupFallbacks.organizationId, orgId),
          gte(followupFallbacks.createdAt, dayStart),
        ),
      )
      .groupBy(users.name)
      .orderBy(desc(sql`count(*)`));
    if (!rows.length) return false;
    const total = rows.reduce(
      (acc, r) => ({
        missed: acc.missed + r.missed,
        sent: acc.sent + r.sent,
        replied: acc.replied + r.replied,
      }),
      { missed: 0, sent: 0, replied: 0 },
    );
    const lines = rows.map(
      (r) =>
        `${r.agent || 'Unassigned'}: ${r.missed} missed, ${r.sent} sent, ${r.replied} replied`,
    );
    await this.notifyOwners(
      orgId,
      `Missed tasks today: ${total.missed} — ${total.sent} DoubleTick follow-ups, ${total.replied} replies`,
      lines.join('\n'),
      { event: 'missed_task_fallback_summary', day },
    );
    return true;
  }

  /** Read-only list for the Follow-up dashboard / MCP. */
  /**
   * Read-only list for the Follow-up dashboard / MCP. `scope` limits rows like every other report:
   * owner / admin see all, a manager sees self + agents who report to them, an agent only self.
   */
  async list(
    orgId: string,
    filter: ListFollowupFallbacksFilter = {},
    scope?: RequestScope,
  ) {
    const conds = [eq(followupFallbacks.organizationId, orgId)];
    const team = await resolveTeamDataScope(this.db.db, orgId, scope);
    if (!team.unrestricted) {
      conds.push(inArray(followupFallbacks.agentUserId, team.assignedUserIds));
    }
    const from = filter.from ? new Date(filter.from) : null;
    const to = filter.to ? new Date(filter.to) : null;
    if (from && !isNaN(from.getTime()))
      conds.push(gte(followupFallbacks.createdAt, from));
    if (to && !isNaN(to.getTime()))
      conds.push(lte(followupFallbacks.createdAt, to));
    if (filter.agentId)
      conds.push(eq(followupFallbacks.agentUserId, filter.agentId));
    switch (filter.status) {
      case 'sent':
        conds.push(
          isNull(followupFallbacks.skippedReason),
          sql`${followupFallbacks.sentAt} IS NOT NULL`,
        );
        break;
      case 'replied':
        conds.push(sql`${followupFallbacks.customerRepliedAt} IS NOT NULL`);
        break;
      case 'failed':
        conds.push(eq(followupFallbacks.skippedReason, 'send_failed'));
        break;
      case 'skipped':
        conds.push(sql`${followupFallbacks.skippedReason} IS NOT NULL`);
        break;
    }
    const limit = Math.min(Math.max(Number(filter.limit) || 100, 1), 500);
    const items = await this.db.db
      .select({
        id: followupFallbacks.id,
        createdAt: followupFallbacks.createdAt,
        leadId: followupFallbacks.leadId,
        leadName: leads.name,
        taskId: followupFallbacks.taskId,
        agentUserId: followupFallbacks.agentUserId,
        agentName: users.name,
        conversationId: followupFallbacks.sourceConversationId,
        customerPhone: followupFallbacks.customerPhone,
        templateName: followupFallbacks.templateName,
        sentAt: followupFallbacks.sentAt,
        deliveryStatus: followupFallbacks.deliveryStatus,
        customerRepliedAt: followupFallbacks.customerRepliedAt,
        skippedReason: followupFallbacks.skippedReason,
        detail: followupFallbacks.detail,
      })
      .from(followupFallbacks)
      .leftJoin(leads, eq(leads.id, followupFallbacks.leadId))
      .leftJoin(users, eq(users.id, followupFallbacks.agentUserId))
      .where(and(...conds))
      .orderBy(desc(followupFallbacks.createdAt))
      .limit(limit);
    const summary = {
      total: items.length,
      sent: items.filter((i) => i.sentAt && !i.skippedReason).length,
      replied: items.filter((i) => i.customerRepliedAt).length,
      skipped: items.filter((i) => i.skippedReason).length,
    };
    return { summary, items };
  }

  private async notifyOwners(
    orgId: string,
    title: string,
    content: string,
    metadata: Record<string, unknown>,
  ) {
    const admins = await this.db.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    for (const a of admins)
      await this.notifySafe(
        orgId,
        a.userId,
        title,
        content,
        metadata,
        'workflow_alert',
      );
  }

  /** In-app (and app push) only — never WhatsApp. */
  private async notifySafe(
    orgId: string,
    userId: string,
    title: string,
    content: string,
    metadata: Record<string, unknown>,
    type: 'task_due' | 'workflow_alert' = 'task_due',
  ) {
    try {
      await this.notifications.createNotification(
        orgId,
        userId,
        title,
        content,
        type,
        metadata,
      );
    } catch (err: any) {
      this.logger.warn(
        `Missed-task fallback notification failed: ${err.message}`,
      );
    }
  }
}
