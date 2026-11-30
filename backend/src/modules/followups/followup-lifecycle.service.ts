import { isVendorOrStopLabelled } from '../vendors/vendor-guard.js';
import { resolveFollowupPolicy } from './utils/resolve-followup-policy.util.js';
import { firstFollowupGapMinutes } from './utils/followup-contact-guard.util.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { Injectable, Logger, Inject, forwardRef, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseService } from '../../core/database/database.service.js';
import { isSellMode } from '../ai/services/orchestration-v2/customer-type-mode.util.js';
import { customerTypeModeForSegment } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import {
  leadFollowups,
  leads,
  leadStages,
  leadActivities,
  leadStates,
  type AiMemory,
} from '../../core/database/schema/leads.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { nurturePlaybooks } from '../../core/database/schema/nurture.js';
import { detectChannel } from '../ai/utils/channel-detection.util.js';
import { eq, and, desc, sql, isNull, inArray, gt, asc, or, ilike } from 'drizzle-orm';
import { NurtureChannelSettingsService } from '../nurture/services/nurture-channel-settings.service.js';
import { FollowupsService } from './followups.service.js';
import {
  FollowupMessageGeneratorService,
  DEFAULT_FOLLOWUP_NUDGE,
} from './followup-message-generator.service.js';
import { FollowupCampaignsService } from './followup-campaigns.service.js';
import {
  resolveSessionKeeperNextDue,
  SESSION_KEEPER_LAST_CHANCE_SUBJECT,
} from './utils/followup-dispatch.util.js';
import { campaignFollowupDueAt } from './utils/followup-campaign-schedule.util.js';
import { setSalesMode } from '../ai/utils/sales-mode.util.js';
import { resolveFollowupGateForConversation } from '../../shared/utils/instance-ai-mode.util.js';

/** System note used historically when 5-FU silence auto-marked Lost. */
export const AUTO_LOST_NO_RESPONSE_MESSAGE =
  '🚨 Lead marked as LOST due to exceeding 5 automated follow-ups with no response.';

/** System note when 5-FU silence parks to Future / nurture later. */
export const AUTO_PARKED_NO_RESPONSE_MESSAGE =
  '📌 Lead moved to Future / nurture later after exceeding automated follow-ups with no response (not a hard Lost).';


import { FollowupBucketService } from './followup-bucket.service.js';
import { DomainEventsService } from '../ai-employees/events/domain-events.service.js';

export interface MessagingPolicy {
  decision:
    | 'AUTO_FOLLOWUP_FAST'
    | 'AUTO_FOLLOWUP_PLAYBOOK'
    | 'TEMPLATE'
    | 'CONTINUE_ON_EVOLUTION'
    | 'SNOOZE_UNTIL_WINDOW'
    | 'ESCALATE_HUMAN';
  reason?: string;
}

@Injectable()
export class FollowupLifecycleService {
  private readonly logger = new Logger(FollowupLifecycleService.name);

