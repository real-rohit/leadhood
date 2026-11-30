import { Injectable, Logger, Inject, forwardRef, Optional } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leads,
  leadActivities,
  leadFollowups,
  leadStates,
} from '../../../core/database/schema/leads.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { and, eq, gte, sql } from 'drizzle-orm';
import { InboxService } from '../../inbox/inbox.service.js';
import { FollowupsService } from '../../followups/followups.service.js';
import { FollowupRateLimiterService } from '../../followups/followup-rate-limiter.service.js';
import { NurtureChannelSettingsService } from './nurture-channel-settings.service.js';
import { NurturePlaybookService } from './nurture-playbook.service.js';
import { FollowupLifecycleService } from '../../followups/followup-lifecycle.service.js';
import { FollowupRuleGuardService } from '../../followups/followup-rule-guard.service.js';
import { DEFAULT_FOLLOWUP_NUDGE } from '../../followups/followup-message-generator.service.js';
import { jitteredBackoffDueAt } from '../../followups/utils/followup-dispatch.util.js';
import { resolveNurtureCustomerName } from '../utils/resolve-customer-name.util.js';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { detectChannel } from '../../ai/utils/channel-detection.util.js';
import {
  normalizePhoneNumber,
  resolvePhoneForWhatsAppBridge,
  shouldSyncPhoneToLead,
  toStoredLeadPhone,
} from '../../leads/utils/phone.util.js';
import { SocialWhatsAppMergeService } from '../../leads/services/social-whatsapp-merge.service.js';
import {
  loadOrgTimezone,
  zonedDayStart,
} from '../../../shared/utils/org-timezone.util.js';

