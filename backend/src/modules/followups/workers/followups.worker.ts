import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import { FollowupRulesEngineService } from '../followup-rules-engine.service.js';
import { FollowupContactService, AGENT_MESSAGE_SQL } from '../followup-contact.service.js';
import { isVendorOrStopLabelled } from '../../vendors/vendor-guard.js';
import type { FollowupProductSuggestion } from '../followup-message-generator.service.js';
import { decideFollowupSend, ladderDelayHours, silenceStreakStart } from '../utils/followup-contact-guard.util.js';
import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Logger, Inject, Optional, forwardRef, OnModuleInit } from '@nestjs/common';
import { AiStopLabelsService } from '../../inbox/ai-stop-labels/ai-stop-labels.service.js';
import { isSellMode } from '../../ai/services/orchestration-v2/customer-type-mode.util.js';
import { customerTypeModeForLead } from '../../ai/services/segment-playbooks/customer-type-mode.query.js';
import { looksLikeAutoReply, notAutoReplySql } from '../../ai/utils/auto-reply.util.js';
import { ColdLeadScannerService } from '../cold-lead-scanner.service.js';
import { FollowupRuleGuardService } from '../followup-rule-guard.service.js';
import { AutoLostScannerService } from '../auto-lost-scanner.service.js';
import { MissedTaskFallbackService } from '../missed-task-fallback.service.js';
import { NotOnWhatsappTaggerService } from '../not-on-whatsapp-tagger.service.js';
import { SilentLeadScannerService } from '../silent-lead-scanner.service.js';
import { FollowupBucketService } from '../followup-bucket.service.js';
import { BUCKET_JOB_PRIORITY, type FollowupBucket } from '../utils/followup-bucket.util.js';
import { InboundStuckScannerService } from '../inbound-stuck-scanner.service.js';
import { OpenLeadBackfillService } from '../open-lead-backfill.service.js';
import { NurtureChannelSettingsService } from '../../nurture/services/nurture-channel-settings.service.js';
import { NurturePlaybookService } from '../../nurture/services/nurture-playbook.service.js';
import { NurtureEvolutionBridgeService } from '../../nurture/services/nurture-evolution-bridge.service.js';

import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leadFollowups,
  leads,
  leadStages,
} from '../../../core/database/schema/leads.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { resolveFollowupPolicy } from '../utils/resolve-followup-policy.util.js';
import {
  findHomeCurrencyFigures,
  followupTextForExportBuyer,
  isExportPhone,
  resolveExportPricing,
  stripHomeCurrencyFromCaption,
} from '../../products/export-price.util.js';
import { eq, desc, ilike, and, or, isNull, sql, inArray, gt } from 'drizzle-orm';
import { followupCampaigns, followupRules, leadActivities, leadNotes } from '../../../core/database/schema/leads.js';
import { followupEmailChannel } from '../utils/followup-email-channel.util.js';
import { historyLineText } from '../../ai/utils/history-line.util.js';
import { buildLeadBackground } from '../../ai/utils/lead-background-context.util.js';
import { collectInternalItems } from '../../ai/services/orchestration-v2/lead-context-blocks.util.js';
import { buildOpenCommitmentsBlock } from '../../ai/services/orchestration-v2/open-commitments.util.js';
import { loadOpenCommitments } from '../../ai/services/orchestration-v2/open-commitments.loader.js';
import { requeueMemoryExtraction } from '../../ai/utils/memory-extraction-job.util.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { FollowupLifecycleService } from '../followup-lifecycle.service.js';
import { FollowupCampaignsService } from '../followup-campaigns.service.js';
import { FollowupRateLimiterService, type FollowupSendChannel, type FollowupRateLimitOverrides } from '../followup-rate-limiter.service.js';
import { delayMsUntilFollowupWindow } from '../utils/followup-send-window.util.js';
import { FollowupsService } from '../followups.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import {
  jitteredIntervalDueAt,
  jitteredDueAtImmediate,
  jitteredDueAtEvolutionBridge,
  resolveSessionKeeperNextDue,
  isInSessionLastChanceWindow,
  isSessionKeeperLastChanceFollowup,
  SESSION_KEEPER_LAST_CHANCE_SUBJECT,
} from '../utils/followup-dispatch.util.js';
import {
  FollowupMessageGeneratorService,
  DEFAULT_FOLLOWUP_NUDGE,
  isGenericPlannedMessage,
} from '../followup-message-generator.service.js';
import { mergeFollowupSharedProductIds } from '../utils/followup-product-suggest.util.js';
import { campaignFollowupDueAt } from '../utils/followup-campaign-schedule.util.js';
import {
  looksLikePlaybookInstructionLeak,
  safePlaybookCustomerFallback,
} from '../../nurture/utils/playbook-instruction-leak.util.js';
import { introducesUnplannedCommitment } from '../utils/followup-polish-safety.util.js';
import { safeOutboundCustomerText } from '../../inbox/utils/parse-outbound-content.util.js';
import { WhatsappTemplatesService } from '../../evolution/services/whatsapp-templates.service.js';
import { WhatsappTemplateSendService } from '../../evolution/services/whatsapp-template-send.service.js';
import { purposesForFollowup } from '../../evolution/utils/whatsapp-template.util.js';
import { pickTemplateFollowup, TEMPLATE_REPEAT_DAYS } from '../utils/template-followup.util.js';
import {
  hasMoneyFigure,
  isHandedOverToTeam,
  templateAsksKnown,
} from '../utils/template-known-question.util.js';
import { LeadKnowledgeService } from '../context-v3/lead-knowledge.service.js';
import { FollowupContextDrafterService } from '../context-v3/followup-context-drafter.service.js';
import { FollowupsV3SettingsService } from '../context-v3/followups-v3-settings.service.js';
import { isWinbackFollowup } from '../context-v3/winback.service.js';
import { DROPPED_TEMPLATE_VALUE } from '../../evolution/utils/whatsapp-template.util.js';
import {
  buildMarketingPromptBlock,
  marketingCaption,
  pickChosenMaterial,
  type MarketingMaterialCandidate,
} from '../../marketing-materials/marketing-materials.util.js';
import {
  loadOrgTimezone,
} from '../../../shared/utils/org-timezone.util.js';

/** Unflagged customer messages read per page when checking for an auto-reply-only chat. */
const AUTO_REPLY_SCAN_PAGE = 200;