  constructor(
    private readonly db: DatabaseService,
    @InjectQueue('followups') private readonly followupsQueue: Queue,
    @Inject(forwardRef(() => NurtureChannelSettingsService))
    private readonly channelSettingsService: NurtureChannelSettingsService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followupsService: FollowupsService,
    @Inject(forwardRef(() => FollowupMessageGeneratorService))
    private readonly messageGenerator: FollowupMessageGeneratorService,
    @Optional()
    @Inject(forwardRef(() => FollowupCampaignsService))
    private readonly campaignsService?: FollowupCampaignsService,
    @Optional()
    private readonly bucketService?: FollowupBucketService,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {}

  /** WhatsApp instance toggle — off means no auto coverage / planned-message LLM. */
  async conversationAllowsAutoFollowups(
    conversationId: string,
  ): Promise<boolean> {
    const gate = await resolveFollowupGateForConversation(
      this.db,
      conversationId,
    );
    return gate.followupsEnabled;
  }

  /**
   * Resolves the messaging/routing policy for the conversation (Evolution vs DoubleTick, etc.).
   */
  async resolveMessagingPolicy(
    leadId: string,
    conversationId: string,
  ): Promise<MessagingPolicy> {
    // 1. Fetch lead details and organization ID
    const [lead] = await this.db.db
      .select({
        organizationId: leads.organizationId,
        aiMemory: leads.aiMemory,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);

    if (!lead) {
      return { decision: 'ESCALATE_HUMAN', reason: 'Lead not found' };
    }

    // 2. Load nurture channel settings for org
    const settings = await this.channelSettingsService.findOne(lead.organizationId);

    // 3. Detect channel
    const channel = await detectChannel(this.db, null, conversationId);

    // Meta's 24h customer-service window applies to Instagram DMs and Messenger alike.
    if (channel === 'instagram') {
      return this.resolveWindowedChannelPolicy(conversationId, lead.aiMemory, settings, 'Instagram');
    }

    if (channel === 'messenger') {
      return this.resolveWindowedChannelPolicy(conversationId, lead.aiMemory, settings, 'Messenger');
    }

    if (channel === 'whatsapp') {
      // Resolve provider instance for conversation
      const [lastMessage] = await this.db.db
        .select({ metadata: messages.metadata })
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(desc(messages.createdAt))
        .limit(1);

      let providerInstanceId = lastMessage?.metadata?.providerInstanceId as
        | string
        | undefined;

      if (!providerInstanceId) {
        const messagesWithInstance = await this.db.db
          .select({ metadata: messages.metadata })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conversationId),
              sql`${messages.metadata}->>'providerInstanceId' IS NOT NULL`,
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(1);
        providerInstanceId = messagesWithInstance[0]?.metadata
          ?.providerInstanceId as string | undefined;
      }

      let provider = 'evolution'; // default fallback
      if (providerInstanceId) {
        const [inst] = await this.db.db
          .select({ provider: whatsappInstances.provider })
          .from(whatsappInstances)
          .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
          .limit(1);
        if (inst) {
          provider = inst.provider;
        }
      } else {
        const [defaultInst] = await this.db.db
          .select({ provider: whatsappInstances.provider })
          .from(whatsappInstances)
          .where(eq(whatsappInstances.organizationId, lead.organizationId))
          .orderBy(desc(whatsappInstances.isDefault))
          .limit(1);
        if (defaultInst) {
          provider = defaultInst.provider;
        }
      }

      // Evolution has no 24h window limit
      if (provider === 'evolution') {
        return { decision: 'AUTO_FOLLOWUP_PLAYBOOK' };
      }

      if (provider === 'doubletick') {
        return this.resolveWindowedChannelPolicy(conversationId, lead.aiMemory, settings, 'DoubleTick');
      }
      // WhatsApp Cloud API has the same 24h window: session messages inside, templates outside.
      if (provider === 'meta_cloud') {
        return this.resolveWindowedChannelPolicy(conversationId, lead.aiMemory, settings, 'WhatsApp Cloud API');
      }
    }

    return { decision: 'AUTO_FOLLOWUP_PLAYBOOK' }; // fallback
  }

  /**
   * Shared policy for channels bound by a 24h customer-service window
   * (Instagram, Messenger, DoubleTick/WABA). Window open → session keeper or
   * playbook; closed → the org's nurture `windowClosedAction`.
   */
  private async resolveWindowedChannelPolicy(
    conversationId: string,
    aiMemory: unknown,
    settings: {
      sessionKeeperEnabled: boolean;
      sessionKeeperMaxTouches: number;
      windowClosedAction: string;
    },
    channelLabel: string,
  ): Promise<MessagingPolicy> {
    const [lastCustomerMsg] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const isWindowOpen = lastCustomerMsg
      ? Date.now() - lastCustomerMsg.createdAt.getTime() < 24 * 60 * 60 * 1000
      : false;

    if (isWindowOpen) {
      const memory = (aiMemory ?? {}) as Record<string, unknown>;
      const touches = Number(memory.session_keeper_touch_count) || 0;
      const lastChanceSent = Boolean(memory.session_keeper_last_chance_sent);
      if (
        settings.sessionKeeperEnabled &&
        touches < settings.sessionKeeperMaxTouches &&
        !lastChanceSent
      ) {
        return {
          decision: 'AUTO_FOLLOWUP_FAST',
          reason: `Session Keeper active (touch ${touches + 1}/${settings.sessionKeeperMaxTouches})`,
        };
      }
      return { decision: 'AUTO_FOLLOWUP_PLAYBOOK' };
    }

    if (settings.windowClosedAction === 'wait_for_customer') {
      return { decision: 'SNOOZE_UNTIL_WINDOW', reason: `${channelLabel} window closed, snoozing.` };
    }
    if (settings.windowClosedAction === 'template') {
      // Only official WhatsApp (DoubleTick) has templates; Instagram / Messenger wait for the customer.
      if (channelLabel !== 'DoubleTick') {
        return { decision: 'SNOOZE_UNTIL_WINDOW', reason: `${channelLabel} window closed, no templates on this channel — snoozing.` };
      }
      return { decision: 'TEMPLATE', reason: `${channelLabel} window closed, sending an approved template.` };
    }
    if (settings.windowClosedAction === 'continue_on_evolution') {
      return {
        decision: 'CONTINUE_ON_EVOLUTION',
        reason: `${channelLabel} window closed, switching to Evolution bridge.`,
      };
    }
    return {
      decision: 'ESCALATE_HUMAN',
      reason: `24hr ${channelLabel} window closed — escalates to human`,
    };
  }

  /**
   * Kickoff gap: playbook earliest after_silent_hours (e.g. Home Buyer = 2h),
   * else sessionKeeperGapMinutes. Silence is measured from last customer message.
   */
  /** Org follow-up policy (own method so tests can stub it). */
  async loadFollowupPolicy(organizationId: string) {
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveFollowupPolicy(orgRow?.settings as Record<string, unknown>);
  }

  async resolveKickoffGapMinutes(
    organizationId: string,
    leadId: string,
  ): Promise<number> {
    const settings = await this.channelSettingsService.findOne(organizationId);
    // follow-up-fix 2026-10-05: first nudge waits the ladder's first gap (default 3h), not 90 min.
    const policy = await this.loadFollowupPolicy(organizationId);
    const fallback =
      policy.cadence === 'ladder'
        ? firstFollowupGapMinutes(policy)
        : settings.sessionKeeperGapMinutes || 90;

    if (!settings.playbookEnabled) return fallback;

    const [lead] = await this.db.db
      .select({ segmentId: leads.segmentId })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);

    if (!lead?.segmentId) return fallback;

    const [playbook] = await this.db.db
      .select({ steps: nurturePlaybooks.steps })
      .from(nurturePlaybooks)
      .where(
        and(
          eq(nurturePlaybooks.organizationId, organizationId),
          eq(nurturePlaybooks.segmentId, lead.segmentId),
          eq(nurturePlaybooks.isActive, true),
        ),
      )
      .limit(1);

    const hours = (playbook?.steps || [])
      .map((s) => Number((s as any)?.after_silent_hours))
      .filter((h) => Number.isFinite(h) && h > 0);

    if (!hours.length) return fallback;
    return Math.min(...hours) * 60;
  }