@Injectable()
export class NurtureEvolutionBridgeService {
  private readonly logger = new Logger(NurtureEvolutionBridgeService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly channelSettings: NurtureChannelSettingsService,
    private readonly playbookService: NurturePlaybookService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followupsService: FollowupsService,
    @Inject(forwardRef(() => FollowupLifecycleService))
    private readonly lifecycle: FollowupLifecycleService,
    @Inject(forwardRef(() => FollowupRateLimiterService))
    private readonly rateLimiter: FollowupRateLimiterService,
    @InjectQueue('followups') private readonly followupsQueue: Queue,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => SocialWhatsAppMergeService))
    private readonly socialWhatsAppMerge: SocialWhatsAppMergeService,
    @Optional()
    @Inject(forwardRef(() => FollowupRuleGuardService))
    private readonly ruleGuard?: FollowupRuleGuardService,
  ) {}

  /**
   * When official API window is closed: send nurture via Evolution instance
   * with conversation-recall intro.
   *
   * Always prefer a WhatsApp/phone talk thread:
   * - WhatsApp: Evolution instance override on the existing thread.
   * - Messenger/Instagram: merge onto the phone-keyed WA conversation when
   *   one exists (or relink the social thread onto the phone), keep source as
   *   messenger/IG, then Evolution override on the surviving conversation.
   */
  async executeBridge(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    followupId?: string;
    plannedBody?: string | null;
  }): Promise<{ ok: boolean; reason: string; backoffMs?: number }> {
    const settings = await this.channelSettings.findOne(params.organizationId);
    if (!settings.evolutionBridgeInstanceId) {
      await this.lifecycle.routeToWindowClosedEscalation(
        params.leadId,
        params.organizationId,
        params.conversationId,
        'Evolution bridge requested but no bridge instance configured',
      );
      await this.db.db
        .update(leads)
        .set({
          nurtureDeliveryState: 'human_required',
          updatedAt: new Date(),
        })
        .where(eq(leads.id, params.leadId));
      return { ok: false, reason: 'No evolution bridge instance configured' };
    }

    const [instance] = await this.db.db
      .select({
        id: whatsappInstances.id,
        provider: whatsappInstances.provider,
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
        followupsEnabled: whatsappInstances.followupsEnabled,
        followupMaxPerHour: whatsappInstances.followupMaxPerHour,
        followupMinGapSeconds: whatsappInstances.followupMinGapSeconds,
        followupMaxPerDay: whatsappInstances.followupMaxPerDay,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, settings.evolutionBridgeInstanceId),
          eq(whatsappInstances.organizationId, params.organizationId),
        ),
      )
      .limit(1);

    if (!instance || instance.provider !== 'evolution') {
      await this.lifecycle.routeToWindowClosedEscalation(
        params.leadId,
        params.organizationId,
        params.conversationId,
        'Evolution bridge instance missing or not an Evolution provider',
      );
      await this.db.db
        .update(leads)
        .set({
          nurtureDeliveryState: 'human_required',
          updatedAt: new Date(),
        })
        .where(eq(leads.id, params.leadId));
      return { ok: false, reason: 'Invalid Evolution bridge instance' };
    }

    if (instance.status !== 'CONNECTED') {
      await this.lifecycle.routeToWindowClosedEscalation(
        params.leadId,
        params.organizationId,
        params.conversationId,
        `Evolution bridge instance is ${instance.status} (need CONNECTED)`,
      );
      await this.db.db
        .update(leads)
        .set({
          nurtureDeliveryState: 'human_required',
          updatedAt: new Date(),
        })
        .where(eq(leads.id, params.leadId));
      return {
        ok: false,
        reason: `Evolution bridge instance not connected (${instance.status})`,
      };
    }

    if (instance.followupsEnabled === false) {
      this.logger.log(
        `Evolution bridge skipped: auto follow-ups disabled on instance ${instance.id}`,
      );
      return { ok: false, reason: 'followups_disabled_on_instance' };
    }

    const rateLimitOverrides = {
      maxPerHour: instance.followupMaxPerHour,
      minGapSeconds: instance.followupMinGapSeconds,
      maxPerDay: instance.followupMaxPerDay,
    };

    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        phone: leads.phone,
        nurtureSummary: leads.nurtureSummary,
        aiMemory: leads.aiMemory,
        extractedData: leadStates.extractedData,
        facts: leadStates.facts,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(eq(leads.id, params.leadId))
      .limit(1);

    if (!lead) {
      return { ok: false, reason: 'Lead not found' };
    }

    const sourceChannel = await detectChannel(
      this.db,
      null,
      params.conversationId,
    );
    const isSocialChannel =
      sourceChannel === 'messenger' || sourceChannel === 'instagram';

    let bridgePhone: string | null = null;
    let previousSocialSenderId: string | null = null;
    let sendConversationId = params.conversationId;

    if (isSocialChannel) {
      bridgePhone = resolvePhoneForWhatsAppBridge({
        leadPhone: lead.phone,
        extractedData: lead.extractedData as Record<string, unknown> | null,
      });

      if (!bridgePhone) {
        await this.lifecycle.routeToWindowClosedEscalation(
          params.leadId,
          params.organizationId,
          params.conversationId,
          `${sourceChannel} window closed and no customer phone available for WhatsApp bridge`,
        );
        await this.db.db
          .update(leads)
          .set({
            nurtureDeliveryState: 'human_required',
            updatedAt: new Date(),
          })
          .where(eq(leads.id, params.leadId));
        if (params.followupId) {
          await this.db.db
            .update(leadFollowups)
            .set({
              status: 'cancelled',
              outcome: 'No phone for WhatsApp bridge',
              updatedAt: new Date(),
            })
            .where(eq(leadFollowups.id, params.followupId));
        }
        this.logger.warn(
          `Evolution bridge skipped for lead ${params.leadId}: no phone on ${sourceChannel} chat`,
        );
        return { ok: false, reason: 'no_phone_for_whatsapp_bridge' };
      }

      const mergeResult =
        await this.socialWhatsAppMerge.mergeSocialLeadOntoWhatsAppPhone({
          organizationId: params.organizationId,
          leadId: params.leadId,
          phone: bridgePhone,
          forceSocial: true,
          originChannel:
            sourceChannel === 'instagram' ? 'instagram' : 'messenger',
        });

      if (!mergeResult.ok) {
        this.logger.warn(
          `Evolution bridge merge failed for lead ${params.leadId}: ${mergeResult.reason}`,
        );
        return { ok: false, reason: `social_wa_merge:${mergeResult.reason}` };
      }

      sendConversationId =
        mergeResult.survivingConversationId || params.conversationId;

      const [afterMerge] = await this.db.db
        .select({ aiMemory: leads.aiMemory })
        .from(leads)
        .where(eq(leads.id, params.leadId))
        .limit(1);
      const mem = (afterMerge?.aiMemory || {}) as Record<string, unknown>;
      previousSocialSenderId =
        typeof mem.social_sender_id === 'string' ? mem.social_sender_id : null;
    }

    let body = params.plannedBody?.trim() || '';
    if (!body) {
      const resolved = await this.playbookService.resolveForLead(
        params.organizationId,
        params.leadId,
      );
      if (resolved.assignHuman) {
        await this.lifecycle.routeToWindowClosedEscalation(
          params.leadId,
          params.organizationId,
          params.conversationId,
          'Playbook assigned human during bridge',
        );
        await this.db.db
          .update(leads)
          .set({
            nurtureDeliveryState: 'human_required',
            updatedAt: new Date(),
          })
          .where(eq(leads.id, params.leadId));
        return { ok: false, reason: 'assign_human strategy' };
      }
      body = resolved.body;
    }

    const customerName = resolveNurtureCustomerName({
      facts: lead.facts as Record<string, unknown> | null,
      extractedData: lead.extractedData as Record<string, unknown> | null,
      aiMemory: lead.aiMemory as Record<string, unknown> | null,
      leadName: lead.name,
    });

    const lastTopic =
      usableBridgeTopic((lead.nurtureSummary as any)?.last_topic) ||
      usableBridgeTopic((lead.nurtureSummary as any)?.wants) ||
      'our earlier conversation';
    const introTemplate =
      settings.bridgeIntroTemplate ||
      'Hi{% if name %} {{name}}{% endif %} — continuing our chat about {{last_topic}}. {{body}}';
    let message = this.renderBridgeIntro(introTemplate, {
      name: customerName,
      last_topic: String(lastTopic),
      body,
    });
    // Org rules (banned words, promises of a later action) on the whole text, intro included:
    // URBAN STONES got "similar high-quality slabs" this way on 17 Oct 2026.
    let ruleGuardOutcome: string | undefined;
    if (this.ruleGuard) {
      const guarded = await this.ruleGuard.enforce({
        organizationId: params.organizationId,
        text: message,
        fallback: this.renderBridgeIntro(introTemplate, {
          name: customerName,
          last_topic: String(lastTopic),
          body: DEFAULT_FOLLOWUP_NUDGE,
        }),
        context: `nurture bridge lead ${params.leadId}`,
      });
      message = guarded.text;
      if (guarded.outcome !== 'ok') ruleGuardOutcome = guarded.outcome;
    }

    // Plan §7.3 — per-org daily bridge send cap (WhatsApp-safe)
    const dailyCap =
      this.configService.get<number>('NURTURE_EVOLUTION_BRIDGE_DAILY_CAP') ?? 100;
    const startOfDay = zonedDayStart(
      new Date(),
      await loadOrgTimezone(this.db.db, params.organizationId),
    );
    const [capRow] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, params.organizationId),
          gte(leadActivities.createdAt, startOfDay),
          sql`${leadActivities.metadata}->>'source' = 'nurture_evolution_bridge'`,
        ),
      );
    if ((Number(capRow?.count) || 0) >= dailyCap) {
      this.logger.warn(
        `Evolution bridge daily cap (${dailyCap}) reached for org ${params.organizationId}`,
      );
      return { ok: false, reason: 'daily_bridge_cap' };
    }

    // Follow-up-only Evolution spacing (does not affect live inbound replies).
    const rateInstanceId = instance.providerInstanceId || instance.id;
    const rateCheck = await this.rateLimiter.checkRateLimit(
      rateInstanceId,
      'evolution',
      rateLimitOverrides,
    );
    if (!rateCheck.allowed) {
      const backoffMs = rateCheck.backoffMs ?? 30_000;
      this.logger.log(
        `Evolution bridge rate-limited (${rateCheck.reason}) for instance ${rateInstanceId}; backoff ${backoffMs}ms`,
      );
      if (params.followupId) {
        await this.rescheduleFollowupAfterRateLimit(
          params.organizationId,
          params.leadId,
          // Keep FU on the send conversation so retries stay on WA after bridge.
          sendConversationId,
          params.followupId,
          backoffMs,
        );
      }
      return { ok: false, reason: 'rate_limited', backoffMs };
    }

    await this.inboxService.sendMessage(
      params.organizationId,
      'system',
      sendConversationId,
      message,
      {
        decisionTrace: {
          source: 'nurture_evolution_bridge',
          bridgeInstanceId: instance.id,
          ...(ruleGuardOutcome ? { ruleGuard: ruleGuardOutcome } : {}),
          lastTopic,
          sourceChannel,
          bridgedPhone: bridgePhone || undefined,
          previousSocialSenderId: previousSocialSenderId || undefined,
        },
      },
      // Same-thread Evolution override (DoubleTick→Evolution and social→WA).
      instance.providerInstanceId,
    );

    await this.rateLimiter.recordSend(
      rateInstanceId,
      'evolution',
      rateLimitOverrides,
    );

    if (params.followupId) {
      await this.db.db
        .update(leadFollowups)
        .set({
          status: 'completed',
          completedAt: new Date(),
          outcome: isSocialChannel
            ? `Sent via Evolution on same ${sourceChannel} thread (${bridgePhone})`
            : 'Sent via Evolution bridge',
          updatedAt: new Date(),
        })
        .where(eq(leadFollowups.id, params.followupId));
    }

    const followupCount =
      (Number((lead.aiMemory as any)?.followup_count) || 0) + 1;
    const leadPatch: Record<string, unknown> = {
      nurtureDeliveryState: 'bridged_evolution',
      aiMemory: {
        ...(lead.aiMemory || {}),
        followup_count: followupCount,
        ...(isSocialChannel
          ? {
              evolution_bridge_from_channel: sourceChannel,
              ...(previousSocialSenderId
                ? { social_sender_id: previousSocialSenderId }
                : {}),
            }
          : {}),
      },
      updatedAt: new Date(),
    };
    if (
      bridgePhone &&
      shouldSyncPhoneToLead(lead.phone, normalizePhoneNumber(bridgePhone))
    ) {
      leadPatch.phone =
        toStoredLeadPhone(bridgePhone) || normalizePhoneNumber(bridgePhone);
    }
    await this.db.db
      .update(leads)
      .set(leadPatch)
      .where(eq(leads.id, params.leadId));

    await this.db.db.insert(leadActivities).values({
      organizationId: params.organizationId,
      leadId: params.leadId,
      type: 'message_sent',
      description: isSocialChannel
        ? `Nurture follow-up continued on WhatsApp from ${sourceChannel} thread (${bridgePhone}).`
        : 'Nurture follow-up sent via Evolution bridge (official window closed).',
      metadata: {
        source: 'nurture_evolution_bridge',
        bridgeInstanceId: instance.id,
        providerInstanceId: instance.providerInstanceId,
        lastTopic,
        sourceChannel,
        conversationId: sendConversationId,
        bridgedPhone: bridgePhone || undefined,
        previousSocialSenderId: previousSocialSenderId || undefined,
      },
    });

    // Next NFD on Evolution cadence (no 24h window)
    const dueAt = jitteredBackoffDueAt(followupCount, [48, 72, 96, 120, 168]);
    const nextBody = await this.playbookService.resolveForLead(
      params.organizationId,
      params.leadId,
    );
    await this.followupsService.createAiInitiatedFollowup({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: sendConversationId,
      subject: `Evolution bridge followup #${followupCount + 1}`,
      aiRationale: isSocialChannel
        ? `Scheduled after continuing ${sourceChannel} thread on WhatsApp (${bridgePhone}).`
        : 'Scheduled after Evolution bridge send (official channel window was closed).',
      dueAt,
      plannedMessage: nextBody.assignHuman ? null : nextBody.body,
    });

    this.logger.log(
      `Evolution bridge sent for lead ${params.leadId} via ${instance.providerInstanceId}` +
        (isSocialChannel
          ? ` (${sourceChannel}→WA same-thread ${bridgePhone})`
          : ''),
    );
    return { ok: true, reason: 'bridged_evolution' };
  }

  /**
   * Keep FU scheduled and push BullMQ job out — never cancel on rate limit.
   */
  private async rescheduleFollowupAfterRateLimit(
    organizationId: string,
    leadId: string,
    conversationId: string,
    followupId: string,
    backoffMs: number,
  ): Promise<void> {
    const dueAt = new Date(Date.now() + backoffMs);
    await this.db.db
      .update(leadFollowups)
      .set({
        status: 'scheduled',
        dueAt,
        outcome: null,
        updatedAt: new Date(),
      })
      .where(eq(leadFollowups.id, followupId));

    try {
      const job = await this.followupsQueue.getJob(`followup-${followupId}`);
      if (job) await job.remove();
    } catch {
      /* ignore */
    }

    await this.followupsQueue.add(
      'process-delayed-followup',
      {
        followupId,
        organizationId,
        leadId,
        conversationId,
      },
      { delay: Math.max(0, backoffMs), jobId: `followup-${followupId}` },
    );

    await this.followupsService.refreshNfdCache(leadId);
  }

  /**
   * Lightweight template: supports {{name}}, {{last_topic}}, {{body}} and
   * optional `{% if name %}...{% endif %}` around name.
   */
  renderBridgeIntro(
    template: string,
    vars: { name: string; last_topic: string; body: string },
  ): string {
    // The body is a full AI-written message that usually opens with its own greeting
    // ("Hi Abhijit, I am circling back…"). Wrapping it in "Hi Abhijit — continuing our chat about …"
    // greeted the customer twice; send the body alone in that case.
    if (/\{\{body\}\}/i.test(template) && bodyHasOwnGreeting(vars.body, vars.name)) {
      return vars.body.replace(/\s+/g, ' ').trim();
    }
    let out = template;
    out = out.replace(
      /\{%\s*if\s+name\s*%\}([\s\S]*?)\{%\s*endif\s*%\}/gi,
      (_m, inner) => (vars.name ? String(inner) : ''),
    );
    out = out
      .replace(/\{\{name\}\}/gi, vars.name)
      .replace(/\{\{last_topic\}\}/gi, vars.last_topic)
      .replace(/\{\{body\}\}/gi, vars.body);
    return out.replace(/\s+/g, ' ').trim();
  }
}