@Processor('followups', { concurrency: 10 })
export class FollowupsWorker extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(FollowupsWorker.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followupsService: FollowupsService,
    private readonly followupLifecycle: FollowupLifecycleService,
    @Inject(forwardRef(() => FollowupCampaignsService))
    private readonly campaignsService: FollowupCampaignsService,
    private readonly rateLimiter: FollowupRateLimiterService,
    private readonly coldLeadScanner: ColdLeadScannerService,
    private readonly autoLostScanner: AutoLostScannerService,
    private readonly silentLeadScanner: SilentLeadScannerService,
    private readonly bucketService: FollowupBucketService,
    private readonly inboundStuckScanner: InboundStuckScannerService,
    private readonly openLeadBackfill: OpenLeadBackfillService,
    private readonly messageGenerator: FollowupMessageGeneratorService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    @InjectQueue('followups') private readonly followupsQueue: Queue,
    @InjectQueue('memory-extraction')
    private readonly memoryExtractionQueue: Queue,
    @Inject(forwardRef(() => NurtureChannelSettingsService))
    private readonly channelSettingsService: NurtureChannelSettingsService,
    @Inject(forwardRef(() => NurturePlaybookService))
    private readonly playbookService: NurturePlaybookService,
    @Inject(forwardRef(() => NurtureEvolutionBridgeService))
    private readonly evolutionBridge: NurtureEvolutionBridgeService,
    private readonly contactFacts: FollowupContactService,
    @Optional() private readonly aiStopLabels?: AiStopLabelsService,
    @Optional() private readonly ruleGuard?: FollowupRuleGuardService,
    @Optional()
    @Inject(forwardRef(() => WhatsappTemplatesService))
    private readonly whatsappTemplates?: WhatsappTemplatesService,
    @Optional()
    @Inject(forwardRef(() => WhatsappTemplateSendService))
    private readonly templateSender?: WhatsappTemplateSendService,
    @Optional() private readonly missedTaskFallback?: MissedTaskFallbackService,
    @Optional() private readonly notOnWhatsappTagger?: NotOnWhatsappTaggerService,
    @Optional() private readonly rulesEngine?: FollowupRulesEngineService,
    // Chat brain v3 P14: off unless organizations.settings.followupsV3 turns it on.
    @Optional() private readonly v3Drafter?: FollowupContextDrafterService,
    @Optional() private readonly v3Settings?: FollowupsV3SettingsService,
    @Optional() private readonly leadKnowledge?: LeadKnowledgeService,
  ) {
    super();
  }

  async onModuleInit() {
    this.logger.log(
      'Initializing repeatable background cron jobs in BullMQ...',
    );
    setTimeout(async () => {
      try {
        // 1. Cold lead scanner cron: every hour on the hour
        await this.followupsQueue.add(
          'cold-lead-scan',
          {},
          {
            repeat: {
              pattern: '0 * * * *', // every hour on the hour
            },
            jobId: 'cold-lead-scanner',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );

        // 2. Auto-lost scanner cron: every hour at 30 minutes
        await this.followupsQueue.add(
          'auto-lost-scan',
          {},
          {
            repeat: {
              pattern: '30 * * * *', // every hour at 30 minutes
            },
            jobId: 'auto-lost-scanner',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );

        // 3. Inbound stuck scanner cron: every 15 minutes
        await this.followupsQueue.add(
          'inbound-stuck-scan',
          {},
          {
            repeat: {
              pattern: '*/15 * * * *', // every 15 minutes
            },
            jobId: 'inbound-stuck-scanner',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );

        // 4. Open-lead backfill (NFD + FU) — every 2h; no-ops unless enabled.
        // Small batches + send-time Evolution limiter keep personal WA safe.
        await this.followupsQueue.add(
          'open-lead-backfill',
          {},
          {
            repeat: {
              pattern: '15 */2 * * *', // :15 every 2 hours
            },
            jobId: 'open-lead-backfill-scanner',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        // 5. Silent lead → agent task (§10bf): every 10 minutes.
        await this.followupsQueue.add(
          'silent-lead-scan',
          {},
          {
            repeat: {
              pattern: '*/10 * * * *',
            },
            jobId: 'silent-lead-scanner',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        // 6. Missed task → DoubleTick fallback (PRD 2026-10-25): every 30 minutes; no-op unless enabled.
        await this.followupsQueue.add(
          'missed-task-fallback',
          {},
          {
            repeat: {
              pattern: '5,35 * * * *',
            },
            jobId: 'missed-task-fallback-scanner',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        // 7. Not in WhatsApp auto-tag: every 15 minutes, orgs that switched it on. Tags only after
        // WhatsApp confirms the number has no account (a failed send alone never tags).
        await this.followupsQueue.add(
          'not-on-whatsapp-tag',
          {},
          {
            repeat: {
              pattern: '7,22,37,52 * * * *',
            },
            jobId: 'not-on-whatsapp-tagger',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        // 8. Follow-up rules (AI Orchestration → Follow-ups → Rules): every 15 minutes.
        await this.followupsQueue.add(
          'followup-rules-scan',
          {},
          {
            repeat: {
              pattern: '3,18,33,48 * * * *',
            },
            jobId: 'followup-rules-engine',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        this.logger.log('Successfully registered repeatable scanner cron jobs.');
      } catch (err: any) {
        this.logger.error(`Failed to register repeatable jobs: ${err.message}`);
      }
    }, 5000);
  }

  async process(job: Job) {
    if (job.name === 'process-delayed-followup') {
      await this.processFollowup(job.data);
    } else if (job.name === 'cold-lead-scan') {
      this.logger.debug('Executing cold lead safety-net scan job...');
      await this.coldLeadScanner.scanColdLeads();
    } else if (job.name === 'auto-lost-scan') {
      this.logger.debug('Executing auto-lost scanner job...');
      await this.autoLostScanner.scanAutoLost();
    } else if (job.name === 'inbound-stuck-scan') {
      this.logger.debug('Executing inbound-stuck scanner job...');
      await this.inboundStuckScanner.scanStuckInbound();
    } else if (job.name === 'silent-lead-scan') {
      this.logger.debug('Executing silent-lead scanner job...');
      await this.silentLeadScanner.scanSilentLeads();
    } else if (job.name === 'missed-task-fallback') {
      this.logger.debug('Executing missed-task fallback job...');
      await this.missedTaskFallback?.runAll();
    } else if (job.name === 'not-on-whatsapp-tag') {
      this.logger.debug('Executing Not-in-WhatsApp tagger job...');
      await this.notOnWhatsappTagger?.runAll();
    } else if (job.name === 'followup-rules-scan') {
      this.logger.debug('Executing follow-up rules engine job...');
      await this.rulesEngine?.runAll();
    } else if (job.name === 'open-lead-backfill') {
      this.logger.debug('Executing open-lead backfill job...');
      await this.openLeadBackfill.runBackfill();
    }
  }

  /**
   * True when the contact has written at least once and every message they sent is an automated
   * business reply (flagged at ingest, or — for history saved before the flag — matching the
   * auto-reply text patterns). A chat where the customer never wrote at all (form / import leads)
   * is not "only auto-replies".
   *
   * Flagged auto-replies are skipped in SQL, so only unflagged messages are read — newest first,
   * page by page, until one from a person turns up. No fixed cap: a person who wrote once and was
   * then buried under their own bot's replies is still found.
   */
  private async onlyAutoRepliesFromCustomer(conversationId: string): Promise<boolean> {
    if (!conversationId) return false;
    const fromCustomer = and(
      eq(messages.conversationId, conversationId),
      eq(messages.senderType, 'customer'),
      eq(messages.isInternal, false),
      isNull(messages.deletedAt),
    );
    const [any] = await this.db.db
      .select({ id: messages.id })
      .from(messages)
      .where(fromCustomer)
      .limit(1);
    if (!any) return false;
    for (let offset = 0; ; offset += AUTO_REPLY_SCAN_PAGE) {
      const rows = await this.db.db
        .select({ content: messages.content })
        .from(messages)
        .where(and(fromCustomer, notAutoReplySql('messages')))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(AUTO_REPLY_SCAN_PAGE)
        .offset(offset);
      if (rows.some((r) => !looksLikeAutoReply(r.content))) return false;
      if (rows.length < AUTO_REPLY_SCAN_PAGE) return true;
    }
  }

  /**
   * A rule follow-up that carries the owner's text: 'as_written' when the rule's "AI customizes" is
   * off (no polish), 'polish' when on; null for every other follow-up (or a rule without text).
   */
  private async ruleOwnText(followup: {
    type: string;
    plannedMessage: string | null;
    triggeredByRuleId?: string | null;
  }): Promise<'as_written' | 'polish' | null> {
    if (followup.type !== 'rule_triggered' || !followup.triggeredByRuleId) return null;
    if (!followup.plannedMessage?.trim() || isGenericPlannedMessage(followup.plannedMessage)) return null;
    const [rule] = await this.db.db
      .select({ aiAssisted: followupRules.aiAssisted })
      .from(followupRules)
      .where(eq(followupRules.id, followup.triggeredByRuleId))
      .limit(1);
    if (!rule) return null;
    return rule.aiAssisted ? 'polish' : 'as_written';
  }

  /**
   * Due agent-set NFD → open a human task. Policy / silence-cap / auto-send
   * must not run: those cancelled the row before the task existed.
   */
  private async openHumanInitiatedDueTask(
    data: {
      followupId: string;
      organizationId: string;
      leadId: string;
      conversationId: string;
    },
    followup: typeof leadFollowups.$inferSelect,
  ) {
    const [leadRow] = await this.db.db
      .select({
        name: leads.name,
        assignedUserId: leads.assignedUserId,
        stageKind: leadStages.kind,
        stageName: leadStages.name,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(eq(leads.id, data.leadId))
      .limit(1);

    const stageNameLower = leadRow?.stageName?.toLowerCase() || '';
    const isTerminalWonLost =
      leadRow?.stageKind === 'won' ||
      leadRow?.stageKind === 'lost' ||
      stageNameLower.includes('won') ||
      stageNameLower.includes('lost');

    if (!leadRow || isTerminalWonLost) {
      await this.db.db
        .update(leadFollowups)
        .set({ status: 'completed', completedAt: new Date() })
        .where(eq(leadFollowups.id, data.followupId));
      await this.followupsService.refreshNfdCache(data.leadId);
      return;
    }

    let convAssigned: string | null = null;
    if (data.conversationId) {
      const [convRow] = await this.db.db
        .select({ assignedUserId: conversations.assignedUserId })
        .from(conversations)
        .where(eq(conversations.id, data.conversationId))
        .limit(1);
      convAssigned = convRow?.assignedUserId || null;
    }

    await this.escalationTasks.onScheduledFollowupDue({
      organizationId: data.organizationId,
      leadId: data.leadId,
      conversationId: data.conversationId || null,
      assignedUserId: convAssigned || leadRow.assignedUserId || null,
      leadName: leadRow.name || 'Lead',
      followupId: followup.id,
      subject: followup.subject,
      dueAt: followup.dueAt,
    });

    this.logger.log(
      `Followup ${followup.id}: human_initiated → agent task (skipped policy/cap)`,
    );
  }

  private async processFollowup(data: {
    followupId: string;
    organizationId: string;
    leadId: string;
    conversationId: string;
  }) {
    this.logger.debug(
      `Processing delayed followup ${data.followupId} for lead ${data.leadId}`,
    );
    // Follow-ups switched off for the org (colony workspaces, Super Admin → Modules): nothing is sent.
    if (!(await orgModuleOn(this.db.db, data.organizationId, 'followups'))) return;

    const [followup] = await this.db.db
      .select()
      .from(leadFollowups)
      .where(eq(leadFollowups.id, data.followupId));

    if (!followup) {
      this.logger.warn(
        `Followup ${data.followupId} not found. It may have been deleted.`,
      );
      return;
    }

    if (followup.status !== 'scheduled') {
      this.logger.debug(
        `Followup ${data.followupId} is no longer scheduled (status: ${followup.status}). Skipping.`,
      );
      return;
    }

    // Agent-set NFD: open a human task on the due day. Never run provider
    // policy, silence-cap, or auto-send — those cancelled Messenger/DT and
    // capped leads before the task was created.
    if (followup.type === 'human_initiated') {
      await this.openHumanInitiatedDueTask(data, followup);
      return;
    }

    // AI credits used up (or the org must use its own AI key and has none): AI is off, so no
    // automatic follow-up goes out (it would skip polish and the checks). Park it and look again
    // in 6 hours; it goes out once credits are added or the month resets.
    const aiStop = await Promise.resolve(this.aiCore.aiStopReason?.(data.organizationId) ?? null).catch(() => null);
    if (aiStop) {
      this.logger.log(`Followup ${followup.id} parked 6h: AI is off for the org (${aiStop})`);
      try {
        const job = await this.followupsQueue.getJob(`followup-${followup.id}`);
        if (job) await job.remove();
      } catch {}
      await this.followupsQueue.add('process-delayed-followup', data, {
        delay: 6 * 60 * 60 * 1000,
        jobId: `followup-${followup.id}`,
      });
      return;
    }

    // A chat label on the org's AI stop list ("Auto-Reply", "Non-Stone Business", …) means no AI
    // messages at all — follow-ups included, even though a plain AI pause lets them through.
    if (this.aiStopLabels) {
      const [chat] = await this.db.db
        .select({ labels: conversations.labels })
        .from(conversations)
        .innerJoin(leads, eq(leads.conversationId, conversations.id))
        .where(eq(leads.id, data.leadId))
        .limit(1);
      const stopLabel = chat
        ? await this.aiStopLabels.stoppedBy(data.organizationId, chat.labels)
        : null;
      if (stopLabel) {
        this.logger.log(`Followup ${followup.id} cancelled: stop label "${stopLabel}"`);
        await this.db.db
          .update(leadFollowups)
          .set({ status: 'cancelled', outcome: 'ai_stop_label', updatedAt: new Date() })
          .where(eq(leadFollowups.id, followup.id));
        await this.followupsService.refreshNfdCache(data.leadId);
        return;
      }
    }

    // Follow-ups queued before the lead was typed as a vendor / supplier (collect or ignore mode)
    // are cancelled here rather than sent — the engine must never pitch to a supplier.
    const typeMode = await customerTypeModeForLead(this.db, data.organizationId, data.leadId);
    const vendorGuard = isSellMode(typeMode)
      ? await isVendorOrStopLabelled(this.db, data.organizationId, {
          leadId: data.leadId,
          conversationId: data.conversationId,
        })
      : null;
    if (vendorGuard?.vendor) {
      this.logger.log(`Followup ${followup.id} cancelled: ${vendorGuard.reason} (no follow-ups to vendors)`);
      await this.db.db
        .update(leadFollowups)
        .set({ status: 'cancelled', outcome: 'vendor', updatedAt: new Date() })
        .where(eq(leadFollowups.id, followup.id));
      await this.followupsService.refreshNfdCache(data.leadId);
      return;
    }
    if (!isSellMode(typeMode)) {
      this.logger.log(
        `Followup ${followup.id} cancelled: customer type mode is "${typeMode}" (no sales follow-ups)`,
      );
      await this.db.db
        .update(leadFollowups)
        .set({ status: 'cancelled', outcome: 'customer_type_mode', updatedAt: new Date() })
        .where(eq(leadFollowups.id, followup.id));
      await this.followupsService.refreshNfdCache(data.leadId);
      return;
    }

    // The contact's only "replies" are their own WhatsApp Business bot ("Thank you for contacting…").
    // Each AI follow-up triggers another auto-reply, which made the lead look active and queued the
    // next follow-up — an endless bot-to-bot loop (seen 17 Oct 2026). No person has ever written, so
    // no automated follow-up is sent; a human can still message them.
    if (await this.onlyAutoRepliesFromCustomer(data.conversationId)) {
      this.logger.log(`Followup ${followup.id} cancelled: customer has only sent auto-replies`);
      await this.db.db
        .update(leadFollowups)
        .set({ status: 'cancelled', outcome: 'only_auto_replies', updatedAt: new Date() })
        .where(eq(leadFollowups.id, followup.id));
      await this.followupsService.refreshNfdCache(data.leadId);
      return;
    }

    const audienceGate = await this.campaignsService.shouldAllowAutoSend(
      data.organizationId,
      followup,
    );
    if (!audienceGate.ok) {
      this.logger.log(
        `Followup ${followup.id} cancelled: ${audienceGate.outcome}`,
      );
      await this.db.db
        .update(leadFollowups)
        .set({
          status: 'cancelled',
          outcome: audienceGate.outcome,
          updatedAt: new Date(),
        })
        .where(eq(leadFollowups.id, followup.id));
      await this.followupsService.refreshNfdCache(data.leadId);
      return;
    }

    // Email channel (migration 0373): an email follow-up campaign mails its template instead of
    // sending a WhatsApp message. The guards above (vendor, stop label, audience) still apply.
    if ((followup as any).campaignId) {
      const [fc] = await this.db.db
        .select({ channel: followupCampaigns.channel, emailTemplateId: followupCampaigns.emailTemplateId })
        .from(followupCampaigns)
        .where(eq(followupCampaigns.id, (followup as any).campaignId))
        .limit(1);
      if (fc?.channel === 'email') {
        const send = followupEmailChannel.get();
        const out = send
          ? await send({
              organizationId: data.organizationId,
              leadId: data.leadId,
              followupCampaignId: (followup as any).campaignId,
              emailTemplateId: fc.emailTemplateId,
            }).catch((err: any) => ({ ok: false, outcome: `email_failed: ${String(err?.message || err).slice(0, 80)}` }))
          : { ok: false, outcome: 'email_channel_unavailable' };
        this.logger.log(`Followup ${followup.id}: email step → ${out.outcome}`);
        await this.db.db
          .update(leadFollowups)
          .set({
            status: out.ok ? 'sent' : 'cancelled',
            outcome: out.outcome.slice(0, 100),
            completedAt: out.ok ? new Date() : null,
            updatedAt: new Date(),
          })
          .where(eq(leadFollowups.id, followup.id));
        if (out.ok && data.conversationId) {
          await this.scheduleNextIfSilent({ ...data, conversationId: data.conversationId, campaignId: (followup as any).campaignId });
        }
        await this.followupsService.refreshNfdCache(data.leadId);
        return;
      }
    }

    // §10bh follow-up buckets: a cold lead's queued AI follow-up is cancelled instead of spending the
    // send quota (broadcast only). Campaign follow-ups are the owner's explicit choice — exempt.
    let bucket: FollowupBucket | null = null;
    if (!(followup as any).campaignId && !isWinbackFollowup(followup)) {
      bucket = await this.bucketService.bucketForLead(data.organizationId, data.leadId);
      if (bucket === 'cold') {
        this.logger.log(`Followup ${followup.id} cancelled: lead is in the cold bucket (broadcast only)`);
        await this.db.db
          .update(leadFollowups)
          .set({ status: 'cancelled', outcome: 'cold_bucket', updatedAt: new Date() })
          .where(eq(leadFollowups.id, followup.id));
        await this.followupsService.refreshNfdCache(data.leadId);
        return;
      }
    }

    try {
      // 1. Resolve messaging policy pre-flight check (Evolution vs DoubleTick, etc.)
      let resolvedPolicyDecision = 'AUTO_FOLLOWUP_PLAYBOOK';
      /** DoubleTick window closed + "send template": goes through every guard below, then sends a template. */
      let templateMode = false;
      if (data.conversationId) {
        const policy = await this.followupLifecycle.resolveMessagingPolicy(
          data.leadId,
          data.conversationId,
        );
        resolvedPolicyDecision = policy.decision;
        templateMode = policy.decision === 'TEMPLATE' && !!this.templateSender;
        if (
          policy.decision !== 'AUTO_FOLLOWUP_FAST' &&
          policy.decision !== 'AUTO_FOLLOWUP_PLAYBOOK' &&
          !templateMode
        ) {
          this.logger.warn(
            `Followup ${followup.id} policy=${policy.decision}. Reason: ${policy.reason}`,
          );

          // Evolution bridge: do NOT cancel first — rate-limit may reschedule.
          if (policy.decision === 'CONTINUE_ON_EVOLUTION') {
            const bridgeResult = await this.evolutionBridge.executeBridge({
              organizationId: data.organizationId,
              leadId: data.leadId,
              conversationId: data.conversationId,
              followupId: followup.id,
              plannedBody: followup.plannedMessage,
            });
            this.logger.log(
              `Evolution bridge for followup ${followup.id}: ${bridgeResult.reason}`,
            );
            if (bridgeResult.reason === 'rate_limited') {
              // Still scheduled; NFD refreshed inside bridge helper
              return;
            }
            if (!bridgeResult.ok) {
              await this.db.db
                .update(leadFollowups)
                .set({
                  status: 'cancelled',
                  outcome: bridgeResult.reason || policy.reason || 'Evolution bridge failed',
                  updatedAt: new Date(),
                })
                .where(eq(leadFollowups.id, followup.id));
            }
            await this.followupsService.refreshNfdCache(data.leadId);
            return;
          }

          // Mark this followup as cancelled for other non-auto policies
          await this.db.db
            .update(leadFollowups)
            .set({ status: 'cancelled', outcome: policy.reason || `Suppressed by policy: ${policy.decision}` })
            .where(eq(leadFollowups.id, followup.id));

          if (policy.decision === 'ESCALATE_HUMAN') {
            await this.followupLifecycle.routeToWindowClosedEscalation(
              data.leadId,
              data.organizationId,
              data.conversationId,
              policy.reason || '24hr window closed — needs template or human',
            );
            await this.db.db
              .update(leads)
              .set({ nurtureDeliveryState: 'human_required', updatedAt: new Date() })
              .where(eq(leads.id, data.leadId));
            // routeToWindowClosedEscalation already snoozes NFD — do not refreshNfdCache
            return;
          } else if (policy.decision === 'SNOOZE_UNTIL_WINDOW') {
            const nfdDueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
            await this.db.db
              .update(leads)
              .set({
                nurtureDeliveryState: 'window_blocked',
                nfdDueAt,
                updatedAt: new Date(),
              })
              .where(eq(leads.id, data.leadId));
            return;
          } else if (policy.decision === 'TEMPLATE') {
            // Template sending not wired in this process — wait for the customer instead.
            this.logger.log(`Template follow-up unavailable for lead ${data.leadId}; snoozing`);
            const nfdDueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
            await this.db.db
              .update(leads)
              .set({
                nurtureDeliveryState: 'window_blocked',
                nfdDueAt,
                updatedAt: new Date(),
              })
              .where(eq(leads.id, data.leadId));
            return;
          }
          await this.followupsService.refreshNfdCache(data.leadId);
          return;
        }
      }

      // Fetch lead to check limits and status
      const [lead] = await this.db.db
        .select({
          id: leads.id,
          aiMemory: leads.aiMemory,
          stageName: leadStages.name,
          stageKind: leadStages.kind,
        })
        .from(leads)
        .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
        .where(eq(leads.id, data.leadId));

      const stageNameLower = lead?.stageName?.toLowerCase() || '';
      const isTerminalWonLost =
        lead?.stageKind === 'won' ||
        lead?.stageKind === 'lost' ||
        stageNameLower.includes('won') ||
        stageNameLower.includes('lost');
      const isFutureParked =
        lead?.stageKind === 'future' ||
        stageNameLower.includes('future') ||
        stageNameLower.includes('nurture');

      // P14 win-back: an approved win-back is the one follow-up a lost lead may get (win-back on).
      const winbackAllowed =
        !!lead &&
        isWinbackFollowup(followup) &&
        lead.stageKind !== 'won' &&
        !stageNameLower.includes('won') &&
        !!(await this.v3Settings?.on(data.organizationId, 'winBack'));
      if (!lead || (isTerminalWonLost && !winbackAllowed)) {
        // If lead is already won/lost, complete the followup and ignore
        await this.db.db
          .update(leadFollowups)
          .set({ status: 'completed', completedAt: new Date() })
          .where(eq(leadFollowups.id, data.followupId));
        await this.followupsService.refreshNfdCache(data.leadId);
        return;
      }

      // follow-up-fix 2026-10-05 — don't disturb the customer:
      //  · their last message is unanswered → agent task, not an AI "checking in";
      //  · a person on the team messaged / called recently → wait;
      //  · daily limit per customer (session-keeper window nudges exempt from the daily limit).
      if (data.conversationId) {
        const guardPolicy = await this.getFollowupPolicy(data.organizationId);
        const facts = await this.contactFacts.facts(data.organizationId, data.leadId, data.conversationId);
        const decision = decideFollowupSend(
          resolvedPolicyDecision === 'AUTO_FOLLOWUP_FAST'
            ? { ...guardPolicy, maxPerDay: Number.MAX_SAFE_INTEGER }
            : guardPolicy,
          facts,
        );
        if (decision.action === 'defer') {
          this.logger.log(
            `Followup ${followup.id} deferred to ${decision.until.toISOString()} (${decision.reason}) for lead ${data.leadId}`,
          );
          await this.followupsService.deferFollowup(
            data.organizationId,
            followup.id,
            decision.until,
            `deferred: ${decision.reason.replace(/_/g, ' ')}`,
          );
          return;
        }
        if (decision.action === 'agent_task') {
          await this.openCustomerWaitingTask(data, lead);
          await this.db.db
            .update(leadFollowups)
            .set({ status: 'cancelled', outcome: 'customer waiting: agent task', updatedAt: new Date() })
            .where(eq(leadFollowups.id, followup.id));
          await this.followupsService.refreshNfdCache(data.leadId);
          return;
        }
        // F4: the chat is with the team (AI paused, hand-over task open) → no automatic sales
        // follow-up unless the business allows it. Checked again in a day.
        if (
          !guardPolicy.followupsOnHandedOverChats &&
          (await isHandedOverToTeam(this.db.db, data.organizationId, data.conversationId).catch(() => false))
        ) {
          this.logger.log(`Followup ${followup.id}: chat handed to the team (open hand-over task); waiting`);
          await this.followupsService.deferFollowup(
            data.organizationId,
            followup.id,
            new Date(Date.now() + 24 * 60 * 60 * 1000),
            'deferred: chat handed to the team',
          );
          return;
        }
      }

      // Count customer messages to check if outbound-only
      const [customerMsgCountRow] = await this.db.db
        .select({ count: sql<number>`count(*)::int` })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, data.conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        );
      const customerMsgCount = Number(customerMsgCountRow?.count) || 0;
      const followupPolicy = await this.getFollowupPolicy(data.organizationId);
      const maxFollowups = followupPolicy.maxAttempts;

      // Count only followups sent AFTER the customer's last reply (consecutive silence streak)
      const followupCount = await this.countFollowupsSinceLastCustomerReply(
        lead.id,
        data.conversationId,
      );

      // Already in Future/nurture — allow scheduled nurture FUs, do not re-cap-park.
      if (!isFutureParked && followupCount >= maxFollowups) {
        this.logger.warn(
          `Lead ${lead.id} reached or exceeded ${maxFollowups} consecutive followups since last customer reply (${customerMsgCount === 0 ? 'outbound-only' : 'engaged'}). Parking to Future / nurture later.`,
        );
        await this.followupLifecycle.markLeadFutureNoResponse(
          data.leadId,
          data.organizationId,
          data.conversationId,
        );
        return;
      }

      // We have a valid due followup. Send the message!
      let followupSharedProductIds: string[] = [];
      let resetSharedProductIds = false;
      if (data.conversationId) {
        // Silence followups still send while AI is paused — pause only blocks live
        // inbound AI replies. Soft/manual pause must not leave the lead cold.
        const [conv] = await this.db.db
          .select({ aiStatus: conversations.aiStatus })
          .from(conversations)
          .where(eq(conversations.id, data.conversationId));

        if (!conv) {
          this.logger.warn(
            `Followup ${followup.id} suppressed: conversation ${data.conversationId} missing. Cancelling.`,
          );
          await this.db.db
            .update(leadFollowups)
            .set({ status: 'cancelled' })
            .where(eq(leadFollowups.id, data.followupId));
          await this.followupsService.refreshNfdCache(data.leadId);
          return;
        }

        if (conv.aiStatus !== 'active') {
          this.logger.log(
            `Followup ${followup.id}: conversation ${data.conversationId} is ` +
              `${conv.aiStatus}; sending silence followup anyway.`,
          );
        }

        // WhatsApp / Instagram Instance Status & AI Mode Check
        let instanceAiMode: string | null = null;
        let providerInstanceId: string | null = null;
        // Only Evolution (personal WA) is throttled. DT / Insta / Messenger = immediate.
        let sendChannel: FollowupSendChannel = 'official';
        let rateLimitOverrides: FollowupRateLimitOverrides | undefined;
        let instanceFollowupsEnabled = true;
        let followupStartTime: string | null = null;
        let followupEndTime: string | null = null;
        let followupTimezone: string | null = null;
        const [lastMessage] = await this.db.db
          .select({ metadata: messages.metadata })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, data.conversationId),
              sql`messages.metadata->>'providerInstanceId' IS NOT NULL`,
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(1);

        const val = lastMessage?.metadata?.providerInstanceId;
        providerInstanceId = typeof val === 'string' ? val : null;

        if (providerInstanceId) {
          const [whatsappInst] = await this.db.db
            .select({
              aiMode: whatsappInstances.aiMode,
              provider: whatsappInstances.provider,
              followupsEnabled: whatsappInstances.followupsEnabled,
              followupMaxPerHour: whatsappInstances.followupMaxPerHour,
              followupMinGapSeconds: whatsappInstances.followupMinGapSeconds,
              followupMaxPerDay: whatsappInstances.followupMaxPerDay,
              followupStartTime: whatsappInstances.followupStartTime,
              followupEndTime: whatsappInstances.followupEndTime,
              followupTimezone: whatsappInstances.followupTimezone,
            })
            .from(whatsappInstances)
            .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
            .limit(1);

          if (whatsappInst) {
            instanceAiMode = whatsappInst.aiMode;
            instanceFollowupsEnabled = whatsappInst.followupsEnabled !== false;
            followupStartTime = whatsappInst.followupStartTime || null;
            followupEndTime = whatsappInst.followupEndTime || null;
            followupTimezone = whatsappInst.followupTimezone || null;
            rateLimitOverrides = {
              maxPerHour: whatsappInst.followupMaxPerHour,
              minGapSeconds: whatsappInst.followupMinGapSeconds,
              maxPerDay: whatsappInst.followupMaxPerDay,
            };
            if (
              String(whatsappInst.provider || '')
                .toLowerCase()
                .includes('evolution')
            ) {
              sendChannel = 'evolution';
            }
          } else {
            const [instaInst] = await this.db.db
              .select({
                aiMode: instagramInstances.aiMode,
                followupsEnabled: instagramInstances.followupsEnabled,
                followupMaxPerHour: instagramInstances.followupMaxPerHour,
                followupMinGapSeconds: instagramInstances.followupMinGapSeconds,
                followupMaxPerDay: instagramInstances.followupMaxPerDay,
                followupStartTime: instagramInstances.followupStartTime,
                followupEndTime: instagramInstances.followupEndTime,
                followupTimezone: instagramInstances.followupTimezone,
              })
              .from(instagramInstances)
              .where(eq(instagramInstances.id, providerInstanceId))
              .limit(1);
            if (instaInst) {
              instanceAiMode = instaInst.aiMode;
              instanceFollowupsEnabled = instaInst.followupsEnabled !== false;
              followupStartTime = instaInst.followupStartTime || null;
              followupEndTime = instaInst.followupEndTime || null;
              followupTimezone = instaInst.followupTimezone || null;
              rateLimitOverrides = {
                maxPerHour: instaInst.followupMaxPerHour,
                minGapSeconds: instaInst.followupMinGapSeconds,
                maxPerDay: instaInst.followupMaxPerDay,
              };
              sendChannel = 'official';
            } else {
              const [messengerInst] = await this.db.db
                .select({
                  aiMode: messengerInstances.aiMode,
                  followupsEnabled: messengerInstances.followupsEnabled,
                  followupMaxPerHour: messengerInstances.followupMaxPerHour,
                  followupMinGapSeconds:
                    messengerInstances.followupMinGapSeconds,
                  followupMaxPerDay: messengerInstances.followupMaxPerDay,
                  followupStartTime: messengerInstances.followupStartTime,
                  followupEndTime: messengerInstances.followupEndTime,
                  followupTimezone: messengerInstances.followupTimezone,
                })
                .from(messengerInstances)
                .where(eq(messengerInstances.id, providerInstanceId))
                .limit(1);
              if (messengerInst) {
                instanceAiMode = messengerInst.aiMode;
                instanceFollowupsEnabled =
                  messengerInst.followupsEnabled !== false;
                followupStartTime = messengerInst.followupStartTime || null;
                followupEndTime = messengerInst.followupEndTime || null;
                followupTimezone = messengerInst.followupTimezone || null;
                rateLimitOverrides = {
                  maxPerHour: messengerInst.followupMaxPerHour,
                  minGapSeconds: messengerInst.followupMinGapSeconds,
                  maxPerDay: messengerInst.followupMaxPerDay,
                };
                sendChannel = 'official';
              }
            }
          }
        }

        // Fallback to checking default instance of the organization if none is found from messages
        if (!instanceAiMode) {
          const [fallbackInst] = await this.db.db
            .select({
              aiMode: whatsappInstances.aiMode,
              providerInstanceId: whatsappInstances.providerInstanceId,
              provider: whatsappInstances.provider,
              followupsEnabled: whatsappInstances.followupsEnabled,
              followupMaxPerHour: whatsappInstances.followupMaxPerHour,
              followupMinGapSeconds: whatsappInstances.followupMinGapSeconds,
              followupMaxPerDay: whatsappInstances.followupMaxPerDay,
              followupStartTime: whatsappInstances.followupStartTime,
              followupEndTime: whatsappInstances.followupEndTime,
              followupTimezone: whatsappInstances.followupTimezone,
            })
            .from(whatsappInstances)
            .where(eq(whatsappInstances.organizationId, data.organizationId))
            .limit(1);
          if (fallbackInst) {
            instanceAiMode = fallbackInst.aiMode;
            providerInstanceId = fallbackInst.providerInstanceId;
            instanceFollowupsEnabled = fallbackInst.followupsEnabled !== false;
            followupStartTime = fallbackInst.followupStartTime || null;
            followupEndTime = fallbackInst.followupEndTime || null;
            followupTimezone = fallbackInst.followupTimezone || null;
            rateLimitOverrides = {
              maxPerHour: fallbackInst.followupMaxPerHour,
              minGapSeconds: fallbackInst.followupMinGapSeconds,
              maxPerDay: fallbackInst.followupMaxPerDay,
            };
            sendChannel = String(fallbackInst.provider || '')
              .toLowerCase()
              .includes('evolution')
              ? 'evolution'
              : 'official';
          }
        }

        // Passive = no live AI replies, but silence followups still go out.
        // Disabled = hard off for all automation.
        if (instanceAiMode === 'disabled') {
          this.logger.warn(
            `Followup ${followup.id} suppressed: instance AI mode is disabled. Cancelling.`,
          );
          await this.db.db
            .update(leadFollowups)
            .set({
              status: 'cancelled',
              outcome: 'Instance AI mode is disabled',
              updatedAt: new Date(),
            })
            .where(eq(leadFollowups.id, data.followupId));
          await this.db.db
            .update(leads)
            .set({
              nfdDueAt: null,
              nurtureDeliveryState: 'ok',
              updatedAt: new Date(),
            })
            .where(eq(leads.id, data.leadId));
          return;
        }

        if (instanceAiMode === 'passive') {
          this.logger.log(
            `Followup ${followup.id}: instance is passive; sending silence followup anyway.`,
          );
        }

        if (!instanceFollowupsEnabled) {
          this.logger.log(
            `Followup ${followup.id} parked: auto follow-ups disabled on instance. Will resume when the toggle is turned on.`,
          );
          try {
            const job = await this.followupsQueue.getJob(
              `followup-${followup.id}`,
            );
            if (job) {
              await job.remove();
            }
          } catch {}
          return;
        }

        const windowDelayMs = delayMsUntilFollowupWindow({
          startTime: followupStartTime,
          endTime: followupEndTime,
          // Number's own zone, else the org's.
          timezone:
            followupTimezone || (await loadOrgTimezone(this.db.db, data.organizationId)),
        });
        if (windowDelayMs > 0) {
          this.logger.log(
            `Followup ${followup.id} parked until send window opens in ${windowDelayMs}ms`,
          );
          try {
            const job = await this.followupsQueue.getJob(
              `followup-${followup.id}`,
            );
            if (job) {
              await job.remove();
            }
          } catch {}
          await this.followupsQueue.add('process-delayed-followup', data, {
            delay: windowDelayMs,
            jobId: `followup-${followup.id}`,
          });
          return;
        }

        // 2. Enforce the send-time rate limit check (Evolution only)
        if (providerInstanceId) {
          const check = await this.rateLimiter.checkRateLimit(
            providerInstanceId,
            sendChannel,
            rateLimitOverrides,
          );
          if (!check.allowed) {
            this.logger.log(
              `Followup ${followup.id} rate limited (${sendChannel}): ${check.reason}. Rescheduling in ${check.backoffMs}ms`,
            );
            try {
              const job = await this.followupsQueue.getJob(
                `followup-${followup.id}`,
              );
              if (job) {
                await job.remove();
              }
            } catch {}
            await this.followupsQueue.add('process-delayed-followup', data, {
              delay: check.backoffMs,
              jobId: `followup-${followup.id}`,
              // §10bh: when the quota frees up, hot leads go first.
              ...(bucket ? { priority: BUCKET_JOB_PRIORITY[bucket] } : {}),
            });
            return;
          }
        }

        if (templateMode) {
          await this.sendWindowClosedTemplate({
            data,
            followup,
            lead,
            providerInstanceId,
            sendChannel,
            rateLimitOverrides,
          });
          return;
        }

        // The subject is the AI's internal next_action instruction (e.g. "Send price list. Reason: ...").
        // Use plannedMessage if available; regenerate generic backfill placeholders before send.
        let customerMessage = followup.plannedMessage || DEFAULT_FOLLOWUP_NUDGE;
        // A follow-up rule with its own text: the playbook never replaces it, and with the rule's
        // "AI customizes" off it is sent as written (the banned-words guard below still runs).
        const ruleText = await this.ruleOwnText(followup);
        /** Playbook caption_hint — INTERNAL only; polish may follow it, never send raw. */
        let playbookCaptionHint: string | null = null;
        if (resolvedPolicyDecision === 'AUTO_FOLLOWUP_FAST') {
          // Detect last-chance: scheduled as such, or window already ≤2h remaining
          let lastCustomerAt: Date | null = null;
          if (data.conversationId) {
            const [lastCustomerMsg] = await this.db.db
              .select({ createdAt: messages.createdAt })
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, data.conversationId),
                  eq(messages.senderType, 'customer'),
                  isNull(messages.deletedAt),
                ),
              )
              .orderBy(desc(messages.createdAt))
              .limit(1);
            lastCustomerAt = lastCustomerMsg?.createdAt ?? null;
          }
          const isLastChance =
            isSessionKeeperLastChanceFollowup(followup) ||
            (lastCustomerAt
              ? isInSessionLastChanceWindow(lastCustomerAt)
              : false);

          try {
            const prompt = isLastChance
              ? `You are a polite sales assistant. The messaging window will close soon. Write ONE short last-chance check-in (under 20 words) inviting the customer to reply with any doubt or question before the chat pauses. Warm and natural. Do not use placeholders. Output ONLY the message text.`
              : `You are a polite sales assistant checking in with a customer to keep the conversation window active. Generate a short friendly check-in question or message (under 15 words). Do not use placeholders. Output ONLY the message text.`;
            const rulesBlock = (await this.ruleGuard?.promptBlock(data.organizationId)) || '';
            const resText = await this.aiCore.generateText(
              data.organizationId,
              'session_keeper_cta',
              rulesBlock ? `${prompt}\n\n${rulesBlock}` : prompt,
              '',
              false,
              'low',
            );
            customerMessage = resText.text;
            if (!customerMessage || !customerMessage.trim()) {
              customerMessage = isLastChance
                ? 'Just checking in — any doubt before we pause? Happy to help.'
                : DEFAULT_FOLLOWUP_NUDGE;
            }
          } catch {
            customerMessage = isLastChance
              ? 'Just checking in — any doubt before we pause? Happy to help.'
              : DEFAULT_FOLLOWUP_NUDGE;
          }
          // Stash for memory update after send
          (followup as any).__sessionKeeperLastChance = isLastChance;
        } else {
          // Phase 1B: prefer nurture playbook when enabled
          try {
            const settings = await this.channelSettingsService.findOne(
              data.organizationId,
            );
            if (settings.playbookEnabled && !ruleText) {
              const resolved = await this.playbookService.resolveForLead(
                data.organizationId,
                data.leadId,
              );
              if (resolved.assignHuman) {
                await this.followupLifecycle.routeToWindowClosedEscalation(
                  data.leadId,
                  data.organizationId,
                  data.conversationId,
                  'Playbook step assign_human',
                );
                await this.db.db
                  .update(leadFollowups)
                  .set({
                    status: 'cancelled',
                    outcome: 'Playbook assigned human',
                    updatedAt: new Date(),
                  })
                  .where(eq(leadFollowups.id, followup.id));
                await this.db.db
                  .update(leads)
                  .set({
                    nurtureDeliveryState: 'human_required',
                    updatedAt: new Date(),
                  })
                  .where(eq(leads.id, data.leadId));
                return;
              }
              if (resolved.body?.trim()) {
                customerMessage = resolved.body;
                playbookCaptionHint =
                  resolved.captionHint?.trim() ||
                  resolved.step?.caption_hint?.trim() ||
                  null;
                await this.db.db
                  .update(leadFollowups)
                  .set({ plannedMessage: customerMessage })
                  .where(eq(leadFollowups.id, followup.id));
              }
            } else if (isGenericPlannedMessage(customerMessage)) {
              customerMessage = await this.messageGenerator.generatePlannedMessage(
                data.organizationId,
                data.leadId,
                data.conversationId,
              );
              await this.db.db
                .update(leadFollowups)
                .set({ plannedMessage: customerMessage })
                .where(eq(leadFollowups.id, followup.id));
            }
          } catch (err: any) {
            this.logger.warn(
              `Playbook resolve failed for lead ${data.leadId}: ${err.message}`,
            );
            if (isGenericPlannedMessage(customerMessage)) {
              customerMessage = await this.messageGenerator.generatePlannedMessage(
                data.organizationId,
                data.leadId,
                data.conversationId,
              );
            }
          }
        }

        // follow-up-fix 2026-10-05: pick the product first so the polished text talks about the same
        // stone the photo shows (discussed stone by default; never a random one).
        let productSuggestion: FollowupProductSuggestion | null = null;
        try {
          productSuggestion = await this.messageGenerator.buildFollowupProductSuggestion(
            data.organizationId,
            data.leadId,
            data.conversationId,
            { campaignId: (followup as any).campaignId },
          );
        } catch (prodErr: any) {
          this.logger.warn(`Followup product suggestion failed for ${data.leadId}: ${prodErr.message}`);
        }
        const productName = productSuggestion?.products?.[0]?.name || '';
        const productBlock = productName
          ? productSuggestion?.source === 'discussed'
            ? `\nPRODUCT: "${productName}" — the stone this customer was already discussing. Refer to it by name; do NOT bring up any other stone.\n`
            : `\nPRODUCT: "${productName}" — a new option we are sharing with a photo. Mention it naturally in one short line; do not talk about other stones.\n`
          : `\nPRODUCT: none — do not offer or name any stone that is not already in the chat.\n`;

        // Chat brain v3 P14: write the follow-up from the customer file, deal memory and the prepared next
        // move, checked by code and the policy gate (never a blind template inside the window). A rule's
        // own text sent as written and email / campaign follow-ups keep today's path. A draft that still
        // fails a check is not sent (it would ask what is known, use a handle or flip language).
        let v3Drafted = false;
        if (
          this.v3Drafter &&
          ruleText !== 'as_written' &&
          !(followup as any).campaignId &&
          data.conversationId &&
          (await this.v3Settings?.on(data.organizationId, 'contextDrafts'))
        ) {
          const plannedIdea = isGenericPlannedMessage(customerMessage) ? followup.subject : customerMessage;
          const v3 = await this.v3Drafter.draftForLead(data.organizationId, data.leadId, data.conversationId, {
            plannedIdea,
            trueReason: isWinbackFollowup(followup)
              ? String(followup.aiRationale || '').replace(/^winback:\S+\s*/, '') || null
              : null,
            productName: productName || null,
            followupId: followup.id,
          });
          if (v3.ok && !v3.draft.hits.length) {
            customerMessage = v3.draft.message;
            v3Drafted = true;
            await this.db.db
              .update(leadFollowups)
              .set({ plannedMessage: customerMessage })
              .where(eq(leadFollowups.id, followup.id));
          } else if (v3.ok) {
            this.logger.log(
              `Followup ${followup.id} not sent: P14 draft failed checks (${v3.draft.hits.map((h) => h.kind).join(', ')})`,
            );
            await this.db.db
              .update(leadFollowups)
              .set({ status: 'cancelled', outcome: 'p14: draft failed checks', updatedAt: new Date() })
              .where(eq(leadFollowups.id, followup.id));
            await this.followupsService.refreshNfdCache(data.leadId);
            return;
          }
          // Model error: today's text below (old path).
        }

        // CONTEXT TWEAK ONLY — never cancel.
        // Scheduled follow-ups are always sent; polish rewrites template + caption_hint
        // against recent chat. (should_send=false was skipping Session Keeper / chase.)
        // The whole lead, not just the last 5 rows: real chat (no internal notes, no deleted
        // rows) plus a BACKGROUND block — summary, team notes / calls newer than it, open work.
        const [recentMessages, [memoryRow], internalRows, callLogRows, noteRows, commitments] =
          await Promise.all([
            this.db.db
              .select()
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, data.conversationId),
                  isNull(messages.deletedAt),
                  eq(messages.isInternal, false),
                ),
              )
              .orderBy(desc(messages.createdAt))
              .limit(6),
            this.db.db
              .select({ aiMemory: leads.aiMemory })
              .from(leads)
              .where(eq(leads.id, data.leadId))
              .limit(1),
            this.db.db
              .select({
                senderType: messages.senderType,
                isInternal: messages.isInternal,
                content: messages.content,
                metadata: messages.metadata,
                createdAt: messages.createdAt,
              })
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, data.conversationId),
                  eq(messages.isInternal, true),
                  isNull(messages.deletedAt),
                ),
              )
              .orderBy(desc(messages.createdAt))
              .limit(5),
            this.db.db
              .select({
                description: leadActivities.description,
                metadata: leadActivities.metadata,
                createdAt: leadActivities.createdAt,
              })
              .from(leadActivities)
              .where(and(eq(leadActivities.leadId, data.leadId), eq(leadActivities.type, 'call')))
              .orderBy(desc(leadActivities.createdAt))
              .limit(5),
            this.db.db
              .select({ content: leadNotes.content, createdAt: leadNotes.createdAt })
              .from(leadNotes)
              .where(eq(leadNotes.leadId, data.leadId))
              .orderBy(desc(leadNotes.createdAt))
              .limit(5),
            // The follow-up being sent is not "already planned" for its own polish.
            loadOpenCommitments(this.db.db, data.organizationId, data.leadId, {
              excludeFollowupId: data.followupId,
            }).catch(() => ({
              openTasks: [],
              followups: [],
              memory: {},
            })),
          ]);
        const memory = (memoryRow?.aiMemory || {}) as Record<string, any>;
        const background = buildLeadBackground({
          summary: memory.summary,
          // Dates on the notes / calls lines in the org's time (cached lookup).
          timeZone: followupTimezone || (await loadOrgTimezone(this.db.db, data.organizationId)),
          internalItems: collectInternalItems({
            internalMessages: internalRows,
            callLogs: callLogRows,
            leadNotes: noteRows,
            summarizedUntil: memory.last_updated,
          }),
          commitmentLines: buildOpenCommitmentsBlock(commitments, {
            withHeader: false,
            // A memory commitment that is this follow-up's own subject is not "open work" either.
            knownTexts: [String((followup as any).subject || '')],
          })
            .split('\n')
            .filter(Boolean),
        });

        // Reverse to chronological order for the prompt
        recentMessages.reverse();

        // Marketing library: the polish step may attach ONE item instead of the product photo.
        let marketingCandidates: MarketingMaterialCandidate[] = [];
        let chosenMarketing: MarketingMaterialCandidate | null = null;
        // Picked by a person (app/MCP): always send it; the AI only words the intro.
        const pinnedMaterialId = (followup as any).marketingMaterialId as string | null;
        const pinnedMarketing = pinnedMaterialId
          ? await this.messageGenerator.getMarketingMaterial(data.organizationId, pinnedMaterialId)
          : null;
        if (pinnedMarketing) chosenMarketing = pinnedMarketing;

        if (recentMessages.length > 0 && ruleText !== 'as_written' && !v3Drafted) {
          const chatHistoryText = recentMessages
            .map((m) => {
              const line = historyLineText(m);
              const body =
                m.senderType === 'customer'
                  ? line
                  : safeOutboundCustomerText(line) || '(photo or system note omitted)';
              return `${m.senderType.toUpperCase()}: ${body}`;
            })
            .join('\n');

          marketingCandidates = pinnedMarketing
            ? []
            : await this.messageGenerator.loadMarketingCandidates(
                data.organizationId,
                data.conversationId,
                [productName, customerMessage, chatHistoryText].filter(Boolean).join('\n'),
              );
          const marketingBlock = pinnedMarketing
            ? `\nATTACHMENT: this follow-up sends the ${pinnedMarketing.mediaType} "${pinnedMarketing.name}"${pinnedMarketing.description ? ` (${pinnedMarketing.description.slice(0, 300)})` : ''}. The product photo is NOT sent. Lead into it in one natural line; do not introduce a new stone.\n`
            : marketingCandidates.length
              ? `\n${buildMarketingPromptBlock(marketingCandidates)}\nIf you attach a marketing material, the product photo is NOT sent: do not say you are sharing a photo of a stone, and do not introduce a new stone. Lead into the material in one natural line. Otherwise set marketing_material_id to "none".\n`
              : '';

          const schema = {
            type: 'object',
            properties: {
              reason: {
                type: 'string',
                description:
                  'Brief note on whether you kept or tweaked the planned message.',
              },
              updated_message: {
                type: 'string',
                description:
                  'Final customer-facing message to send. Keep the planned message if it already fits; otherwise rewrite briefly to match recent chat. Never empty.',
              },
              ...(marketingCandidates.length
                ? {
                    marketing_material_id: {
                      type: 'string',
                      description:
                        'id of ONE marketing material to attach, or "none" when none clearly fits.',
                    },
                  }
                : {}),
            },
            required: marketingCandidates.length
              ? ['reason', 'updated_message', 'marketing_material_id']
              : ['reason', 'updated_message'],
            additionalProperties: false,
          };

          const systemPrompt = `You are a sales assistant polishing a scheduled follow-up BEFORE it is sent.

HARD RULES:
- This follow-up WILL be sent. You must NOT cancel, skip, or mark it irrelevant.
- Your only job is to choose the best short message text to send now.
- Prefer the planned message if it still fits AND it is already customer-facing.
- If INTERNAL GUIDANCE is provided, rewrite into a natural customer message that follows that guidance — NEVER paste the guidance / Hinglish agent instructions into the reply.
- Keep it short, warm, and customer-facing. No meta commentary.
- NEVER invent facts. Do NOT claim a booking, order, reservation, payment, or price agreement was completed unless the PLANNED message already says that.
- A short customer reply like "ok", "haan", or "theek" is NOT a booking confirmation — keep the planned nudge / soft ask; do not announce that you booked anything.
- NEVER send a staff or Leadhood login email, and NEVER send the literal text [Image] / [Video].
- BACKGROUND is for you only: never mention a team note, a call, a plan or an open task to the customer.
- Do not promise a quote, call, visit or sample that "Open work" already covers, and do not re-ask what the background says is known.

CRITICAL: Do not append schema instructions, field names, JSON keys, or internal playbook hints (e.g. "force mat karo", "Do option do", "batao") into updated_message. Output only the message text the customer should see.`;

          const hintBlock = playbookCaptionHint
            ? `\nINTERNAL GUIDANCE (for you only — never send this text to the customer):\n"${playbookCaptionHint}"\n`
            : looksLikePlaybookInstructionLeak(customerMessage)
              ? `\nNOTE: The "planned" text below is an INTERNAL agent instruction that leaked. Rewrite it into a natural customer-facing message. Never paste those instructions.\n`
              : '';

          const prompt = `${background ? `${background}\n\n` : ''}RECENT CHAT HISTORY:
${chatHistoryText}

PLANNED FOLLOW-UP MESSAGE:
"${customerMessage}"
${hintBlock}${productBlock}${marketingBlock}
Return the final message to send (tweaked only if needed). The follow-up is always relevant — do not cancel.
${(await this.ruleGuard?.promptBlock(data.organizationId)) || ''}`;

          try {
            const evalResult = await this.aiCore.generateStructured<{
              reason: string;
              updated_message: string;
              marketing_material_id?: string;
            }>(
              data.organizationId,
              'followup_context_evaluation',
              prompt,
              schema,
              systemPrompt,
              'low',
            );

            this.logger.log(
              `Followup ${followup.id} message polish: ${evalResult.reason}`,
            );
            if (!pinnedMarketing) {
              chosenMarketing = pickChosenMaterial(
                marketingCandidates,
                evalResult.marketing_material_id,
              );
            }

            if (
              evalResult.updated_message &&
              evalResult.updated_message.trim()
            ) {
              let msg = evalResult.updated_message.trim();
              const plannedBeforePolish = customerMessage;

              // Clean up prompt leakage if the model outputs instructions/descriptions
              const instructionLeakSubstrings = [
                'Tweak the original planned message',
                'return null if should_send is false',
                'The final message to send',
                'updated_message',
                'should_send',
              ];

              const containsLeak = instructionLeakSubstrings.some((sub) =>
                msg.includes(sub),
              );

              if (containsLeak) {
                this.logger.warn(
                  `Detected instruction leakage in AI-generated follow-up message: "${msg}". ` +
                    `Cleaning up to prevent leakage.`,
                );
                msg = msg
                  .split('\n')
                  .filter(
                    (line) =>
                      !instructionLeakSubstrings.some((sub) =>
                        line.includes(sub),
                      ),
                  )
                  .join('\n')
                  .trim();

                if (!msg) {
                  msg = plannedBeforePolish;
                }
              }

              // Safety net: polish must not invent booking/order confirmations.
              if (introducesUnplannedCommitment(plannedBeforePolish, msg)) {
                this.logger.warn(
                  `Blocked unplanned commitment in followup ${followup.id} polish: "${msg.slice(0, 160)}". Keeping planned message.`,
                );
                msg = plannedBeforePolish;
              }

              customerMessage = msg;
            }
          } catch (evalError: any) {
            this.logger.warn(
              `Failed to polish followup message: ${evalError.message}. Proceeding with original planned message.`,
            );
          }
        }

        // Product for this follow-up was picked before polishing (see above) so text and photo match.
        let followupImages: Array<{ url: string; key?: string; caption?: string }> = [];
        if (chosenMarketing) {
          // One media per follow-up: the marketing item replaces the product photo.
          followupImages = [
            {
              url: chosenMarketing.url,
              ...(chosenMarketing.storageKey ? { key: chosenMarketing.storageKey } : {}),
              caption: marketingCaption(chosenMarketing),
            },
          ];
        } else if (productSuggestion) {
          // A P14 draft already speaks about the photo in the customer's language: no English add-on.
          if (!v3Drafted) {
            customerMessage = this.messageGenerator.enrichMessageWithSuggestion(
              customerMessage,
              productSuggestion,
            );
          }
          followupSharedProductIds = (productSuggestion.products || [])
            .map((p) => String(p.id || '').trim())
            .filter(Boolean);
          resetSharedProductIds = Boolean(productSuggestion.resetSharedProductIds);
          followupImages = (productSuggestion.images || [])
            .filter((img): img is { url: string; caption?: string } =>
              Boolean(img?.url && String(img.url).trim()),
            )
            .map((img) => ({
              url: String(img.url).trim(),
              ...(img.caption ? { caption: String(img.caption) } : {}),
            }));
        }

        if (!customerMessage || !String(customerMessage).trim()) {
          customerMessage = DEFAULT_FOLLOWUP_NUDGE;
          this.logger.warn(
            `Followup ${followup.id} had empty body — using default nudge for lead ${data.leadId}`,
          );
        }

        const safeBody = safeOutboundCustomerText(customerMessage);
        if (!safeBody) {
          this.logger.warn(
            `Followup ${followup.id} blocked unsafe body "${String(customerMessage).slice(0, 80)}" — using default nudge`,
          );
          customerMessage = DEFAULT_FOLLOWUP_NUDGE;
        } else {
          customerMessage = safeBody;
        }

        // Last-line defense: never send raw playbook caption_hint / agent directives.
        if (looksLikePlaybookInstructionLeak(customerMessage)) {
          this.logger.warn(
            `Blocked playbook instruction leak on followup ${followup.id} for lead ${data.leadId}: "${String(customerMessage).slice(0, 120)}"`,
          );
          customerMessage = safePlaybookCustomerFallback(
            playbookCaptionHint ? null : undefined,
          );
        }

        // Org rules the generators may still miss: banned words, promises of a later action.
        // Rewritten once, else the default nudge — never blocked (followup-rule-guard.service.ts).
        let ruleGuardOutcome: string | undefined;
        if (this.ruleGuard) {
          const guarded = await this.ruleGuard.enforce({
            organizationId: data.organizationId,
            text: customerMessage,
            fallback: DEFAULT_FOLLOWUP_NUDGE,
            context: `followup ${followup.id}`,
          });
          customerMessage = guarded.text;
          if (guarded.outcome !== 'ok') ruleGuardOutcome = guarded.outcome;
        }

        // Export buyer (Settings → Product sharing → export pricing): no ₹ price in a follow-up —
        // it can repeat one from the chat or a playbook step. Those sentences / captions are dropped.
        if (await this.isExportBuyer(data.organizationId, data.conversationId)) {
          const before = customerMessage;
          customerMessage = followupTextForExportBuyer(customerMessage, DEFAULT_FOLLOWUP_NUDGE);
          if (customerMessage !== before) {
            this.logger.warn(
              `Followup ${followup.id}: dropped home-currency price for export buyer (lead ${data.leadId})`,
            );
          }
          followupImages = followupImages.map((img) => {
            if (!img.caption || findHomeCurrencyFigures(img.caption).length === 0) return img;
            const { caption, ...rest } = img;
            const clean = stripHomeCurrencyFromCaption(caption);
            return clean ? { ...rest, caption: clean } : rest;
          });
        }

        const messageToSend = JSON.stringify({
          message: customerMessage,
          images: followupImages,
        });

        await this.inboxService.sendMessage(
          data.organizationId,
          'system',
          data.conversationId,
          messageToSend,
          {
            isFollowup: true,
            decisionTrace: {
              intent: 'AI_FOLLOWUP',
              intentConfidence: 1,
              rulesUsed: [],
              toolsCalled: chosenMarketing
                ? ['followup_marketing_material']
                : followupImages.length
                  ? ['followup_product_suggest']
                  : [],
              ...(chosenMarketing
                ? {
                    marketingMaterial: {
                      id: chosenMarketing.id,
                      name: chosenMarketing.name,
                      mediaType: chosenMarketing.mediaType,
                    },
                  }
                : {}),
              escalationReason:
                followup.aiRationale || 'Automated scheduled follow-up',
              ...(ruleGuardOutcome ? { ruleGuard: ruleGuardOutcome } : {}),
            },
          },
        );

        if (chosenMarketing) {
          await this.messageGenerator.recordMarketingSent(data.organizationId, [
            chosenMarketing.id,
          ]);
        }

        // Record the send with the rate limiter (Evolution counters only)
        if (providerInstanceId) {
          await this.rateLimiter.recordSend(
            providerInstanceId,
            sendChannel,
            rateLimitOverrides,
          );
        }
      }

      // Mark followup as completed
      await this.db.db
        .update(leadFollowups)
        .set({ status: 'completed', completedAt: new Date() })
        .where(eq(leadFollowups.id, followup.id));

      // Recount followups SINCE last customer reply to keep memory in sync (idempotent)
      const sinceLastReply = await this.countFollowupsSinceLastCustomerReply(
        lead.id,
        data.conversationId,
      );
      const updatedMemory = {
        ...lead.aiMemory,
        followup_count: sinceLastReply,
      };

      if (followupSharedProductIds.length > 0) {
        (updatedMemory as any).followup_shared_product_ids =
          mergeFollowupSharedProductIds(
            (lead.aiMemory as any)?.followup_shared_product_ids,
            followupSharedProductIds,
            resetSharedProductIds,
          );
      }

      if (resolvedPolicyDecision === 'AUTO_FOLLOWUP_FAST') {
        const touches = Number((lead.aiMemory as any)?.session_keeper_touch_count) || 0;
        (updatedMemory as any)['session_keeper_touch_count'] = touches + 1;
        if (
          (followup as any).__sessionKeeperLastChance ||
          isSessionKeeperLastChanceFollowup(followup)
        ) {
          (updatedMemory as any)['session_keeper_last_chance_sent'] = true;
        }
      }

      await this.db.db
        .update(leads)
        .set({
          aiMemory: updatedMemory,
          nurtureDeliveryState: 'ok',
          updatedAt: new Date(),
        })
        .where(eq(leads.id, lead.id));

      this.logger.log(
        `Successfully processed followup ${followup.id} for lead ${lead.id}.`,
      );

      // 3. Auto-chain next followup if customer remains silent (Phase 3N P0.2)
      if (data.conversationId) {
        await this.scheduleNextIfSilent({
          ...data,
          campaignId: (followup as any).campaignId || null,
        });
      }
      // Phase 3N P0.4 — always sync NFD after complete (+ optional next schedule)
      await this.followupsService.refreshNfdCache(data.leadId);

      // 4. Memory extraction after the send — through the shared debounce (same job id as the
      // chat / note producers), so one immediate 'followup' run replaces the pending debounced
      // one instead of running beside it. Always runs: the memoryRefreshOnMessages switch only
      // gates message / context triggers, and a pending 'followup' trigger is never downgraded.
      if (data.conversationId) {
        await requeueMemoryExtraction(
          this.memoryExtractionQueue,
          { conversationId: data.conversationId, organizationId: data.organizationId },
          { debounceMs: 0, countMessage: false, trigger: 'followup' },
        ).catch((err) => {
          this.logger.warn(
            `Failed to queue memory extraction after followup send: ${err.message}`,
          );
        });
      }
    } catch (err: any) {
      this.logger.error(
        `Failed to process followup ${data.followupId}: ${err.message}`,
        err.stack,
      );
      try {
        await this.db.db
          .update(leadFollowups)
          .set({
            status: 'cancelled',
            outcome: err.message || 'Worker execution error',
            updatedAt: new Date(),
          })
          .where(eq(leadFollowups.id, data.followupId));
        await this.followupsService.refreshNfdCache(data.leadId);
      } catch (dbErr: any) {
        this.logger.error(
          `Failed to mark followup ${data.followupId} as cancelled in DB: ${dbErr.message}`,
        );
      }
      throw err;
    }
  }

  /**
   * DoubleTick window closed + org chose "send template": send an approved utility template
   * that fits this follow-up (stage / subject), within the org's paid-template limits. All
   * don't-disturb guards, caps, send hours and rate limits already ran in processFollowup.
   * No fitting template, or the limit is reached → wait for the customer (old behaviour).
   */
  private async sendWindowClosedTemplate(input: {
    data: { followupId: string; organizationId: string; leadId: string; conversationId: string };
    followup: typeof leadFollowups.$inferSelect;
    lead: { id: string; aiMemory: unknown; stageName: string | null };
    providerInstanceId: string | null;
    sendChannel: FollowupSendChannel;
    rateLimitOverrides?: FollowupRateLimitOverrides;
  }) {
    const { data, followup, lead } = input;
    const waitForCustomer = async (outcome: string) => {
      this.logger.log(`Followup ${followup.id}: no template sent (${outcome}); waiting for the customer`);
      await this.db.db
        .update(leadFollowups)
        .set({ status: 'cancelled', outcome: outcome.slice(0, 100), updatedAt: new Date() })
        .where(eq(leadFollowups.id, followup.id));
      await this.db.db
        .update(leads)
        .set({
          nurtureDeliveryState: 'window_blocked',
          nfdDueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          updatedAt: new Date(),
        })
        .where(eq(leads.id, data.leadId));
    };

    const instance = await this.templateSender!.doubletickInstanceForConversation(
      data.organizationId,
      data.conversationId,
    );
    if (!instance) return waitForCustomer('template: chat is not on a DoubleTick number');

    const settings = await this.channelSettingsService.findOne(data.organizationId);
    const window = await this.templateSender!.windowStatus(data.organizationId, data.conversationId);
    const since = window.lastCustomerAt ?? new Date(0);
    const sent = await this.db.db
      .select({
        createdAt: messages.createdAt,
        templateId: sql<string | null>`${messages.metadata}->>'whatsappTemplateId'`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, data.conversationId),
          sql`${messages.metadata}->>'whatsappTemplateId' IS NOT NULL`,
          sql`${messages.metadata}->>'isFollowup' = 'true'`,
          gt(messages.createdAt, since),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt));

    // R4 (audit 2026-11-10): no repeat of one template within 7 days, and none whose question
    // the customer already answered (a reply to that template, or one of its button texts).
    const repeatSince = new Date(Date.now() - TEMPLATE_REPEAT_DAYS * 24 * 60 * 60 * 1000);
    const recentSends = await this.db.db
      .select({ templateId: sql<string | null>`${messages.metadata}->>'whatsappTemplateId'` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, data.conversationId),
          sql`${messages.metadata}->>'whatsappTemplateId' IS NOT NULL`,
          gt(messages.createdAt, repeatSince),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt));
    // Best effort: a failed lookup must not stop the follow-up (the 7-day rule above still holds).
    const answerRows = (await this.db.db.execute(sql`
      SELECT p.metadata->>'whatsappTemplateId' AS template_id, c.content
      FROM ${messages} c
      JOIN ${messages} p
        ON p.conversation_id = c.conversation_id
       AND p.metadata->>'messageId' = c.metadata->>'parentMessageId'
       AND p.metadata->>'whatsappTemplateId' IS NOT NULL
      WHERE c.conversation_id = ${data.conversationId}
        AND c.sender_type = 'customer'
        AND c.deleted_at IS NULL
        AND c.metadata->>'parentMessageId' IS NOT NULL
        AND c.created_at > now() - interval '90 days'
      LIMIT 50
    `).catch((err: any) => {
      this.logger.warn(`Followup ${followup.id}: template answer lookup failed: ${err?.message || err}`);
      return [];
    })) as unknown as Array<{ template_id: string | null; content: string | null }>;

    const purposes = purposesForFollowup({ stageName: lead.stageName, subject: followup.subject });
    const candidates = await this.whatsappTemplates!.approvedForPurposes(
      data.organizationId,
      instance.id,
      purposes,
    );
    // P14: only templates that can be filled truthfully for this customer (no stand-in product, no
    // question they already answered, no handle as a name). None fits → no send (wait for the customer).
    let templateCandidates = candidates;
    let nameOverrides = new Map<string, Record<string, string>>();
    if (this.v3Drafter && (await this.v3Settings?.on(data.organizationId, 'truthfulTemplates'))) {
      const ctx = await this.templateSender!.variableContext(data.organizationId, data.conversationId);
      const nameValues = new Set([ctx.customer_name, ctx.first_name].filter((x): x is string => !!x));
      const picked = await this.v3Drafter.truthfulTemplates(
        data.organizationId,
        lead.id,
        data.conversationId,
        candidates,
        async (t, overrides) => {
          const full = await this.whatsappTemplates!.get(data.organizationId, t.id);
          const base = await this.templateSender!.preview(data.organizationId, data.conversationId, full);
          const nameVariables = full.bodyVariables.filter((_, i) => nameValues.has(base.values[i]));
          const p = Object.keys(overrides).length
            ? await this.templateSender!.preview(data.organizationId, data.conversationId, full, overrides)
            : base;
          return { ...p, id: full.id, name: full.name, bodyText: full.bodyText, bodyVariables: full.bodyVariables, nameVariables };
        },
        DROPPED_TEMPLATE_VALUE,
      );
      templateCandidates = picked.allowed;
      nameOverrides = picked.overrides;
      if (!templateCandidates.length) {
        return waitForCustomer(`template: none fits truthfully (${picked.rejected.length} checked)`);
      }
    }
    // F4: never a template whose question the customer already answered, or a first question
    // ("which use…") once the requirement is known or a rate was quoted. Always on (no AI, no cost).
    if (templateCandidates.length && this.leadKnowledge) {
      const known = await this.knownForTemplates(data.organizationId, lead.id, data.conversationId);
      if (known) {
        const kept: typeof templateCandidates = [];
        const why: string[] = [];
        for (const t of templateCandidates) {
          const full = await this.whatsappTemplates!.get(data.organizationId, t.id).catch(() => null);
          const reason = full ? templateAsksKnown({ text: full.bodyText || '', ...known }) : null;
          if (reason) why.push(`${t.name}: ${reason}`);
          else kept.push(t);
        }
        if (why.length) this.logger.log(`Followup ${followup.id}: templates skipped (${why.join('; ')})`);
        if (!kept.length) return waitForCustomer(`template: ${why[0] || 'asks what is known'}`);
        templateCandidates = kept;
      }
    }
    const decision = pickTemplateFollowup({
      candidates: templateCandidates,
      purposes,
      sentSinceReply: sent.length,
      lastSentAt: sent[0]?.createdAt ?? null,
      lastSentTemplateId: sent[0]?.templateId ?? null,
      maxPerSilence: settings.templateFollowupMaxPerSilence ?? 2,
      gapHours: settings.templateFollowupGapHours ?? 48,
      recentTemplateIds: recentSends.map((r) => r.templateId).filter((x): x is string => !!x),
      answeredTemplateIds: answerRows.map((r) => r.template_id).filter((x): x is string => !!x),
      answeredButtonTexts: answerRows
        .map((r) => (r.content || '').trim())
        .filter((t) => t && t.length <= 40),
    });

    if (decision.action === 'defer') {
      await this.followupsService.deferFollowup(
        data.organizationId,
        followup.id,
        decision.until,
        `deferred: ${decision.reason}`,
      );
      return;
    }
    if (decision.action === 'skip') return waitForCustomer(`template: ${decision.reason}`);

    try {
      await this.templateSender!.send({
        organizationId: data.organizationId,
        userId: 'system',
        conversationId: data.conversationId,
        templateId: decision.template.id,
        ...(nameOverrides.get(decision.template.id) && Object.keys(nameOverrides.get(decision.template.id)!).length
          ? { values: nameOverrides.get(decision.template.id) }
          : {}),
        isFollowup: true,
        decisionTrace: {
          intent: 'AI_FOLLOWUP',
          intentConfidence: 1,
          rulesUsed: [],
          toolsCalled: ['followup_whatsapp_template'],
          whatsappTemplate: {
            id: decision.template.id,
            name: decision.template.name,
            purpose: decision.template.purpose,
          },
          escalationReason: followup.aiRationale || '24h window closed — approved template follow-up',
        },
      });
    } catch (err: any) {
      return waitForCustomer(`template send failed: ${err?.message || err}`);
    }

    if (input.providerInstanceId) {
      await this.rateLimiter.recordSend(input.providerInstanceId, input.sendChannel, input.rateLimitOverrides);
    }
    await this.db.db
      .update(leadFollowups)
      .set({ status: 'completed', completedAt: new Date(), outcome: `template: ${decision.template.name}`.slice(0, 100) })
      .where(eq(leadFollowups.id, followup.id));
    const sinceLastReply = await this.countFollowupsSinceLastCustomerReply(lead.id, data.conversationId);
    await this.db.db
      .update(leads)
      .set({
        aiMemory: { ...((lead.aiMemory as Record<string, unknown>) || {}), followup_count: sinceLastReply },
        nurtureDeliveryState: 'ok',
        updatedAt: new Date(),
      })
      .where(eq(leads.id, lead.id));
    this.logger.log(
      `Followup ${followup.id}: sent template ${decision.template.name} (${decision.template.purpose}) to lead ${lead.id}`,
    );

    await this.scheduleNextIfSilent({ ...data, campaignId: followup.campaignId || null });
    await this.followupsService.refreshNfdCache(data.leadId);
  }

  private async scheduleNextIfSilent(data: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    campaignId?: string | null;
  }) {
    // AI orchestration redesign — per-org follow-up policy (§10i): attempts + interval for the
    // normal (non session-keeper, non-campaign) auto-chain path below.
    const followupPolicy = await this.getFollowupPolicy(data.organizationId);

    // 1. Get latest non-internal message
    const [lastMsg] = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, data.conversationId),
          eq(messages.isInternal, false),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    // 2. Customer replied — still keep a next follow-up (coverage), never leave NFD empty
    if (!lastMsg || lastMsg.senderType === 'customer') {
      this.logger.debug(
        `Lead ${data.leadId} is not silent. Ensuring coverage follow-up after customer activity.`,
      );
      await this.followupLifecycle.ensureLeadHasFollowup(
        data.organizationId,
        data.leadId,
        data.conversationId,
        { campaignId: data.campaignId || null },
      );
      return;
    }

    // 3. Verify lead is not in won/lost/future stage
    const [lead] = await this.db.db
      .select({
        id: leads.id,
        aiMemory: leads.aiMemory,
        stageName: leadStages.name,
        stageKind: leadStages.kind,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(eq(leads.id, data.leadId))
      .limit(1);

    const stageNameLower = lead?.stageName?.toLowerCase() || '';
    const isClosedOrParked =
      lead?.stageKind === 'won' ||
      lead?.stageKind === 'lost' ||
      lead?.stageKind === 'future' ||
      stageNameLower.includes('won') ||
      stageNameLower.includes('lost') ||
      stageNameLower.includes('future') ||
      stageNameLower.includes('nurture');

    if (!lead || isClosedOrParked) {
      this.logger.debug(
        `Lead ${data.leadId} is closed/parked. Skipping auto-chain.`,
      );
      return;
    }

    const campaignId =
      data.campaignId ||
      (
        await this.campaignsService.resolveCampaignForLead(
          data.organizationId,
          data.leadId,
        )
      )?.id ||
      null;
    if (campaignId) {
      const atMax = await this.campaignsService.leadReachedCampaignFollowupMax(
        data.organizationId,
        campaignId,
        data.leadId,
      );
      if (atMax) {
        this.logger.log(
          `Lead ${data.leadId}: campaign ${campaignId} follow-up cap reached — not chaining.`,
        );
        return;
      }
      const schedule = await this.campaignsService.getCampaignSchedule(
        data.organizationId,
        campaignId,
      );
      if (schedule?.isActive) {
        const dueAt = campaignFollowupDueAt(schedule.gapMinutes);
        await this.followupsService.scheduleFollowupWithQueue(
          data.organizationId,
          {
            leadId: data.leadId,
            conversationId: data.conversationId,
            type: 'ai_initiated',
            subject: 'Campaign follow-up',
            plannedMessage: DEFAULT_FOLLOWUP_NUDGE,
            aiRationale: `Campaign drip — next send in ${schedule.gapMinutes}m.`,
            dueAt,
            campaignId,
          },
        );
        this.logger.log(
          `Campaign chain scheduled next followup for lead ${data.leadId} due at ${dueAt.toISOString()} (gap ${schedule.gapMinutes}m)`,
        );
        return;
      }
    }

    // 4. Check messaging policy
    const policy = await this.followupLifecycle.resolveMessagingPolicy(
      data.leadId,
      data.conversationId,
    );
    if (policy.decision !== 'AUTO_FOLLOWUP_FAST' && policy.decision !== 'AUTO_FOLLOWUP_PLAYBOOK') {
      this.logger.log(
        `Policy resolved to ${policy.decision} for lead ${data.leadId}. Cancelling/Snoozing follow-up chain.`,
      );
      if (policy.decision === 'CONTINUE_ON_EVOLUTION') {
        // Schedule next touch; worker will bridge when due (do not escalate).
        const dueAt = jitteredDueAtEvolutionBridge(0);
        let plannedMessage: string | null = DEFAULT_FOLLOWUP_NUDGE;
        try {
          const resolved = await this.playbookService.resolveForLead(
            data.organizationId,
            data.leadId,
          );
          if (!resolved.assignHuman) plannedMessage = resolved.body;
        } catch {}
        await this.followupsService.scheduleFollowupWithQueue(
          data.organizationId,
          {
            leadId: data.leadId,
            conversationId: data.conversationId,
            type: 'ai_initiated',
            subject: 'Evolution bridge nurture',
            plannedMessage,
            aiRationale:
              'Window closed — scheduled for Evolution bridge delivery',
            dueAt,
          },
        );
        await this.db.db
          .update(leads)
          .set({
            nurtureDeliveryState: 'bridged_evolution',
            updatedAt: new Date(),
          })
          .where(eq(leads.id, data.leadId));
      } else if (policy.decision === 'ESCALATE_HUMAN') {
        await this.followupLifecycle.routeToWindowClosedEscalation(
          data.leadId,
          data.organizationId,
          data.conversationId,
          policy.reason || '24hr window closed — needs template or human',
        );
        await this.db.db
          .update(leads)
          .set({ nurtureDeliveryState: 'human_required', updatedAt: new Date() })
          .where(eq(leads.id, data.leadId));
      } else if (policy.decision === 'SNOOZE_UNTIL_WINDOW' || policy.decision === 'TEMPLATE') {
        // Keep a real scheduled FU (not NFD-only) so every open lead has a next send.
        const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await this.followupsService.scheduleFollowupWithQueue(
          data.organizationId,
          {
            leadId: data.leadId,
            conversationId: data.conversationId,
            type: 'ai_initiated',
            subject: 'Window reopen follow-up',
            plannedMessage: DEFAULT_FOLLOWUP_NUDGE,
            aiRationale: `Messaging window blocked (${policy.decision}) — retry in ~24h`,
            dueAt,
          },
        );
        await this.db.db
          .update(leads)
          .set({
            nurtureDeliveryState: 'window_blocked',
            updatedAt: new Date(),
          })
          .where(eq(leads.id, data.leadId));
      } else {
        await this.followupLifecycle.ensureLeadHasFollowup(
          data.organizationId,
          data.leadId,
          data.conversationId,
        );
      }
      return;
    }

    // 5. Attempt cap from org policy
    const maxFollowups = followupPolicy.maxAttempts;

    // 6. Get current follow-up count (consecutive since last customer reply)
    const count = await this.countFollowupsSinceLastCustomerReply(
      data.leadId,
      data.conversationId,
    );

    // 7. Dynamic limit of followups → Future / nurture later (not hard Lost)
    if (count >= maxFollowups) {
      await this.followupLifecycle.markLeadFutureNoResponse(
        data.leadId,
        data.organizationId,
        data.conversationId,
      );
      return;
    }

    let dueAt: Date;
    let subject: string;
    let plannedMessage: string;
    let aiRationale: string;

    if (policy.decision === 'AUTO_FOLLOWUP_FAST') {
      const settings = await this.channelSettingsService.findOne(data.organizationId);
      const gapMinutes = settings.sessionKeeperGapMinutes || 90;

      const [lastCustomerMsg] = await this.db.db
        .select({ createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, data.conversationId),
            eq(messages.senderType, 'customer'),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      if (!lastCustomerMsg?.createdAt) {
        this.logger.debug(
          `Lead ${data.leadId}: no customer message for session keeper chain — ensuring coverage.`,
        );
        await this.followupLifecycle.ensureLeadHasFollowup(
          data.organizationId,
          data.leadId,
          data.conversationId,
        );
        return;
      }

      const lastChanceAlreadySent = Boolean(
        (lead.aiMemory as any)?.session_keeper_last_chance_sent,
      );
      const next = resolveSessionKeeperNextDue({
        lastCustomerAt: lastCustomerMsg.createdAt,
        gapMinutes,
        lastChanceAlreadySent,
      });

      if (next.skip) {
        this.logger.log(
          `Lead ${data.leadId}: session-keeper chain ended (${next.reason}) — ensuring coverage follow-up.`,
        );
        await this.followupLifecycle.ensureLeadHasFollowup(
          data.organizationId,
          data.leadId,
          data.conversationId,
        );
        return;
      }

      dueAt = next.dueAt;
      subject = next.isLastChance
        ? SESSION_KEEPER_LAST_CHANCE_SUBJECT
        : 'Session Keeper Nudge';
      plannedMessage = DEFAULT_FOLLOWUP_NUDGE; // dynamically evaluated at send time
      aiRationale = next.isLastChance
        ? `Session Keeper last-chance CTA (~2h before window close; ${next.reason}).`
        : `Session Keeper fast nudge scheduled (due in ${gapMinutes}m; ${next.reason}).`;
    } else {
      // follow-up-fix 2026-10-05: ladder — 3h, 1 day, 3 days, 7 days… (org setting), not every 90 min.
      dueAt =
        followupPolicy.cadence === 'ladder'
          ? new Date(
              Date.now() +
                ladderDelayHours(followupPolicy.scheduleHours, count) * 3600_000 +
                Math.floor(Math.random() * 10 * 60_000),
            )
          : jitteredIntervalDueAt(followupPolicy.intervalMinutes);
      subject = `Automated followup #${count + 1}`;
      // P14: with context follow-ups on, the text is written at send time from what is known then.
      const v3Writes = !!this.v3Drafter && !!(await this.v3Settings?.on(data.organizationId, 'contextDrafts'));
      plannedMessage = v3Writes
        ? DEFAULT_FOLLOWUP_NUDGE
        : await this.messageGenerator.generatePlannedMessage(
            data.organizationId,
            data.leadId,
            data.conversationId,
          );
      aiRationale = `Auto-chain followup #${count + 1} scheduled.`;
      // P14: the customer's usual reply time (prepared while the chat was quiet) beats a fixed ladder step.
      const best = await this.v3Drafter
        ?.bestTime(data.organizationId, data.leadId, new Date(dueAt.getTime() + 24 * 3600_000))
        .catch(() => null);
      if (best) {
        aiRationale = `${aiRationale} Time from the customer's usual reply hour (was ${dueAt.toISOString()}).`;
        dueAt = best;
      }
    }

    // 9. Schedule the next follow-up
    await this.followupsService.scheduleFollowupWithQueue(data.organizationId, {
      leadId: data.leadId,
      conversationId: data.conversationId,
      type: 'ai_initiated',
      subject,
      plannedMessage,
      aiRationale,
      dueAt,
    });

    this.logger.log(
      `Auto-chain scheduled next followup for lead ${data.leadId} due at ${dueAt.toISOString()}`,
    );
  }

  /**
   * follow-up-fix 2026-10-05: the customer's last message is unanswered and a follow-up came due —
   * a person should reply. One open task per lead (no duplicates while it is open).
   */
  private async openCustomerWaitingTask(
    data: { organizationId: string; leadId: string; conversationId: string },
    lead: { id: string } | undefined,
  ) {
    const [existing] = (await this.db.db.execute(sql`
      SELECT id FROM tasks
      WHERE lead_id = ${data.leadId} AND status <> 'done' AND deleted_at IS NULL
        AND title LIKE 'Customer is waiting for a reply%'
      LIMIT 1`)) as unknown as Array<{ id: string }>;
    if (existing) return;
    const [row] = await this.db.db
      .select({ name: leads.name, assignedUserId: leads.assignedUserId, convAssigned: conversations.assignedUserId })
      .from(leads)
      .leftJoin(conversations, eq(conversations.id, leads.conversationId))
      .where(eq(leads.id, data.leadId))
      .limit(1);
    await this.escalationTasks.createAiInitiatedTask({
      organizationId: data.organizationId,
      leadId: data.leadId,
      conversationId: data.conversationId,
      assignedUserId: row?.convAssigned || row?.assignedUserId || null,
      title: `Customer is waiting for a reply — ${row?.name || 'lead'}`,
      description:
        'Their last message has no reply yet, so the AI did not send a follow-up nudge. Please reply or call.',
      dueAt: new Date(),
    });
    void lead;
  }

  /** Export pricing on and this conversation's phone is outside the home country. */
  private async isExportBuyer(organizationId: string, conversationId: string): Promise<boolean> {
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const orgSettings = orgRow?.settings as Record<string, unknown> | undefined;
    const pricing = resolveExportPricing(
      orgSettings?.productSharing,
      orgSettings?.defaultCountryCode as string | undefined,
    );
    if (!pricing.enabled) return false;
    const [row] = await this.db.db
      .select({ customerPhone: conversations.customerPhone, leadPhone: leads.phone })
      .from(conversations)
      .leftJoin(leads, eq(leads.conversationId, conversations.id))
      .where(eq(conversations.id, conversationId))
      .limit(1);
    return isExportPhone(row?.customerPhone || row?.leadPhone, pricing.homeCountryCode);
  }

  /** Loads the org's follow-up policy (attempts/interval/channels/escalation) — see §10i. */
  /** F4: what the lead already told us (P14 lead knowledge, no AI) and whether a rate was quoted. */
  private async knownForTemplates(organizationId: string, leadId: string, conversationId: string) {
    const k = await this.leadKnowledge?.load(organizationId, leadId, conversationId).catch(() => null);
    if (!k) return null;
    return {
      known: k.known,
      vocab: k.vocab,
      rateQuoted: k.chat.some((m: { role: string; text: string }) => m.role !== 'customer' && hasMoneyFigure(m.text)),
    };
  }

  private async getFollowupPolicy(organizationId: string) {
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveFollowupPolicy(orgRow?.settings as Record<string, unknown>);
  }

  /**
   * Counts the number of AI followups sent AFTER the customer's last message
   * in this conversation. If the customer never replied, counts all sent followups.
   *
   * This gives us the "consecutive silence streak" — the true measure of how many
   * times we have reached out without the customer responding.
   */
  private async countFollowupsSinceLastCustomerReply(
    leadId: string,
    conversationId: string,
  ): Promise<number> {
    // Find the timestamp of the customer's most recent message
    const [lastCustomerMsg] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    // follow-up-fix 2026-10-05: an agent message or call also ends the silence streak — a customer the
    // team is talking to is never parked as "no response".
    const [agentRow] = (await this.db.db.execute(sql`
      SELECT GREATEST(
        (SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = ${conversationId} AND ${AGENT_MESSAGE_SQL}),
        (SELECT max(a.created_at) FROM lead_activities a WHERE a.lead_id = ${leadId} AND a.type = 'call')
      ) AS at`)) as unknown as Array<{ at: string | Date | null }>;
    const cutoff = silenceStreakStart(
      lastCustomerMsg?.createdAt ?? null,
      agentRow?.at ? new Date(agentRow.at) : null,
    );

    // Count only successfully sent followups (where completedAt is NOT NULL or status is sent/responded)
    // to filter out followups that were cancelled by the AI during context evaluation.
    const [row] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.leadId, leadId),
          or(
            inArray(leadFollowups.status, ['sent', 'responded']),
            and(
              eq(leadFollowups.status, 'completed'),
              sql`${leadFollowups.completedAt} IS NOT NULL`,
            ),
          ),
          ...(cutoff
            ? [sql`${leadFollowups.completedAt} > ${cutoff.toISOString()}::timestamptz`]
            : []),
        ),
      );

    return Number(row?.count) || 0;
  }
}