  /**
   * Start the Session Keeper chain when DoubleTick/Messenger window is open.
   * Call after an AI (or system) outbound reply so the first nudge is never missing.
   * No-op if policy is not AUTO_FOLLOWUP_FAST, SK disabled, or a FU is already scheduled.
   */
  async ensureSessionKeeperKickoff(
    organizationId: string,
    leadId: string,
    conversationId: string,
    options?: {
      staggerIndex?: number;
      campaignId?: string | null;
      skipPlannedMessageLlm?: boolean;
    },
  ): Promise<{ scheduled: boolean; reason: string; followupId?: string }> {
    try {
      const policy = await this.resolveMessagingPolicy(leadId, conversationId);
      if (policy.decision !== 'AUTO_FOLLOWUP_FAST') {
        return { scheduled: false, reason: `policy_${policy.decision}` };
      }

      const settings = await this.channelSettingsService.findOne(organizationId);
      if (!settings.sessionKeeperEnabled) {
        return { scheduled: false, reason: 'sk_disabled' };
      }

      const hasPending = await this.followupsService.hasPendingFollowup(
        organizationId,
        leadId,
      );
      if (hasPending) {
        return { scheduled: false, reason: 'already_scheduled' };
      }

      const [lastCustomerMsg] = await this.db.db
        .select({ createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'customer'),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      if (!lastCustomerMsg?.createdAt) {
        return { scheduled: false, reason: 'no_customer_message' };
      }

      const [lead] = await this.db.db
        .select({
          aiMemory: leads.aiMemory,
          stageName: leadStages.name,
          segmentId: leads.segmentId,
        })
        .from(leads)
        .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
        .where(eq(leads.id, leadId))
        .limit(1);

      if (
        lead?.stageName?.toLowerCase().includes('won') ||
        lead?.stageName?.toLowerCase().includes('lost')
      ) {
        return { scheduled: false, reason: 'lead_closed' };
      }

      // No session-keeper nudges for vendors / suppliers (collect or ignore customer types).
      if (
        !isSellMode(
          await customerTypeModeForSegment(this.db, organizationId, lead?.segmentId),
        )
      ) {
        return { scheduled: false, reason: 'customer_type_mode' };
      }
      // Vendor label / tag or an AI stop label on the chat: no session-keeper nudge either.
      if ((await isVendorOrStopLabelled(this.db, organizationId, { leadId, conversationId })).blocked) {
        return { scheduled: false, reason: 'vendor_or_stop_label' };
      }

      const lastChanceAlreadySent = Boolean(
        (lead?.aiMemory as any)?.session_keeper_last_chance_sent,
      );
      // Prefer playbook silent hours (Home Buyer = 2h) over raw SK gap when enabled.
      const targetGapMinutes = await this.resolveKickoffGapMinutes(
        organizationId,
        leadId,
      );
      const silentTargetAt =
        lastCustomerMsg.createdAt.getTime() + targetGapMinutes * 60 * 1000;
      // How many minutes from now until playbook silence gate is met (min 5m).
      const gapMinutes = Math.max(
        5,
        Math.ceil((silentTargetAt - Date.now()) / 60_000),
      );
      const next = resolveSessionKeeperNextDue({
        lastCustomerAt: lastCustomerMsg.createdAt,
        gapMinutes,
        lastChanceAlreadySent,
      });

      if (next.skip) {
        return { scheduled: false, reason: next.reason };
      }

      const staggerMs = Math.max(0, options?.staggerIndex || 0) * 25_000;
      const dueAt = new Date(next.dueAt.getTime() + staggerMs);

      let plannedMessage = DEFAULT_FOLLOWUP_NUDGE;
      if (!options?.skipPlannedMessageLlm) {
        plannedMessage =
          (await this.messageGenerator.generatePlannedMessage(
            organizationId,
            leadId,
            conversationId,
          )) || DEFAULT_FOLLOWUP_NUDGE;
      }
      if (!plannedMessage.trim()) {
        plannedMessage = DEFAULT_FOLLOWUP_NUDGE;
      }

      const subject = next.isLastChance
        ? SESSION_KEEPER_LAST_CHANCE_SUBJECT
        : 'Session Keeper Nudge';

      const followup = await this.followupsService.createAiInitiatedFollowup({
        organizationId,
        leadId,
        conversationId,
        subject,
        plannedMessage,
        aiRationale: next.isLastChance
          ? `Session Keeper kickoff — last-chance CTA (${next.reason}).`
          : `Session Keeper kickoff — first nudge ~${targetGapMinutes}m after customer silence (${next.reason}).`,
        dueAt,
        campaignId: options?.campaignId || null,
      });

      if (!followup) {
        return { scheduled: false, reason: 'create_skipped' };
      }

      this.logger.log(
        `[SessionKeeper] Kickoff scheduled for lead ${leadId}: ${subject} due ${dueAt.toISOString()}`,
      );
      return {
        scheduled: true,
        reason: next.reason,
        followupId: followup.id,
      };
    } catch (err: any) {
      this.logger.warn(
        `[SessionKeeper] Kickoff failed for lead ${leadId}: ${err.message}`,
      );
      return { scheduled: false, reason: `error:${err.message}` };
    }
  }

  /**
   * Guarantee every eligible lead has a scheduled follow-up datetime.
   * Skips only: won/lost stage, blocked conversation, already-scheduled FU.
   * Prefer Session Keeper when FAST window is open; otherwise schedule a
   * coverage follow-up using playbook silence (default 2h).
   */
  async ensureLeadHasFollowup(
    organizationId: string,
    leadId: string,
    conversationId: string,
    options?: {
      staggerIndex?: number;
      campaignId?: string | null;
      skipCampaignResolve?: boolean;
      skipPlannedMessageLlm?: boolean;
    },
  ): Promise<{ scheduled: boolean; reason: string; followupId?: string }> {
    try {
      const [lead] = await this.db.db
        .select({
          stageName: leadStages.name,
          conversationId: leads.conversationId,
        })
        .from(leads)
        .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
        .where(eq(leads.id, leadId))
        .limit(1);

      if (!lead) {
        return { scheduled: false, reason: 'lead_not_found' };
      }

      const stage = (lead.stageName || '').toLowerCase();
      if (stage.includes('won') || stage.includes('lost')) {
        return { scheduled: false, reason: 'lead_closed' };
      }

      const convId = conversationId || lead.conversationId;
      if (!convId) {
        return { scheduled: false, reason: 'no_conversation' };
      }

      const [conv] = await this.db.db
        .select({ blockedAt: conversations.blockedAt })
        .from(conversations)
        .where(eq(conversations.id, convId))
        .limit(1);

      if (conv?.blockedAt) {
        return { scheduled: false, reason: 'blocked' };
      }

      if (!(await this.conversationAllowsAutoFollowups(convId))) {
        return { scheduled: false, reason: 'followups_disabled_on_instance' };
      }

      let campaignId = options?.campaignId || null;
      if (this.campaignsService && !options?.skipCampaignResolve) {
        const { followupAudience } =
          await this.campaignsService.getAudience(organizationId);
        const campaign = await this.campaignsService.resolveCampaignForLead(
          organizationId,
          leadId,
          campaignId,
        );
        if (followupAudience === 'campaign_only' && !campaign) {
          return { scheduled: false, reason: 'no_matching_campaign' };
        }
        campaignId = campaign?.id || campaignId;
      }

      // §10bi: nothing to follow up on yet — a lead nobody has messaged (e.g. a bulk import) is first
      // contact, which is a broadcast's job, not an AI follow-up (ban risk on Evolution). Campaigns exempt.
      if (!campaignId) {
        const [anyMessage] = await this.db.db
          .select({ id: messages.id })
          .from(messages)
          .where(and(eq(messages.conversationId, convId), eq(messages.isInternal, false)))
          .limit(1);
        if (!anyMessage) {
          return { scheduled: false, reason: 'no_conversation_yet' };
        }
      }

      // §10bh: cold leads get no 1:1 AI follow-ups (broadcast only); owner campaigns are exempt.
      if (!campaignId && this.bucketService) {
        const bucket = await this.bucketService.bucketForLead(organizationId, leadId);
        if (bucket === 'cold') {
          return { scheduled: false, reason: 'cold_bucket' };
        }
      }

      if (campaignId && this.campaignsService) {
        const atMax =
          await this.campaignsService.leadReachedCampaignFollowupMax(
            organizationId,
            campaignId,
            leadId,
          );
        if (atMax) {
          return { scheduled: false, reason: 'campaign_max_reached' };
        }
      }

      const hasPending = await this.followupsService.hasPendingFollowup(
        organizationId,
        leadId,
      );
      if (hasPending) {
        return { scheduled: false, reason: 'already_scheduled' };
      }

      if (campaignId && this.campaignsService) {
        const schedule = await this.campaignsService.getCampaignSchedule(
          organizationId,
          campaignId,
        );
        if (schedule?.isActive) {
          return this.scheduleCampaignOwnedFollowup(
            organizationId,
            leadId,
            convId,
            campaignId,
            schedule.gapMinutes,
            options,
          );
        }
      }

      const policy = await this.resolveMessagingPolicy(leadId, convId);
      if (
        policy.decision === 'AUTO_FOLLOWUP_FAST'
      ) {
        const settings =
          await this.channelSettingsService.findOne(organizationId);
        if (settings.sessionKeeperEnabled) {
          return this.ensureSessionKeeperKickoff(
            organizationId,
            leadId,
            convId,
            { ...options, campaignId },
          );
        }
      }

      const [lastCustomerMsg] = await this.db.db
        .select({ createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, convId),
            eq(messages.senderType, 'customer'),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      const targetGapMinutes = await this.resolveKickoffGapMinutes(
        organizationId,
        leadId,
      );
      const now = Date.now();
      let dueAt: Date;
      if (lastCustomerMsg?.createdAt) {
        const silentTargetAt =
          lastCustomerMsg.createdAt.getTime() + targetGapMinutes * 60 * 1000;
        dueAt = new Date(Math.max(now + 5 * 60 * 1000, silentTargetAt));
      } else {
        dueAt = new Date(now + targetGapMinutes * 60 * 1000);
      }

      const staggerMs = Math.max(0, options?.staggerIndex || 0) * 25_000;
      dueAt = new Date(dueAt.getTime() + staggerMs);

      let plannedMessage = DEFAULT_FOLLOWUP_NUDGE;
      if (!options?.skipPlannedMessageLlm) {
        plannedMessage =
          (await this.messageGenerator.generatePlannedMessage(
            organizationId,
            leadId,
            convId,
          )) || DEFAULT_FOLLOWUP_NUDGE;
      }
      if (!plannedMessage.trim()) {
        plannedMessage = DEFAULT_FOLLOWUP_NUDGE;
      }

      const subject =
        policy.decision === 'CONTINUE_ON_EVOLUTION'
          ? 'Coverage Followup: Evolution bridge'
          : 'Coverage Followup';

      const followup = await this.followupsService.createAiInitiatedFollowup({
        organizationId,
        leadId,
        conversationId: convId,
        subject,
        plannedMessage,
        aiRationale: `Coverage guarantee — policy ${policy.decision}; due ~${targetGapMinutes}m after last customer silence.`,
        dueAt,
        campaignId,
      });

      if (!followup) {
        return { scheduled: false, reason: 'create_skipped' };
      }

      if (policy.decision === 'CONTINUE_ON_EVOLUTION') {
        await this.db.db
          .update(leads)
          .set({
            nurtureDeliveryState: 'bridged_evolution',
            updatedAt: new Date(),
          })
          .where(eq(leads.id, leadId));
      }

      this.logger.log(
        `[Coverage] Followup scheduled for lead ${leadId}: ${subject} due ${dueAt.toISOString()} (${policy.decision})`,
      );
      return {
        scheduled: true,
        reason: `coverage_${policy.decision}`,
        followupId: followup.id,
      };
    } catch (err: any) {
      this.logger.warn(
        `[Coverage] ensureLeadHasFollowup failed for lead ${leadId}: ${err.message}`,
      );
      return { scheduled: false, reason: `error:${err.message}` };
    }
  }

  /**
   * Campaign drip: wait `gapMinutes` after last customer message (first touch)
   * or from now when chaining after a send. Skips Session Keeper 90m / last-chance.
   */
  private async scheduleCampaignOwnedFollowup(
    organizationId: string,
    leadId: string,
    conversationId: string,
    campaignId: string,
    gapMinutes: number,
    options?: {
      staggerIndex?: number;
      skipPlannedMessageLlm?: boolean;
    },
  ): Promise<{ scheduled: boolean; reason: string; followupId?: string }> {
    const [lastCustomerMsg] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const staggerMs = Math.max(0, options?.staggerIndex || 0) * 25_000;
    const dueAt = new Date(
      campaignFollowupDueAt(gapMinutes, {
        lastCustomerAt: lastCustomerMsg?.createdAt ?? null,
      }).getTime() + staggerMs,
    );

    let plannedMessage = DEFAULT_FOLLOWUP_NUDGE;
    if (!options?.skipPlannedMessageLlm) {
      plannedMessage =
        (await this.messageGenerator.generatePlannedMessage(
          organizationId,
          leadId,
          conversationId,
        )) || DEFAULT_FOLLOWUP_NUDGE;
    }
    if (!plannedMessage.trim()) {
      plannedMessage = DEFAULT_FOLLOWUP_NUDGE;
    }

    const followup = await this.followupsService.createAiInitiatedFollowup({
      organizationId,
      leadId,
      conversationId,
      subject: 'Campaign follow-up',
      plannedMessage,
      aiRationale: `Campaign drip — next send ~${gapMinutes}m after last customer silence.`,
      dueAt,
      campaignId,
    });

    if (!followup) {
      return { scheduled: false, reason: 'create_skipped' };
    }

    this.logger.log(
      `[Campaign] Followup scheduled for lead ${leadId} due ${dueAt.toISOString()} (gap ${gapMinutes}m)`,
    );
    return {
      scheduled: true,
      reason: 'campaign_gap',
      followupId: followup.id,
    };
  }

  /**
   * Cancels scheduled follow-ups and removes BullMQ jobs for a lead.
   * When preserveHumanInitiated is true, keeps future human-set NFDs intact.
   */
  private async cancelPendingScheduledFollowups(
    leadId: string,
    organizationId: string,
    options?: { preserveHumanInitiated?: boolean },
  ): Promise<void> {
    const preserveHuman = Boolean(options?.preserveHumanInitiated);
    const pendingFollowups = await this.db.db
      .select({
        id: leadFollowups.id,
        type: leadFollowups.type,
        dueAt: leadFollowups.dueAt,
      })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.leadId, leadId),
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.status, 'scheduled'),
        ),
      );

    const toCancel = pendingFollowups.filter((fu) => {
      if (!preserveHuman) return true;
      if (fu.type !== 'human_initiated') return true;
      return !(fu.dueAt && fu.dueAt.getTime() > Date.now());
    });

    if (toCancel.length === 0) {
      return;
    }

    const cancelIds = toCancel.map((fu) => fu.id);
    await this.db.db
      .update(leadFollowups)
      .set({
        status: 'cancelled',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(leadFollowups.leadId, leadId),
          eq(leadFollowups.organizationId, organizationId),
          inArray(leadFollowups.id, cancelIds),
        ),
      );

    for (const fu of toCancel) {
      try {
        const job = await this.followupsQueue.getJob(`followup-${fu.id}`);
        if (job) {
          await job.remove();
        }
      } catch (err: any) {
        this.logger.warn(
          `Failed to remove BullMQ job followup-${fu.id}: ${err.message}`,
        );
      }
    }

    await this.followupsService.refreshNfdCache(leadId);
  }


  /**
   * DoubleTick / Messenger window closed — cancel freeform follow-ups only.
   * Phase 3N P2.1: do NOT leave NFD null (silent death). Snooze NFD ~24h so
   * the lead stays on the chase radar until the window reopens or a human bridges.
   * Do NOT mass-create escalation tasks (that flooded Tasks historically).
   * Human-initiated future NFDs are preserved (agent-set date must win).
   */
  async routeToWindowClosedEscalation(
    leadId: string,
    organizationId: string,
    conversationId: string,
    reason: string,
  ): Promise<void> {
    this.logger.log(
      `Window closed for lead ${leadId} — cancelling FUs + snoozing NFD (no AI pause): ${reason}`,
    );

    const [humanNfd] = await this.db.db
      .select({
        id: leadFollowups.id,
        dueAt: leadFollowups.dueAt,
        subject: leadFollowups.subject,
      })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.leadId, leadId),
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.status, 'scheduled'),
          eq(leadFollowups.type, 'human_initiated'),
          gt(leadFollowups.dueAt, new Date()),
        ),
      )
      .orderBy(asc(leadFollowups.dueAt))
      .limit(1);

    if (humanNfd?.dueAt) {
      await this.cancelPendingScheduledFollowups(leadId, organizationId, {
        preserveHumanInitiated: true,
      });

      await this.db.db
        .update(leads)
        .set({
          nurtureDeliveryState: 'window_blocked',
          updatedAt: new Date(),
        })
        .where(eq(leads.id, leadId));

      await this.db.db.insert(leadActivities).values({
        organizationId,
        leadId,
        type: 'other',
        description: `Messaging window closed — kept agent follow-up on ${humanNfd.dueAt.toLocaleString()}. ${reason}`,
        metadata: {
          conversationId,
          reason,
          escalationCategory: 'window_closed',
          aiPaused: false,
          nfdDueAt: humanNfd.dueAt.toISOString(),
          preservedFollowupId: humanNfd.id,
          nurtureDeliveryState: 'window_blocked',
        },
      });
      return;
    }

    await this.cancelPendingScheduledFollowups(leadId, organizationId);

    // Keep a real scheduled FU (~24h) so every open lead retains a next follow-up
    // (NFD cache is refreshed by scheduleFollowupWithQueue).
    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    let plannedMessage = DEFAULT_FOLLOWUP_NUDGE;
    try {
      plannedMessage =
        (await this.messageGenerator.generatePlannedMessage(
          organizationId,
          leadId,
          conversationId,
        )) || DEFAULT_FOLLOWUP_NUDGE;
    } catch {
      /* keep default nudge */
    }

    await this.followupsService.createAiInitiatedFollowup({
      organizationId,
      leadId,
      conversationId,
      subject: 'Window closed — retry follow-up',
      plannedMessage,
      aiRationale: `Messaging window closed — scheduled retry in ~24h. ${reason}`,
      dueAt,
    });

    await this.db.db
      .update(leads)
      .set({
        nurtureDeliveryState: 'window_blocked',
        updatedAt: new Date(),
      })
      .where(eq(leads.id, leadId));

    await this.db.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'other',
      description: `Messaging window closed — freeform follow-ups cancelled; next follow-up scheduled ~24h. ${reason}`,
      metadata: {
        conversationId,
        reason,
        escalationCategory: 'window_closed',
        aiPaused: false,
        nfdDueAt: dueAt.toISOString(),
        nurtureDeliveryState: 'window_blocked',
      },
    });
  }

  /**
   * Cancels scheduled follow-ups / BullMQ jobs when a lead is won or lost.
   * Does NOT pause AI — AI pause is reserved for escalations only.
   */
  async onLeadClosed(
    leadId: string,
    organizationId: string,
    reason: 'won' | 'lost' | 'future',
  ): Promise<void> {
    this.logger.log(
      `Cleaning up follow-up lifecycle for lead ${leadId} (Reason: ${reason})`,
    );

    await this.cancelPendingScheduledFollowups(leadId, organizationId);

    await this.db.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'other',
      description: `Follow-ups cancelled — lead marked ${reason}`,
      metadata: { reason },
    });
  }

  /** Resolve Future stage; create one if the org has none. */
  private async resolveOrCreateFutureStageId(
    organizationId: string,
  ): Promise<string | null> {
    const [byKind] = await this.db.db
      .select({ id: leadStages.id })
      .from(leadStages)
      .where(
        and(
          eq(leadStages.organizationId, organizationId),
          eq(leadStages.kind, 'future'),
        ),
      )
      .limit(1);
    if (byKind) return byKind.id;

    const [byName] = await this.db.db
      .select({ id: leadStages.id })
      .from(leadStages)
      .where(
        and(
          eq(leadStages.organizationId, organizationId),
          or(
            ilike(leadStages.name, '%future%'),
            ilike(leadStages.name, '%nurture%'),
          ),
        ),
      )
      .limit(1);
    if (byName) {
      await this.db.db
        .update(leadStages)
        .set({
          kind: 'future',
          slug: 'future',
          updatedAt: new Date(),
        })
        .where(eq(leadStages.id, byName.id));
      return byName.id;
    }

    const [last] = await this.db.db
      .select({ order: leadStages.order })
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId))
      .orderBy(desc(leadStages.order))
      .limit(1);

    const [created] = await this.db.db
      .insert(leadStages)
      .values({
        organizationId,
        name: 'Future',
        slug: 'future',
        color: '#6366F1',
        order: (last?.order ?? 0) + 10,
        kind: 'future',
      })
      .returning({ id: leadStages.id });

    if (created) {
      this.logger.log(
        `Created Future pipeline stage ${created.id} for org ${organizationId}`,
      );
    }
    return created?.id || null;
  }

  /**
   * Parks a silent lead to Future / nurture later after follow-up cap.
   * Silence ≠ hard Lost — keep the deal open so a later reply continues this lead.
   */
  async markLeadFutureNoResponse(
    leadId: string,
    organizationId: string,
    conversationId?: string,
  ): Promise<void> {
    this.logger.log(
      `Exceeded follow-up cap. Parking lead ${leadId} to Future / nurture later.`,
    );

    // Cancel aggressive chase FUs first (do not use onLeadClosed — that is Won/Lost only).
    await this.cancelPendingScheduledFollowups(leadId, organizationId);

    const futureStageId =
      await this.resolveOrCreateFutureStageId(organizationId);

    if (!futureStageId) {
      this.logger.error(
        `Could not resolve/create Future stage for org ${organizationId}; cannot park lead ${leadId}.`,
      );
      return;
    }

    const [leadRow] = await this.db.db
      .select({
        conversationId: leads.conversationId,
        aiMemory: leads.aiMemory,
        stageId: leads.stageId,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);

    const targetConversationId =
      conversationId || leadRow?.conversationId || undefined;
    const prevMemory = (leadRow?.aiMemory as Partial<AiMemory>) || {};

    await this.db.db
      .update(leads)
      .set({
        stageId: futureStageId,
        // Keep deal open: reply should continue this lead (not spawn Deal #N).
        isOpen: true,
        updatedAt: new Date(),
        aiMemory: {
          ...prevMemory,
          followup_count: 0,
          autoParkedNoResponseAt: new Date().toISOString(),
          autoParkReason: 'NO_RESPONSE_FOLLOWUP_CAP',
        },
      })
      .where(eq(leads.id, leadId));

    const [state] = await this.db.db
      .select({ runtimeContext: leadStates.runtimeContext })
      .from(leadStates)
      .where(eq(leadStates.leadId, leadId))
      .limit(1);

    const dueAt = new Date();
    dueAt.setMonth(dueAt.getMonth() + 1);

    if (state) {
      const ctx = { ...((state.runtimeContext as Record<string, any>) || {}) };
      setSalesMode(ctx, 'nurturing');
      ctx.parkedForLater = true;
      ctx.parkedAt = new Date().toISOString();
      ctx.parkedUntil = dueAt.toISOString();
      ctx.nurtureParkReason = 'NO_RESPONSE_FOLLOWUP_CAP';
      await this.db.db
        .update(leadStates)
        .set({
          runtimeContext: ctx,
          updatedAt: new Date(),
        })
        .where(eq(leadStates.leadId, leadId));
    }

    if (targetConversationId) {
      await this.db.db.insert(messages).values({
        organizationId,
        conversationId: targetConversationId,
        senderType: 'system',
        content: AUTO_PARKED_NO_RESPONSE_MESSAGE,
        isInternal: true,
        metadata: {
          sentBy: 'system',
          reason: 'NO_RESPONSE_FOLLOWUP_CAP',
        },
      });
    }

    void this.domainEvents?.leadStageChanged({ organizationId, leadId, fromStageId: leadRow?.stageId ?? null, toStageId: futureStageId, toStageKind: 'future', source: 'followup_park' });
    await this.db.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'stage_change',
      description:
        'Auto-parked to Future / nurture later after follow-up cap with no response',
      metadata: { reason: 'NO_RESPONSE_FOLLOWUP_CAP', stageId: futureStageId },
    });

    try {
      await this.followupsService.createFollowup(organizationId, {
        leadId,
        dueAt: dueAt.toISOString(),
        type: 'rule_triggered',
        subject: 'Future Nurture Followup',
        aiRationale: 'Auto-parked after follow-up cap with no customer reply',
      });
    } catch (err: any) {
      this.logger.warn(
        `Failed to schedule Future nurture FU for lead ${leadId}: ${err?.message}`,
      );
    }
  }

  /**
   * @deprecated Use markLeadFutureNoResponse — silence parks to Future, not Lost.
   */
  async markLeadLostNoResponse(
    leadId: string,
    organizationId: string,
    conversationId?: string,
  ): Promise<void> {
    return this.markLeadFutureNoResponse(leadId, organizationId, conversationId);
  }

  /**
   * One-shot backfill: move historical 5-FU auto-Lost leads to Future.
   * Skips leads that already have a successor deal (customer replied → Deal #N).
   */
  async migrateAutoLostNoResponseToFuture(options?: {
    dryRun?: boolean;
    organizationId?: string;
    limit?: number;
  }): Promise<{
    matched: number;
    migrated: number;
    skippedSuccessor: number;
    skippedNoFutureStage: number;
    errors: number;
  }> {
    const dryRun = options?.dryRun !== false;
    const limit = options?.limit ?? 500;

    const rows = await this.db.db.execute(sql`
      SELECT DISTINCT ON (l.id)
        l.id AS "leadId",
        l.organization_id AS "organizationId",
        l.conversation_id AS "conversationId",
        l.name AS "leadName",
        l.phone AS "phone"
      FROM leads l
      JOIN lead_stages s ON s.id = l.stage_id
      JOIN messages m ON m.conversation_id = l.conversation_id
      WHERE l.deleted_at IS NULL
        AND l.is_open = false
        AND (s.kind = 'lost' OR LOWER(s.name) LIKE '%lost%')
        AND m.sender_type = 'system'
        AND m.is_internal = true
        AND m.content = ${AUTO_LOST_NO_RESPONSE_MESSAGE}
        ${
          options?.organizationId
            ? sql`AND l.organization_id = ${options.organizationId}`
            : sql``
        }
      ORDER BY l.id, m.created_at DESC
      LIMIT ${limit}
    `);

    const list = rows as any[];
    let migrated = 0;
    let skippedSuccessor = 0;
    let skippedNoFutureStage = 0;
    let errors = 0;

    for (const row of list) {
      try {
        // Successor deal already opened (reply after Lost) → leave old Lost alone.
        const [successor] = await this.db.db
          .select({ id: leads.id })
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, row.organizationId),
              eq(leads.previousLeadId, row.leadId),
              isNull(leads.deletedAt),
            ),
          )
          .limit(1);

        if (successor) {
          skippedSuccessor++;
          this.logger.log(
            `Skip migrate ${row.leadId}: successor deal ${successor.id} exists`,
          );
          continue;
        }

        // Another open deal on same conversation (or phone) → leave Lost.
        if (row.conversationId) {
          const [openOnConv] = await this.db.db
            .select({ id: leads.id })
            .from(leads)
            .where(
              and(
                eq(leads.organizationId, row.organizationId),
                eq(leads.conversationId, row.conversationId),
                eq(leads.isOpen, true),
                isNull(leads.deletedAt),
                sql`${leads.id} <> ${row.leadId}`,
              ),
            )
            .limit(1);
          if (openOnConv) {
            skippedSuccessor++;
            this.logger.log(
              `Skip migrate ${row.leadId}: open deal ${openOnConv.id} on same conversation`,
            );
            continue;
          }
        }

        const futureStageId = await this.resolveOrCreateFutureStageId(
          row.organizationId,
        );

        if (!futureStageId) {
          skippedNoFutureStage++;
          this.logger.warn(
            `Skip migrate ${row.leadId}: could not resolve/create Future stage for org ${row.organizationId}`,
          );
          continue;
        }

        if (dryRun) {
          this.logger.log(
            `[dry-run] Would migrate auto-lost lead ${row.leadName} (${row.leadId}) → Future`,
          );
          migrated++;
          continue;
        }

        await this.markLeadFutureNoResponse(
          row.leadId,
          row.organizationId,
          row.conversationId || undefined,
        );
        migrated++;
      } catch (err: any) {
        errors++;
        this.logger.error(
          `Failed migrating auto-lost lead ${row.leadId}: ${err?.message}`,
        );
      }
    }

    return {
      matched: list.length,
      migrated,
      skippedSuccessor,
      skippedNoFutureStage,
      errors,
    };
  }
}