/**
 * The classifier's last_topic / wants is an internal summary label ("General introductory
 * interaction", "Product inquiry", "unknown"). Only a concrete topic (a stone, product or project)
 * may be shown to the customer; generic labels are dropped so the template falls back.
 */
const GENERIC_TOPIC =
  /^(?:n\/?a|none|null|unknown|unclear|other|general|misc|-+)$|\b(?:general|introductory|introduction|interaction|greeting|initial\s+contact|enquiry|inquiry|conversation|chat|query|follow[-\s]?up|auto[-\s]?reply|not\s+specified|no\s+specific)\b/i;

export function usableBridgeTopic(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const topic = raw.trim();
  if (!topic || topic.length > 60 || GENERIC_TOPIC.test(topic)) return null;
  return topic;
}

/** The AI body already opens with a greeting or the customer's name. */
export function bodyHasOwnGreeting(body: string, name: string): boolean {
  const head = String(body || '').trim().slice(0, 40).toLowerCase();
  if (!head) return false;
  if (/^(?:hi|hii+|hello|hey|namaste|namaskar|dear|good\s+(?:morning|afternoon|evening)|ram\s+ram)\b/.test(head)) return true;
  const first = String(name || '').trim().split(/\s+/)[0]?.toLowerCase();
  return !!first && first.length > 1 && head.startsWith(first);
}
