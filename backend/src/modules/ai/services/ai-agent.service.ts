import {
  CATALOGUE_SEARCH_TOOLS,
  noToolUseMistakeInput,
  recordAiMistake,
  scriptMismatchMistakeInput,
  validateMistakeInput,
} from '../utils/ai-mistakes.util.js';
import { guardMistakeInput, removeFlaggedSentences, resolveSalesGuardSettings, runSalesGuards, type SalesGuardHit } from '../utils/sales-guards.util.js';
import {
  HANDOFF_UNCONFIRMED_SYSTEM_NOTE,
  PENDING_HANDOFF_RETRY_KEY,
  findCallbackPromise,
  pauseBeforeHandoff,
  readPendingHandoffRetry,
} from './orchestration-v2/pause-before-handoff.util.js';
import { withServiceCapFallback } from '../utils/ai-spend-cap.util.js';
import { intentForStageRules } from '../utils/paused-chat-intent.util.js';
import { randomUUID } from 'crypto';
import { aiCallContext, patchAiCallContext } from './ai-call-context.js';
import { Injectable, Logger, Inject, Optional, forwardRef } from '@nestjs/common';
import { LeadFieldsService } from '../../leads/lead-fields/lead-fields.service.js';
import { AiStopLabelsService } from '../../inbox/ai-stop-labels/ai-stop-labels.service.js';
import type { LeadFieldIndex } from '../../leads/utils/lead-fields.util.js';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import {
  SOCIAL_PHONE_CAPTURED,
  type SocialPhoneCapturedEvent,
} from '../../social/comments/social-comment.events.js';
import { InjectQueue } from '@nestjs/bullmq';
import { ModuleRef } from '@nestjs/core';
import { TRADE_INBOUND, type TradeInboundPort } from '../../trading/trading.ports.js';
import { MemoryBridge } from '../../memory/adapters/memory-bridge.js';
import { REPLY_RECALL_TOKENS, replyMemoryBlock } from '../../memory/adapters/reply-memory.util.js';
import { scopesForSurface } from '../../memory/contracts.js';
import { Queue } from 'bullmq';
import { DatabaseService } from '../../../core/database/database.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { AiOperationsService } from './ai-operations.service.js';
import { ContextBuilderService } from './context-builder.service.js';
import { AiCoreService } from './ai-core.service.js';
import { eq, desc, and, isNull, sql, or, gte, gt, lt, ne, inArray } from 'drizzle-orm';
import {
  leads,
  leadFollowups,
  leadStages,
  leadActivities,
  leadStates,
  leadNotes,
  customerPurchases,
  leadProducts as leadProductsTable,
  leadEnquiries as leadEnquiriesTable,
} from '../../../core/database/schema/leads.js';
import { products as productsTable } from '../../../core/database/schema/products.js';
import { indiamartLeads as indiamartLeadsTable } from '../../../core/database/schema/indiamart.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { brainV3Handles } from '../brain-v3/brain-v3.hook.js';
import { loadOpenCommitments } from './orchestration-v2/open-commitments.loader.js';
import { buildOpenCommitmentsBlock } from './orchestration-v2/open-commitments.util.js';
import { buildUnsummarizedGapBlock } from './orchestration-v2/unsummarized-gap.util.js';
import { buildOtherEnquiriesBlock } from './orchestration-v2/other-enquiries.util.js';
import { loadLeadAdContext } from '../../meta-ads/ad-ai/ad-context.loader.js';
import { buildAdContextBlock } from '../../meta-ads/ad-ai/ad-context.util.js';
import { META_AD_LEAD_TOUCHED_EVENT } from '../../../shared/events/meta-ad-ai.event.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import {
  customIntents,
  segmentPlaybooks,
} from '../../../core/database/schema/business_rules.js';
import { appendLedgerEvent } from '../../ledger/ledger-outbox.util.js';
import { ledgerToolCall, ledgerToolResult } from '../../ledger/ledger-tools.util.js';
import {
  buildReferencePhotos,
  executeDraftProductEnquiry,
} from './orchestration-v2/tool-handlers/draft-product-enquiry.handler.js';
import { executeParkForLater } from './orchestration-v2/tool-handlers/park-for-later.handler.js';
import { executeDraftProforma } from './orchestration-v2/tool-handlers/draft-proforma.handler.js';
import { executeSendCatalogProducts } from './orchestration-v2/tool-handlers/send-catalog-products.handler.js';
import { WhatsappCommerceService } from '../../commerce/whatsapp-commerce.service.js';
import { executeEscalateToHuman } from './orchestration-v2/tool-handlers/escalate-to-human.handler.js';
import { executeSearchProducts } from './orchestration-v2/tool-handlers/search-products.handler.js';
import { MarketingMaterialsService } from '../../marketing-materials/marketing-materials.service.js';
import {
  marketingCaption,
  pickChosenMaterial,
  buildMarketingAliasBlock,
  SHARE_MARKETING_TOOL_DESCRIPTION,
  type MarketingMaterialCandidate,
} from '../../marketing-materials/marketing-materials.util.js';
import {
  categoryDefinition,
  categoryPriceRange,
} from '../../products/category-alias.util.js';
import {
  buildProductMedia,
  pickMediaNamedInReply,
  capOutboundProductMedia,
  isVideoUrl,
  wasSent,
} from '../../products/product-share.util.js';
import {
  findHomeCurrencyFigures,
  formatExportPrice,
  isExportPhone,
  stripHomeCurrencyFromCaption,
  toExportPrice,
  withoutHomePrices,
  type ExportPricingSettings,
} from '../../products/export-price.util.js';
import { executeUpdateLeadInfo } from './orchestration-v2/tool-handlers/update-lead-info.handler.js';
import { executeSaveLeadMemory } from './orchestration-v2/tool-handlers/save-lead-memory.handler.js';
import { executeScheduleFollowup } from './orchestration-v2/tool-handlers/schedule-followup.handler.js';
import { executeScheduleTask } from './orchestration-v2/tool-handlers/schedule-task.handler.js';
import { resolveRequiredFields } from './orchestration-v2/resolve-required-fields.util.js';
import { resolvedFieldsToJsonSchema } from './orchestration-v2/resolved-fields-to-json-schema.util.js';
import { validateReplyStructure } from './orchestration-v2/validate-reply-structure.util.js';
import { correctionConversation, shouldRunRuleJudge } from './orchestration-v2/rule-judge-policy.util.js';
import {
  correctOrHold,
  judgeUnavailableReason,
  validateHoldReason,
  type ValidateHoldTag,
} from './orchestration-v2/validate-gate.util.js';
import { findRateConflict, findWrongAddressedName } from './orchestration-v2/reply-consistency.util.js';
import {
  customerCountryPromptLine,
  gateRulesForCountry,
  resolveCustomerCountry,
} from './orchestration-v2/customer-country.util.js';
import { PROMPT_CACHE_BREAK, splitCacheablePrompt } from '../utils/prompt-cache-split.util.js';
import { splitRulesByScope } from '../utils/always-on-rule.util.js';
import { RULE_PRIORITY_NOTE, rulePromptLine } from '../utils/rule-prompt-line.util.js';
import { stableToolsHash } from '../utils/tool-prefix.util.js';
import { TemplateOffersService } from './template-offers/template-offers.service.js';
import { buildActiveOfferPromptBlock } from './template-offers/template-offer-prompt.util.js';
import { buildSegmentPlaybookPromptBlock } from './segment-playbooks/segment-playbook-prompt.util.js';
import {
  buildCollectModePersona,
  buildCollectModePromptBlock,
  buildCollectModeValidationRule,
  buildSupportModePersona,
  buildSupportModePromptBlock,
  buildSupportModeValidationRule,
  collectModeAllowsTool,
  supportModeAllowsTool,
} from './orchestration-v2/customer-type-mode.util.js';
import { customerTypeModeForLeadRow } from './segment-playbooks/customer-type-mode.query.js';
import {
  RECORD_VENDOR_OFFERING_TOOL,
  executeRecordVendorOffering,
} from './orchestration-v2/tool-handlers/record-vendor-offering.handler.js';
import { VendorsService } from '../../vendors/vendors.service.js';
import { VendorMediaService } from '../../vendors/vendor-media.service.js';
import { firstVendorLabel, isVendorCustomerType } from '../../vendors/vendor-guard.js';
import {
  buildLeadProfile,
  leadRecordUpdatesFromSavedInfo,
  profileHas,
} from '../../leads/utils/lead-profile.util.js';
import {
  buildInternalContextBlock,
  buildKnownContextBlock,
  collectInternalItems,
  findInternalLeak,
  INTERNAL_KEEP_RECENT_MS,
  shortDateTime,
} from './orchestration-v2/lead-context-blocks.util.js';
import { buildPreferredProductsBlock } from './orchestration-v2/preferred-products.util.js';
import { buildStagePromptBlock } from './orchestration-v2/stage-prompt.util.js';
import {
  applyBuyingSignal,
  matchBuyingSignal,
  normalizeUnitConfidence,
} from './buying-signals/buying-signals.util.js';
import {
  buildTurnDiagnostics,
  type ValidateOutcome,
} from './orchestration-v2/turn-diagnostics.util.js';
import { nurtureSegments } from '../../../core/database/schema/nurture.js';
import { logStageMoveActivity } from '../../data-quality/stage-log/stage-move-log.util.js';
import {
  findIntroducedNumbers,
  correctionAddressesVerdict,
  findUngroundedMoneyFigures,
} from './orchestration-v2/validate-correction-guard.util.js';
import { ValidateService } from './orchestration-v2/validate.service.js';
import { StageProgressionService } from '../../leads/stage-progression.service.js';
import { describeTags } from '../utils/rule-tag-descriptions.util.js';
import { gateRulesForCustomerType } from './orchestration-v2/customer-type-gate.util.js';
import type { MessagesAggregatedEvent } from '../../../core/events/event-contracts.js';
import { ProductsService } from '../../products/products.service.js';
import { CategoriesService } from '../../products/categories.service.js';
import { AITool, AIMessage } from '../providers/ai-provider.interface.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { ProformaService } from '../../documents/proforma.service.js';
import { RuntimeStateService } from './lead-runtime/runtime-state.service.js';
import { GoalExtractionService } from './lead-runtime/goal-extraction.service.js';
import { LeadEnquiriesService } from '../../leads/lead-enquiries.service.js';
import { BusinessActionDispatcherService } from './lead-runtime/business-action-dispatcher.service.js';
import { DeterministicExtractionService } from './deterministic-extraction.service.js';
import { abortSignalContext } from './abort-context.js';
import {
  FIELD_DECLINED,
  FIELD_NOT_RELEVANT,
} from '../constants/field-sentinel.js';
import { getSalesMode } from '../utils/sales-mode.util.js';
import {
  applyHardHumanOwned,
  buildClosingDecisionTrace,
} from '../utils/closing-runtime.util.js';
import { resolveReplyLanguage } from '../utils/resolve-reply-language.util.js';
import {
  CONTACT_RULE_TAGS,
  buildContactNumberPromptBlock,
  isContactNumberAsk,
} from '../utils/contact-number-ask.util.js';
import {
  STALE_REPLY_DROP_TTL_SECONDS,
  newestCustomerMessageAt,
  newestTurnWorthyCustomerMessage,
  staleDraftVerdict,
  staleReplyDropKey,
  type StaleDraftVerdict,
} from '../utils/stale-reply-guard.util.js';
import { isAiWrittenMessage } from '../utils/ai-written-message.util.js';
import {
  lockRetryJob,
  scheduleAggregationJob,
} from '../../evolution/queues/schedule-aggregation-job.util.js';
import { inferRoutingFieldsFromContext } from '../utils/routing-field-inference.util.js';
import {
  extractPhoneFromChatText,
  isPlatformSenderId,
  parseFacebookLeadFormMessage,
  resolvePhoneForAiPrompt,
  SOCIAL_PHONE_MISSING,
  toStoredLeadPhone,
} from '../../leads/utils/phone.util.js';
import {
  personNameForExtractionSeed,
  shouldReplaceLeadName,
} from '../../leads/utils/lead-name.util.js';
import {
  CATALOG_SEARCH_REQUIRED_RETRY_PROMPT,
  SEARCH_RESULT_MESSAGE_REQUIRED_RETRY_PROMPT,
  findPromptScaffoldLeak,
  normalizeAiReplyText,
  shouldAutoAttachSearchImages,
  shouldForceCatalogSearchRetry,
  stripJsonStructureLeakFromMessage,
} from '../utils/normalize-ai-reply.util.js';
import { isCustomerOptOutMessage } from '../utils/customer-opt-out.util.js';
import {
  historyLineText,
  isTeamSentRow,
  TEAM_REPLY_MARKER,
  optOutProbeText,
  sentPhotoNames,
  MAX_CURRENT_TURN_CHARS,
} from '../utils/history-line.util.js';
import { messageText } from '../utils/memory-input.util.js';
import {
  AUTO_REPLY_META_KEY,
  looksLikeAutoReply,
  validateSaysNoReplyNeeded,
} from '../utils/auto-reply.util.js';

import { buildContinuityPromptSections } from '../utils/conversation-continuity-prompt.util.js';
import {
  extractInboundCustomerImages,
  isImageOnlyCustomerContent,
  type InboundCustomerImageRef,
} from '../../products/customer-inbound-media.util.js';
import {
  applyBroadcastMaterialSeed,
  seedBroadcastMaterialFacts,
} from '../utils/broadcast-memory-seed.util.js';
import type { LastOutboundTemplateContext } from '../utils/outbound-template-context.util.js';
import { withSocialPhoneAsk } from '../utils/social-phone-ask.util.js';
import {
  AI_API_FAILURE_MAX_RETRIES,
  getApiFailureRetryDelayMs,
  getApiFailureRetryJobId,
  isRecoverableAiProviderFailure,
} from '../utils/ai-provider-failure.util.js';
import { AI_PROVIDER_WAITING_REASON } from '../utils/ai-provider-waiting.util.js';
import { resolveInstanceAiMode } from '../../../shared/utils/instance-ai-mode.util.js';
import {
  CUSTOMER_ASKED_FOR_PRICING_KEY,
  isPriceAskIntent,
  isPriceAskOnlyEscalation,
  isPriceAskText,
  shouldMarkCustomerAskedForPricing,
} from '../utils/ai-price-ask.util.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import {
  buildEscalationHoldingMessage,
  isEscalationHoldingMessage,
  parseOutboundMessageContent,
} from '../utils/escalation-holding-message.util.js';
import { EscalationArbiterService } from './escalation-arbiter/escalation-arbiter.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import type { SoftEscalationTrigger } from '../constants/arbiter-decision.types.js';
import { NurtureClassifierService } from '../../nurture/services/nurture-classifier.service.js';
import { FollowupLifecycleService } from '../../followups/followup-lifecycle.service.js';
import { FollowupsService } from '../../followups/followups.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { resetSessionKeeperMemory } from '../../followups/utils/followup-dispatch.util.js';
import { CORE_RULE_KEYWORDS, isAlwaysOnRule } from '../utils/always-on-rule.util.js';
import { DomainEventsService } from '../../ai-employees/events/domain-events.service.js';
import { textOf } from '../../../shared/utils/text-of.util.js';

/** Validate's reason says the customer's message is an automated / auto-reply, not a person. */
const AUTO_REPLY_VERDICT = /auto[-\s]?(?:reply|replies|respon)|automated|business greeting/i;

/** Deterministic order for DB rows that arrive without ORDER BY, so cached prompt text is stable. */
function sortForStablePrompt<T>(rows: T[], keyOf: (row: T) => string): T[] {
  return [...rows].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
}

@Injectable()
export class AiAgentService {
  private readonly logger = new Logger(AiAgentService.name);
  private activeControllers = new Map<string, AbortController>();

  constructor(
    private readonly db: DatabaseService,
    private readonly inboxService: InboxService,
    private readonly aiOperations: AiOperationsService,
    private readonly contextBuilder: ContextBuilderService,
    private readonly aiCore: AiCoreService,
    private readonly productsService: ProductsService,
    private readonly categoriesService: CategoriesService,
    private readonly realtimeGateway: RealtimeGateway,
    @Inject(forwardRef(() => ProformaService))
    private readonly proformas: ProformaService,
    private readonly whatsappCommerce: WhatsappCommerceService,
    private readonly runtimeStateService: RuntimeStateService,
    private readonly goalExtraction: GoalExtractionService,
    @Inject(forwardRef(() => LeadEnquiriesService))
    private readonly leadEnquiries: LeadEnquiriesService,
    private readonly dispatcher: BusinessActionDispatcherService,
    private readonly deterministicExtraction: DeterministicExtractionService,
    private readonly escalationArbiter: EscalationArbiterService,
    @InjectQueue('message-aggregation')
    private readonly aggregationQueue: Queue,
    private readonly templateOffers: TemplateOffersService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => NurtureClassifierService))
    private readonly nurtureClassifier: NurtureClassifierService,
    @Inject(forwardRef(() => FollowupLifecycleService))
    private readonly followupLifecycle: FollowupLifecycleService,
    @Inject(forwardRef(() => StageProgressionService))
    private readonly stageProgression: StageProgressionService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followupsService: FollowupsService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    private readonly validateService: ValidateService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional() private readonly aiStopLabels?: AiStopLabelsService,
    @Optional()
    @Inject(forwardRef(() => VendorsService))
    private readonly vendorsService?: VendorsService,
    @Optional()
    @Inject(forwardRef(() => VendorMediaService))
    private readonly vendorMedia?: VendorMediaService,
    @Optional()
    @Inject(forwardRef(() => MarketingMaterialsService))
    private readonly marketingMaterials?: MarketingMaterialsService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
    /** Memory v2 (docs/agent-memory), reached lazily; a no-op unless agentMemoryV2 is on. */
    @Optional() moduleRef?: ModuleRef,
  ) {
    this.memoryV2 = new MemoryBridge(moduleRef);
    this.moduleRefForTrading = moduleRef;
  }

  private readonly moduleRefForTrading?: ModuleRef;

  /**
   * Trading desk inbound hook (modules/trading/CONTRACT.md "Inbound hook"): true when the trading desk
   * answers this customer turn (open trade deal: offer / acceptance / relay question, or a new sourcing
   * deal from a photo the stock cannot serve). Off unless settings.trading.enabled. Never throws: any
   * failure means the normal AI reply goes as before.
   */
  private async tradingHandles(event: MessagesAggregatedEvent): Promise<boolean> {
    if (!this.moduleRefForTrading || event.isSystemResume || event.isClosingContinuation || event.isProcessContinuation) return false;
    try {
      const hook = this.moduleRefForTrading.get<TradeInboundPort>(TRADE_INBOUND, { strict: false });
      if (!hook) return false;
      const [m] = await this.db.db
        .select({ id: messages.id, content: messages.content, metadata: messages.metadata })
        .from(messages)
        .where(and(eq(messages.conversationId, event.conversationId), eq(messages.senderType, 'customer'), isNull(messages.deletedAt)))
        .orderBy(desc(messages.createdAt))
        .limit(1);
      if (!m) return false;
      const res = await hook.onMessage(
        event.organizationId,
        event.conversationId,
        null,
        { id: m.id, content: event.content || m.content, metadata: (m.metadata as Record<string, unknown>) ?? null },
        { allowIntake: true },
      );
      if (res?.handled) this.logger.log(`[AiAgentService] Trading desk handled ${event.conversationId} (${res.route ?? 'trade'}): normal reply skipped`);
      return res?.handled === true;
    } catch (err: any) {
      this.logger.warn(`[AiAgentService] Trading hook skipped for ${event.conversationId}: ${err?.message || err}`);
      return false;
    }
  }

  private readonly memoryV2: MemoryBridge;

  /**
   * Memory v2 live mode: trusted org facts + this lead's notes (always wrapped as data) for the
   * reply prompt. '' when memory v2 is not live for replies, or on any failure.
   */
  private async replyMemoryNotes(organizationId: string, leadId: string, query: string): Promise<string> {
    const res = await this.memoryV2
      .recall('reply', {
        organizationId,
        scopes: scopesForSurface('reply', { organizationId, leadId }),
        query: String(query || '').slice(0, 2000),
        tokenBudget: REPLY_RECALL_TOKENS,
        orgTrustedOnly: true,
      })
      .catch(() => null);
    return replyMemoryBlock(res);
  }

  /** Library items this chat never received, best match for the customer's message first. */
  private async liveMarketingCandidates(
    organizationId: string,
    conversationId: string,
    queryText: string,
  ): Promise<MarketingMaterialCandidate[]> {
    if (!this.marketingMaterials) return [];
    try {
      const sentMediaKeys = await this.productsService.recentlySentMediaUrls(
        conversationId,
        365,
      );
      return await this.marketingMaterials.findCandidates(organizationId, {
        queryText,
        sentMediaKeys,
        limit: 8,
      });
    } catch (err: any) {
      this.logger.warn(`[Marketing] candidates unavailable: ${err?.message || err}`);
      return [];
    }
  }

  /** The org's Lead Fields (undefined → the starter dictionary is used by every helper). */
  private async leadFieldIndex(organizationId: string): Promise<LeadFieldIndex | undefined> {
    try {
      return await this.leadFields?.index(organizationId);
    } catch (err: any) {
      this.logger.warn(`[LeadFields] index unavailable for ${organizationId}: ${err?.message || err}`);
      return undefined;
    }
  }

  private apiRetryPendingKey(conversationId: string): string {
    return `ai-retry-pending:${conversationId}`;
  }

  /**
   * search_products (or the photo pre-match) ran for this chat in the 24 h before this turn: the
   * decision trace of an earlier AI reply lists it under toolsCalled. Read-only, never throws.
   */
  private async catalogueSearchedRecently(conversationId: string, beforeMs: number): Promise<boolean> {
    try {
      const rows = (await this.db.db.execute(sql`
        SELECT 1 FROM messages
        WHERE conversation_id = ${conversationId} AND deleted_at IS NULL
          AND created_at >= ${new Date(beforeMs - 24 * 3_600_000).toISOString()}::timestamptz
          AND created_at < ${new Date(beforeMs).toISOString()}::timestamptz
          AND (metadata->'decisionTrace'->'toolsCalled') ?| ${[...CATALOGUE_SEARCH_TOOLS]}::text[]
        LIMIT 1`)) as unknown;
      const list = Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] })?.rows ?? []);
      return list.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Checks a finished draft against customer messages saved after the ones this turn read
   * (staleDraftVerdict). On "drop" it makes sure an aggregation job will answer them — normally the
   * one the inbound worker queued; a job that has not started is kept as it is. Messages the inbound
   * worker gives no turn (his bot's auto-reply, a closed-deal hold) do not count. Capped by
   * STALE_REPLY_MAX_DROPS in a row so a customer who keeps typing still gets a reply.
   */
  private async staleDraftVerdictForTurn(
    event: MessagesAggregatedEvent,
    readUntil: Date | null,
  ): Promise<StaleDraftVerdict> {
    if (!readUntil) return 'send';
    try {
      const newerRows = await this.db.db
        .select({ createdAt: messages.createdAt, metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, event.conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
            gt(messages.createdAt, readUntil),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(20);
      const newer = newestTurnWorthyCustomerMessage(newerRows);
      const key = staleReplyDropKey(event.conversationId);
      const dropsSoFar = Number(await this.redis.get(key)) || 0;
      const verdict = staleDraftVerdict({ newerCustomerMessage: Boolean(newer), dropsSoFar });
      if (verdict === 'send_then_follow_up') {
        this.logger.log(
          `[AiAgentService] Stale draft cap reached for ${event.conversationId}: sending, then a follow-up turn answers the message from ${newer!.createdAt.toISOString()}.`,
        );
      }
      if (verdict !== 'drop') return verdict;
      await this.redis.set(key, String(dropsSoFar + 1), STALE_REPLY_DROP_TTL_SECONDS);
      await scheduleAggregationJob(
        this.aggregationQueue as any,
        {
          organizationId: event.organizationId,
          conversationId: event.conversationId,
          providerInstanceId: event.providerInstanceId,
          channel: event.channel,
        },
        { delayMs: 2000, keepPending: true, warn: (msg) => this.logger.warn(msg) },
      );
      this.logger.log(
        `[AiAgentService] Dropped stale draft for ${event.conversationId}: customer wrote again at ${newer!.createdAt.toISOString()} while the reply was being made; the next turn answers the whole burst.`,
      );
      return 'drop';
    } catch (err: any) {
      // Never lose the reply over the check itself.
      this.logger.warn(`[AiAgentService] Stale draft check failed for ${event.conversationId}: ${err.message}`);
      return 'send';
    }
  }

  /**
   * After a stale draft went out at the cap: one turn for the customer messages saved after
   * `readUntil`. Their own job would find our reply (dated now()) on top of them and skip them.
   */
  private async queueUnansweredAfterStaleReply(
    event: MessagesAggregatedEvent,
    readUntil: Date,
  ): Promise<void> {
    try {
      await this.aggregationQueue.add(
        'aggregate',
        {
          organizationId: event.organizationId,
          conversationId: event.conversationId,
          providerInstanceId: event.providerInstanceId,
          channel: event.channel,
          answerCustomerMessagesAfter: readUntil.toISOString(),
        },
        {
          jobId: `aggregate-${event.conversationId}-unanswered`,
          delay: 2000,
          removeOnComplete: true,
          removeOnFail: false,
        },
      );
    } catch (err: any) {
      this.logger.warn(
        `[AiAgentService] Could not queue the follow-up turn for ${event.conversationId}: ${err.message}`,
      );
    }
  }

  private async cancelPendingApiRetries(conversationId: string): Promise<void> {
    // Only one retry is pending per chat; its attempt number is kept in Redis.
    const attempts = new Set<number>([1, 2]);
    try {
      const pending = Number(await this.redis.get(this.apiRetryPendingKey(conversationId)));
      if (pending > 0) attempts.add(pending);
      await this.redis.getClient().del(this.apiRetryPendingKey(conversationId));
    } catch {
      // fall back to the first attempts only
    }
    for (const attempt of attempts) {
      try {
        const job = await this.aggregationQueue.getJob(
          getApiFailureRetryJobId(conversationId, attempt),
        );
        if (job) {
          await job.remove();
        }
      } catch (err: any) {
        this.logger.warn(
          `Failed to cancel API retry job for ${conversationId}: ${err.message}`,
        );
      }
    }
  }

  /**
   * Bind outbound template + seed material facts so the AI can fast-forward discovery without
   * re-asking (e.g. the product named in the broadcast the customer replied to).
   */
  private applyTemplateAndBroadcastContinuity(
    leadState: any,
    templateCtx?: LastOutboundTemplateContext | null,
  ): void {
    if (!leadState.runtimeContext) leadState.runtimeContext = {};

    if (templateCtx?.templateName) {
      leadState.runtimeContext.lastOutboundTemplate = templateCtx;
    }

    const seed = seedBroadcastMaterialFacts({
      extractedData: leadState.extractedData,
      template:
        templateCtx ||
        (leadState.runtimeContext.lastOutboundTemplate as
          | LastOutboundTemplateContext
          | undefined),
    });
    if (seed.changed) {
      leadState.extractedData = applyBroadcastMaterialSeed(
        leadState.extractedData,
        seed,
      );
      this.logger.log(
        `[Continuity] Seeded broadcast material facts: ${JSON.stringify(seed.seeded)}`,
      );
    }
  }

  /**
   * Catalog facet names for structured search_products (category / color filters).
   * Cached briefly so we don't hit the categories API every AI turn.
   */
  private async getCatalogSearchFacets(organizationId: string): Promise<{
    categories: string[];
    colors: string[];
    /** product-discovery #7: category name → owner/AI definition (only those that have one). */
    definitions?: Record<string, string>;
    /** Owner-written indicative price range per category (e.g. "₹150–2000/sqft"). */
    priceRanges?: Record<string, string>;
  }> {
    const cacheKey = `ai_catalog_facets:${organizationId}`;
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (
          parsed &&
          Array.isArray(parsed.categories) &&
          Array.isArray(parsed.colors)
        ) {
          return parsed;
        }
      }
    } catch {
      // ignore cache parse errors
    }

    let categories: string[] = [];
    const definitions: Record<string, string> = {};
    const priceRanges: Record<string, string> = {};
    try {
      const rows = await this.categoriesService.findAll(organizationId);
      categories = (rows || [])
        .map((c: any) => String(c?.name || '').trim())
        .filter(Boolean)
        .slice(0, 40);
      for (const c of (rows || []) as any[]) {
        const def = categoryDefinition(c?.description);
        if (c?.name && def) definitions[String(c.name).trim()] = def.slice(0, 200);
        const range = categoryPriceRange(c?.description);
        if (c?.name && range) priceRanges[String(c.name).trim()] = range.slice(0, 80);
      }
    } catch (err: any) {
      this.logger.warn(
        `[CatalogFacets] Failed to load categories: ${err?.message || err}`,
      );
    }

    let colors: string[] = [];
    try {
      colors = await this.productsService.listFacetValues(
        organizationId,
        'color',
        40,
      );
    } catch (err: any) {
      this.logger.warn(
        `[CatalogFacets] Failed to load colors: ${err?.message || err}`,
      );
    }

    // R1: sorted so the search_products schema (part of the cached tool prefix) is byte-identical
    // across turns and processes; only a catalog edit changes it.
    const sortedRecord = (rec: Record<string, string>) =>
      Object.fromEntries(Object.entries(rec).sort(([a], [b]) => a.localeCompare(b)));
    const facets = {
      categories: [...categories].sort((a, b) => a.localeCompare(b)),
      colors: [...colors].sort((a, b) => a.localeCompare(b)),
      definitions: sortedRecord(definitions),
      priceRanges: sortedRecord(priceRanges),
    };
    try {
      await this.redis.set(cacheKey, JSON.stringify(facets), 900);
    } catch {
      // ignore cache write errors
    }
    return facets;
  }

  private async scheduleApiFailureRetry(
    event: MessagesAggregatedEvent,
  ): Promise<boolean> {
    const currentAttempt = event.apiFailureRetryAttempt ?? 0;
    if (currentAttempt >= AI_API_FAILURE_MAX_RETRIES) {
      return false;
    }

    const nextAttempt = currentAttempt + 1;
    const delay = getApiFailureRetryDelayMs(nextAttempt);
    if (delay == null) return false;

    try {
      const existingJob = await this.aggregationQueue.getJob(
        getApiFailureRetryJobId(event.conversationId, nextAttempt),
      );
      if (existingJob) {
        await existingJob.remove();
      }

      await this.aggregationQueue.add(
        'retry-ai-processing',
        {
          organizationId: event.organizationId,
          conversationId: event.conversationId,
          providerInstanceId: event.providerInstanceId,
          channel: event.channel,
          apiFailureRetryAttempt: nextAttempt,
          fallbackContent: event.content,
        },
        {
          jobId: getApiFailureRetryJobId(event.conversationId, nextAttempt),
          delay,
          removeOnComplete: true,
          removeOnFail: false,
        },
      );

      await this.redis
        .set(this.apiRetryPendingKey(event.conversationId), String(nextAttempt), 6 * 60 * 60)
        .catch(() => undefined);
      this.logger.warn(
        `[AiAgentService] Scheduled API failure retry ${nextAttempt}/${AI_API_FAILURE_MAX_RETRIES} for conversation ${event.conversationId} in ${Math.round(delay / 1000)}s`,
      );
      return true;
    } catch (err: any) {
      this.logger.error(
        `Failed to schedule API failure retry for ${event.conversationId}: ${err.message}`,
      );
      return false;
    }
  }

  private async scheduleArbiterRecoveryPass(
    event: MessagesAggregatedEvent,
  ): Promise<void> {
    try {
      const jobId = `arbiter-recovery-${event.conversationId}-${Date.now()}`;
      await this.aggregationQueue.add(
        'aggregate',
        {
          organizationId: event.organizationId,
          conversationId: event.conversationId,
          providerInstanceId: event.providerInstanceId,
          channel: event.channel,
          fallbackContent: event.content,
          isArbiterRecoveryPass: true,
        },
        {
          jobId,
          delay: 500,
          removeOnComplete: true,
          removeOnFail: false,
        },
      );
      this.logger.log(
        `[Arbiter] Scheduled recovery AI pass for conversation ${event.conversationId}`,
      );
    } catch (err: any) {
      this.logger.error(
        `Failed to schedule arbiter recovery for ${event.conversationId}: ${err.message}`,
      );
    }
  }

  private async handleApiFailureHandoff(
    event: MessagesAggregatedEvent,
    _handoffCtx: {
      suppressOutboundToCustomer: boolean;
      leadId?: string;
      messageAnalysis: { intent: string; intentConfidence?: number };
    },
  ): Promise<void> {
    // Provider/quota outages are infrastructure waits — not human escalations.
    // Pause AI quietly so the lead shows as "waiting" on the pipeline; the
    // org can resume after recharging quota / provider recovery.
    const instanceAiMode = await resolveInstanceAiMode(
      this.db,
      event.providerInstanceId,
    );
    if (instanceAiMode === 'passive' || instanceAiMode === 'disabled') {
      this.logger.log(
        `[AiAgentService] Skipping API failure wait for ${event.conversationId}: channel is ${instanceAiMode} (human-handled).`,
      );
      return;
    }

    const reason = AI_PROVIDER_WAITING_REASON;

    const [conversation] = await this.db.db
      .select({ aiStatus: conversations.aiStatus })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, event.conversationId),
          eq(conversations.organizationId, event.organizationId),
        ),
      )
      .limit(1);

    if (!conversation || conversation.aiStatus !== 'active') {
      this.logger.log(
        `[AiAgentService] Skipping API failure wait for ${event.conversationId}: conversation already handled (aiStatus=${conversation?.aiStatus ?? 'missing'}).`,
      );
      return;
    }

    await this.inboxService.pauseAi(
      event.organizationId,
      null,
      event.conversationId,
      reason,
      'paused_by_system',
      {
        skipAgentNotification: true,
        escalationCategory: 'api_failure',
        skipTaskCreation: true,
      },
    );

    this.logger.warn(
      `[AiAgentService] AI paused in provider-wait mode for conversation ${event.conversationId} (no human escalation).`,
    );
  }

  private applyRoutingFieldInference(
    leadState: any,
    latestMessage?: string,
  ): void {
    const inferred = inferRoutingFieldsFromContext(
      leadState.extractedData || {},
      latestMessage,
    );
    if (Object.keys(inferred).length > 0) {
      leadState.extractedData = {
        ...leadState.extractedData,
        ...inferred,
      };
      this.logger.log(
        `[Routing Inference] Applied: ${JSON.stringify(inferred)}`,
      );
    }
  }

  private async applyLeadFormPreExtraction(
    leadId: string,
    lead: { phone?: string | null; name?: string | null },
    leadState: {
      extractedData?: Record<string, unknown>;
    },
    event: MessagesAggregatedEvent,
  ): Promise<void> {
    if (event.channel !== 'messenger' && event.channel !== 'instagram') return;

    const parsed = parseFacebookLeadFormMessage(event.content || '');
    if (!parsed) {
      await this.applySocialChatPhone(leadId, lead, leadState, event);
      return;
    }

    const phoneFieldKey = 'phone';
    const nameFieldKey: string | null = null;

    const updates: Record<string, string> = {};
    if (parsed.phone) updates[phoneFieldKey] = parsed.phone;
    if (parsed.city) updates.location = parsed.city;
    if (parsed.fullName && nameFieldKey)
      updates[nameFieldKey] = parsed.fullName;
    else if (parsed.fullName) updates.contact_name = parsed.fullName;

    if (Object.keys(updates).length === 0) return;

    leadState.extractedData = {
      ...(leadState.extractedData || {}),
      ...updates,
    };

    await this.goalExtraction.parseAndPersistExtraction(leadId, updates);

    if (updates[phoneFieldKey]) {
      lead.phone = updates[phoneFieldKey];
      this.emitSocialPhone(leadId, event);
    }
    if (nameFieldKey && updates[nameFieldKey])
      lead.name = updates[nameFieldKey];
  }

  /**
   * An Instagram/Messenger customer typed their number in chat: save it on the
   * lead right away (extracted_data + leads.phone) and move the chat onto
   * WhatsApp, so follow-ups can use WhatsApp. Deterministic — it does not
   * wait for the model to call a tool, which no default stage offers.
   */
  private async applySocialChatPhone(
    leadId: string,
    lead: { phone?: string | null },
    leadState: { extractedData?: Record<string, unknown> },
    event: MessagesAggregatedEvent,
  ): Promise<void> {
    if (lead.phone && !isPlatformSenderId(lead.phone)) return;
    const chatPhone = extractPhoneFromChatText(event.content);
    if (!chatPhone) return;
    // Store with country code (extractPhoneFromChatText returns 10-digit local).
    const phone = toStoredLeadPhone(chatPhone) || chatPhone;
    try {
      await this.goalExtraction.parseAndPersistExtraction(leadId, { phone });
      leadState.extractedData = { ...(leadState.extractedData || {}), phone };
      lead.phone = phone;
      this.logger.log(`[SocialPhone] Lead ${leadId} phone saved from chat`);
      this.emitSocialPhone(leadId, event);
    } catch (err: any) {
      this.logger.warn(
        `[SocialPhone] Lead ${leadId} phone not saved: ${err?.message || err}`,
      );
    }
  }

  /** The chat may now move to WhatsApp (SocialWhatsappHandoffService decides). */
  private emitSocialPhone(leadId: string, event: MessagesAggregatedEvent): void {
    if (!event.conversationId) return;
    const payload: SocialPhoneCapturedEvent = {
      organizationId: event.organizationId,
      leadId,
      conversationId: event.conversationId,
    };
    this.eventEmitter?.emit(SOCIAL_PHONE_CAPTURED, payload);
  }

  private resolveCustomerPhoneForPrompt(
    lead: { phone?: string | null },
    leadState: { extractedData?: Record<string, unknown> },
    channel: string,
    conversationCustomerPhone?: string | null,
  ): string {
    return resolvePhoneForAiPrompt({
      conversationCustomerPhone,
      leadPhone: lead.phone,
      extractedData: leadState.extractedData,
      channel,
    });
  }

  private async gateSoftEscalationWithArbiter(params: {
    organizationId: string;
    conversationId: string;
    leadId: string;
    leadState: any;
    triggerType: SoftEscalationTrigger;
    proposedPauseReason: string;
    proposedEscalationReason?: string;
    messageAnalysis?: any;
    recentMessages?: Array<{
      senderType: string;
      content: string;
      isInternal?: boolean;
      metadata?: Record<string, unknown> | null;
    }>;
    isPlayground?: boolean;
  }): Promise<
    | { action: 'continue'; needsAgentReview?: boolean }
    | {
        action: 'escalate';
        handoffMessage?: string | null;
        skipCustomerMessage?: boolean;
      }
    | { action: 'bypass' }
  > {
    const lastOutbound = await this.getLastOutboundMessage(
      params.conversationId,
    );
    const lastOutboundIsHolding = lastOutbound
      ? isEscalationHoldingMessage(lastOutbound.text, lastOutbound.metadata)
      : false;

    const [conversation] = await this.db.db
      .select({ assignedUserId: conversations.assignedUserId })
      .from(conversations)
      .where(eq(conversations.id, params.conversationId))
      .limit(1);

    let assignedAgent:
      | { name: string; whatsapp: string | null; email: string | null }
      | undefined;
    if (conversation?.assignedUserId) {
      const [agent] = await this.db.db
        .select({
          name: users.name,
          email: users.email,
          profile: users.profile,
        })
        .from(users)
        .where(eq(users.id, conversation.assignedUserId))
        .limit(1);
      const profile = agent?.profile as Record<string, unknown> | undefined;
      assignedAgent = {
        name: agent?.name || 'Agent',
        whatsapp:
          typeof profile?.whatsappNumber === 'string'
            ? profile.whatsappNumber
            : null,
        email: agent?.email || null,
      };
    }

    const result = await this.escalationArbiter.evaluateSoftEscalation({
      organizationId: params.organizationId,
      conversationId: params.conversationId,
      leadId: params.leadId,
      triggerType: params.triggerType,
      proposedPauseReason: params.proposedPauseReason,
      proposedEscalationReason: params.proposedEscalationReason,
      triggerConfidence: params.messageAnalysis?.escalationConfidence,
      messageIntent: params.messageAnalysis?.intent,
      leadState: {
        extractedData: params.leadState.extractedData || {},
        adminHints: params.leadState.adminHints,
      },
      chatMessages: params.recentMessages || [],
      assignedAgent,
      lastOutboundIsHolding,
      isPlayground: params.isPlayground,
    });

    if (result.outcome === 'block_escalation') {
      const reloaded = await this.runtimeStateService.loadRuntimeState(
        params.leadId,
      );
      if (reloaded?.leadState) {
        Object.assign(params.leadState, reloaded.leadState);
      }
      this.logger.log(
        `[Arbiter] Blocked soft escalation (${params.triggerType}) for lead ${params.leadId}`,
      );

      return { action: 'continue', needsAgentReview: result.needsAgentReview };
    }

    if (result.outcome === 'bypass') {
      return { action: 'bypass' };
    }

    return {
      action: 'escalate',
      handoffMessage: result.handoffMessage,
      skipCustomerMessage: result.skipCustomerMessage,
    };
  }

  /**
   * Name + WhatsApp of a team member the AI may hand to a customer: only someone who is still an
   * unblocked member of this org (users is a global table — a removed or blocked member can still
   * be a chat's assignee or a lead's owner). Read only, never assigns anyone.
   */
  private async shareableMemberWhatsapp(
    organizationId: string,
    userId: string | null | undefined,
  ): Promise<{ agentName: string | null; agentWhatsapp: string | null }> {
    if (!userId) return { agentName: null, agentWhatsapp: null };
    try {
      const [agent] = await this.db.db
        .select({ name: users.name, profile: users.profile })
        .from(users)
        .innerJoin(
          organizationMemberships,
          and(
            eq(organizationMemberships.userId, users.id),
            eq(organizationMemberships.organizationId, organizationId),
            isNull(organizationMemberships.blockedAt),
          ),
        )
        .where(eq(users.id, userId))
        .limit(1);
      const whatsapp = (agent?.profile as Record<string, unknown> | undefined)?.whatsappNumber;
      return {
        agentName: agent?.name || null,
        agentWhatsapp: typeof whatsapp === 'string' && whatsapp.trim() ? whatsapp.trim() : null,
      };
    } catch (err: any) {
      this.logger.warn(`[AiAgentService] Contact number lookup failed: ${err.message}`);
      return { agentName: null, agentWhatsapp: null };
    }
  }

  private async getLastOutboundMessage(
    conversationId: string,
  ): Promise<{ text: string; metadata: Record<string, unknown> } | null> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [row] = await this.db.db
      .select({
        content: messages.content,
        metadata: messages.metadata,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          or(
            eq(messages.senderType, 'user'),
            eq(messages.senderType, 'system'),
            eq(messages.senderType, 'ai'),
          ),
          gte(messages.createdAt, since),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    if (!row) {
      return null;
    }

    return {
      text: parseOutboundMessageContent(row.content),
      metadata: (row.metadata as Record<string, unknown>) || {},
    };
  }

  private async shouldSkipEscalationHoldingMessage(
    conversationId: string,
  ): Promise<boolean> {
    const lastOutbound = await this.getLastOutboundMessage(conversationId);
    if (!lastOutbound) {
      return false;
    }

    return isEscalationHoldingMessage(lastOutbound.text, lastOutbound.metadata);
  }

  private async resolveHoldingMessageContext(
    organizationId: string,
    conversationId: string,
    lead?: { name?: string | null; id?: string },
    leadState?: { extractedData?: Record<string, unknown> },
  ): Promise<{
    customerName: string | null;
    agentName: string | null;
    agentWhatsapp: string | null;
  }> {
    await this.inboxService.ensureEscalationAgentAssigned(
      organizationId,
      conversationId,
      lead?.id ?? null,
    );

    const [conversation] = await this.db.db
      .select({ assignedUserId: conversations.assignedUserId })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId),
        ),
      )
      .limit(1);

    let agentName: string | null = null;
    let agentWhatsapp: string | null = null;

    if (conversation?.assignedUserId) {
      // A removed / blocked member can still be the assignee: never hand out his number.
      ({ agentName, agentWhatsapp } = await this.shareableMemberWhatsapp(
        organizationId,
        conversation.assignedUserId,
      ));
    }

    return {
      customerName: lead?.name || null,
      agentName,
      agentWhatsapp,
    };
  }

  /**
   * One corrective regeneration attempt when the Validate step blocks a drafted reply — see
   * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10u. Every other guardrail in
   * this turn (the AI-LOOP's forced retries, the catalog-search guard) gets at least one retry
   * before giving up on the customer; Validate was the one exception, escalating on the very first
   * block even though its own judge model (a small/fast/cheap tier, deliberately — see
   * validate.service.ts's file header) can misjudge a genuinely fine reply — confirmed live: it once
   * claimed a reply "combined two questions" quoting a "kya...?" phrase that didn't actually appear
   * in the draft. Deliberately isolated (plain string prompt, no tools, no conversation history) so
   * it can't itself get stuck in the same "tool call with no message" failure mode as the main loop.
   * Runs only on the already-rare path where Validate blocks something, so the extra call is cheap
   * in aggregate.
   */
  /**
   * Audit R6: wrong name / rate conflict in a drafted reply (reply-consistency.util.ts). A name the
   * recent window does not explain is looked up in the whole chat (the customer typed it) and the
   * team list (a colleague named at a line start) before the reply is held.
   */
  private async findReplyConsistencyHold(p: {
    organizationId: string;
    conversationId: string;
    reply: string;
    leadName: string | null;
    customerText: string;
    ownNames: Array<string | null | undefined>;
    earlierReplies: string[];
  }): Promise<{
    tag: 'wrong_name' | 'rate_conflict';
    reason: string;
    evidence: string;
    /** What the one retry is told to do, with the right fact. */
    fix: string;
    /** Text the retry may take figures from (the rate this chat already gave). */
    allowedText: string | null;
  } | null> {
    try {
      const wrong = findWrongAddressedName({
        reply: p.reply,
        trustedNames: [p.leadName],
        customerText: p.customerText,
        ownNames: p.ownNames,
      });
      if (wrong) {
        const first = wrong.name.split(/\s+/)[0];
        const like = `%${first.replace(/[%_\\]/g, '')}%`;
        const seen = await this.db.db.execute(sql`
          select (
            exists (select 1 from messages m where m.conversation_id = ${p.conversationId}::uuid and m.deleted_at is null
                     and (m.sender_type = 'customer' or m.is_internal = true) and m.content ilike ${like})
            or exists (select 1 from organization_memberships om join users u on u.id = om.user_id
                        where om.organization_id = ${p.organizationId}::uuid and u.name ilike ${like})
          ) as known`);
        const known = !!((seen as any).rows ?? seen)?.[0]?.known;
        if (!known) {
          return {
            tag: 'wrong_name',
            evidence: wrong.name,
            reason: `Your draft called the customer "${wrong.name}"${wrong.expected ? `, but the lead's name is ${wrong.expected}` : ', but that is not their name'}`,
            fix: wrong.expected
              ? `Address the customer as "${wrong.expected.split(/\s+/)[0]} ji" or use no name. Never use "${wrong.name}".`
              : `Use no name at all. Never use "${wrong.name}".`,
            allowedText: null,
          };
        }
      }
      const conflict = findRateConflict({
        reply: p.reply,
        earlierReplies: p.earlierReplies,
        customerText: p.customerText,
        ignoreWords: [p.leadName, ...p.ownNames],
      });
      if (conflict) {
        return {
          tag: 'rate_conflict',
          evidence: conflict.now,
          reason: `Your draft quoted ${conflict.now} for ${conflict.product}, but this chat already gave ${conflict.earlier}`,
          fix: `Keep to the rate this chat already gave (${conflict.earlier}) for ${conflict.product}, or say the team will confirm the exact rate for that block. Do not quote ${conflict.now}.`,
          allowedText: conflict.earlier,
        };
      }
    } catch (err: any) {
      this.logger.warn(
        `[Validate] consistency check failed for ${p.conversationId}: ${err?.message || err}`,
      );
    }
    return null;
  }

  private async attemptValidateCorrectiveRegeneration(params: {
    organizationId: string;
    systemPrompt: string;
    customerMessage: string;
    draftReply: string;
    violationReason: string;
    /** The judge's own instruction for the rewrite ("Start with a greeting using the name"). */
    fix?: string | null;
    /** Recent turns, oldest first, so the rewrite answers in context like the first draft did. */
    conversation?: string;
  }): Promise<string | null> {
    const correctionPrompt = [
      'Your drafted reply to this customer was stopped by a quality check before it was sent. Rewrite it so it is a better reply: fix the problem below and keep everything in the draft that was right (facts, product, intent, language, tone).',
      params.conversation ? `Conversation so far (oldest first):\n${params.conversation}` : '',
      `Customer's latest message: "${params.customerMessage}"`,
      `Your stopped draft: "${params.draftReply}"`,
      `Why it was stopped: ${params.violationReason}`,
      `What to do instead: ${params.fix?.trim() || 'Fix exactly that problem; change nothing else that was right.'}`,
      'Do NOT add any new facts: no price, rate, quantity, size, phone number, link, or product that is not already in your draft. If following the instruction would need information you do not have, leave that part out.',
      'Output ONE JSON object only: {"message":"...","images":[],"documents":[]}.',
    ]
      .filter(Boolean)
      .join('\n\n');

    // Same (main) model as the first draft: this rewrite is the reply the customer gets.
    const response = await this.aiCore.generateText(
      params.organizationId,
      'validate_correction',
      correctionPrompt,
      params.systemPrompt,
      false,
      'high',
      undefined,
      true,
    );

    if (!response.text) return null;
    const normalized = normalizeAiReplyText(response.text);
    const message = normalized.message?.trim();
    return message ? message : null;
  }

  /**
   * Flag the customer messages this turn answers (those after our last message) as their bot's
   * auto-reply, so "did the customer reply?" checks skip them (see auto-reply.util.ts).
   */
  private async markUnansweredCustomerMessagesAutoReply(conversationId: string): Promise<void> {
    try {
      await this.db.db.execute(sql`
        UPDATE messages m
        SET metadata = m.metadata || ${JSON.stringify({ [AUTO_REPLY_META_KEY]: true })}::jsonb,
            updated_at = now()
        WHERE m.conversation_id = ${conversationId}
          AND m.sender_type = 'customer' AND NOT m.is_internal AND m.deleted_at IS NULL
          AND m.created_at > COALESCE((
            SELECT max(o.created_at) FROM messages o
            WHERE o.conversation_id = ${conversationId} AND o.sender_type <> 'customer'
              AND NOT o.is_internal AND o.deleted_at IS NULL
          ), '-infinity'::timestamptz)
      `);
    } catch (err: any) {
      this.logger.warn(
        `Failed to flag auto-reply messages in ${conversationId}: ${err?.message || err}`,
      );
    }
  }


  /**
   * R6 pause-before-promise: pause the chat (hard human-owned) before any holding message. A pause
   * that fails twice is an ai_mistakes guard:handoff-failed row and returns false — the caller then
   * sends no "team will reach out" promise.
   */
  private async pauseBeforeHandoff(p: {
    organizationId: string;
    conversationId: string;
    reason: string;
    leadState?: any;
    options: Record<string, unknown>;
  }): Promise<boolean> {
    if (p.leadState?.runtimeContext) applyHardHumanOwned(p.leadState.runtimeContext);
    return pauseBeforeHandoff((...a) => this.inboxService.pauseAi(...(a as Parameters<InboxService['pauseAi']>)), {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      reason: p.reason,
      options: { leadState: p.leadState, ...p.options },
      logger: this.logger,
      onFailed: (error) => this.recordHandoffFailed(p.organizationId, p.conversationId, p.reason, error),
    });
  }

  private async recordHandoffFailed(
    organizationId: string,
    conversationId: string,
    reason: string,
    error: unknown,
  ): Promise<void> {
    await recordAiMistake(this.db.db, {
      organizationId,
      conversationId,
      kind: 'guard',
      clusterKey: 'guard:handoff-failed',
      description: `Handoff could not pause the chat (${reason}); no holding message was sent`,
      evidence: String((error as any)?.message || error),
      source: 'validate_block',
      status: 'open',
      dedupeKey: `guard:handoff-failed:${conversationId}:${Math.floor(Date.now() / 60_000)}`,
      metadata: { reason },
    });
  }

  private async sendEscalationHoldingMessage(params: {
    organizationId: string;
    conversationId: string;
    providerInstanceId?: string;
    escalationReason: string;
    lead?: { name?: string | null; id?: string };
    leadState?: {
      extractedData?: Record<string, unknown>;
      runtimeContext?: Record<string, unknown>;
    };
    decisionTrace?: Record<string, unknown>;
    suppressOutboundToCustomer?: boolean;
  }): Promise<string | null> {
    if (params.suppressOutboundToCustomer) {
      return null;
    }
    const blocked =
      (await this.inboxService.holdingMessageBlockedReason(
        params.organizationId,
        params.conversationId,
      )) ||
      ((await this.shouldSkipEscalationHoldingMessage(params.conversationId))
        ? 'last outbound is already a holding message'
        : null);
    if (blocked) {
      this.logger.log(
        `[AiAgentService] No escalation holding message for ${params.conversationId}: ${blocked}`,
      );
      return null;
    }

    const context = await this.resolveHoldingMessageContext(
      params.organizationId,
      params.conversationId,
      params.lead,
      params.leadState,
    );

    // Name / product from the lead profile: lead_states.facts + extracted_data in the org's Lead Fields.
    const [holdingFactsRow] = params.lead?.id
      ? await this.db.db
          .select({ facts: leadStates.facts })
          .from(leadStates)
          .where(eq(leadStates.leadId, params.lead.id))
          .limit(1)
          .catch(() => [])
      : [];
    const messageText = buildEscalationHoldingMessage({
      customerName: context.customerName,
      agentName: context.agentName,
      agentWhatsapp: context.agentWhatsapp,
      escalationReason: params.escalationReason,
      extractedData: params.leadState?.extractedData,
      profile: buildLeadProfile({
        facts: holdingFactsRow?.facts as Record<string, unknown> | undefined,
        extractedData: params.leadState?.extractedData,
        index: await this.leadFieldIndex(params.organizationId),
      }),
    });


    const holdingMessage = JSON.stringify({
      message: messageText,
      images: [],
    });

    // §10x: was spreading `params.decisionTrace` and buildClosingDecisionTrace's fields flat into
    // metadata instead of nesting them under a `decisionTrace` key — the shape `GET /playground/
    // trace/:messageId` (and message.metadata.decisionTrace generally) actually reads. Every
    // escalation-holding message (the majority of real escalations — tool-triggered, max-retries,
    // LLM-detected) silently had no readable trace, which is exactly the gap that forced raw Gemini
    // log excavation during §10u's investigation instead of just reading the trace. `escalationReason`
    // and `isEscalationHolding` stay top-level — other code reads those directly off metadata
    // (e.g. inbox.service.ts's `allowWhilePaused`/`isAutomatedOutbound` checks).
    await this.inboxService.sendMessage(
      params.organizationId,
      'system',
      params.conversationId,
      holdingMessage,
      {
        decisionTrace: {
          ...(params.decisionTrace || {}),
          ...(buildClosingDecisionTrace({
            runtimeContext: params.leadState?.runtimeContext,
            artifactId: null,
          }) || {}),
        },
        escalationReason: params.escalationReason,
        isEscalationHolding: true,
      },
      params.providerInstanceId,
    );

    return messageText;
  }

  /** Fills lead columns from info the AI saved (§10ba) — see leadRecordUpdatesFromSavedInfo for the guards. */
  private async syncLeadRecordFromSavedInfo(
    organizationId: string,
    lead: { id: string; name?: string | null; phone?: string | null; email?: string | null; company?: string | null },
    saved: Record<string, unknown>,
  ): Promise<void> {
    const updates = leadRecordUpdatesFromSavedInfo(
      saved,
      lead,
      await this.leadFieldIndex(organizationId),
    );
    if (updates.phone) {
      // Through extraction: also stores extracted_data.phone (what twin and
      // WhatsApp-bridge lookups read) and moves a social chat onto WhatsApp.
      const phone = updates.phone;
      delete updates.phone;
      try {
        await this.goalExtraction.parseAndPersistExtraction(lead.id, { phone });
        lead.phone = phone;
      } catch (err: any) {
        this.logger.warn(
          `[LeadProfile] Lead ${lead.id} phone not saved: ${err?.message || err}`,
        );
      }
    }
    const columns = Object.keys(updates);
    if (!columns.length) return;
    await this.db.db
      .update(leads)
      .set({ ...updates, updatedAt: new Date() })
      .where(and(eq(leads.id, lead.id), eq(leads.organizationId, organizationId)));
    Object.assign(lead, updates);
    await this.db.db.insert(leadActivities).values({
      organizationId,
      leadId: lead.id,
      type: 'lead_updated',
      description: `AI filled lead ${columns.map((c) => `${c}: ${(updates as any)[c]}`).join(', ')}`,
      metadata: { source: 'ai_profile_sync', updates },
    });
    this.logger.log(`[LeadProfile] Lead ${lead.id} record filled: ${columns.join(', ')}`);
  }

  /** Adds a buying signal to the lead's score (leads.ai_memory) unless it already has it — §10az. */
  private async recordBuyingSignal(
    organizationId: string,
    leadId: string,
    signal: { intentName: string; weight: number },
  ): Promise<void> {
    const [row] = await this.db.db
      .select({ hits: sql<unknown>`${leads.aiMemory}->'buying_signal_hits'` })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    if (!row) return;
    const next = applyBuyingSignal(row.hits, signal);
    if (!next) return;
    const patch = JSON.stringify({ buying_signals: next.score, buying_signal_hits: next.hits });
    await this.db.db
      .update(leads)
      .set({ aiMemory: sql`coalesce(${leads.aiMemory}, '{}'::jsonb) || ${patch}::jsonb` })
      .where(eq(leads.id, leadId));
    await this.db.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'buying_signal',
      description: `Buying signal: ${signal.intentName} (+${signal.weight}) — score ${next.score}`,
      metadata: { intent: signal.intentName, weight: signal.weight, score: next.score },
    });
    this.logger.log(`[BuyingSignal] ${signal.intentName} +${signal.weight} → ${next.score} for lead ${leadId}`);
  }

  private filterRelevantRules(
    allRules: any[],
    messageAnalysis: { intent: string; matchedTags?: string[] },
    customerMessage: string,
  ): any[] {
    const intentKey = messageAnalysis?.intent?.toUpperCase() || 'UNKNOWN';
    const matchedTags = (messageAnalysis?.matchedTags || []).map((t: string) =>
      t.toLowerCase().trim(),
    );

    const contactAsk = isContactNumberAsk(customerMessage);
    const matchedRules = allRules.filter((rule) => {
      const ruleTags = (rule.tags || []).map((t: string) =>
        t.toLowerCase().trim(),
      );

      // 1–3. Always-on rules (core flag, legacy keyword safety net, untagged) — see isAlwaysOnRule.
      if (isAlwaysOnRule(rule)) {
        return true;
      }

      // The customer asks for our phone number: the org's number rule must be in the prompt
      // whatever intent / tags the Understand step returned.
      if (contactAsk && ruleTags.some((tag: string) => CONTACT_RULE_TAGS.has(tag))) {
        return true;
      }

      // 4. Dynamic Tag Intersection Match
      if (matchedTags.length > 0) {
        const hasTopicIntersection = ruleTags.some((tag: string) =>
          matchedTags.includes(tag),
        );
        if (hasTopicIntersection) {
          return true;
        }
      }

      // 5. Intent-Based Fallback
      if (intentKey !== 'UNKNOWN') {
        const isPriceRelated = ['PRICE', 'BUDGET', 'COST', 'DISCOUNT'].some(
          (kw) => intentKey.includes(kw),
        );
        if (isPriceRelated && ruleTags.includes('pricing')) {
          return true;
        }

        const isHumanRelated = ['HUMAN', 'ESCALATE', 'ANGRY'].some((kw) =>
          intentKey.includes(kw),
        );
        if (
          isHumanRelated &&
          (ruleTags.includes('escalation') || ruleTags.some((t: string) => CONTACT_RULE_TAGS.has(t)))
        ) {
          return true;
        }
      }

      // 6. FAQ Intent Fallback
      if (intentKey === 'FAQ' && rule.category?.toLowerCase() === 'faq') {
        return true;
      }

      // 7. Substring Keyword Fallback
      if (
        ruleTags.length > 0 &&
        ruleTags.some((tag: string) =>
          customerMessage.toLowerCase().includes(tag),
        )
      ) {
        return true;
      }

      return false;
    });

    return matchedRules.length > 0
      ? matchedRules
      : allRules.filter(
          (r) =>
            r.isCoreRule ||
            CORE_RULE_KEYWORDS.some((k) => r.ruleName.toLowerCase().includes(k)),
        );
  }

  @OnEvent('messages.aggregated')
  async handleAggregatedMessages(event: MessagesAggregatedEvent) {
    const lockKey = `ai-processing-lock:${event.conversationId}`;
    const lockValue = `${event.conversationId}-${Date.now()}-${Math.random()}`;

    const existingController = this.activeControllers.get(event.conversationId);
    if (existingController) {
      this.logger.warn(
        `[AiAgentService] Aborting active processing for conversation ${event.conversationId} due to incoming new message`,
      );
      existingController.abort('New message received');
    }

    const controller = new AbortController();
    this.activeControllers.set(event.conversationId, controller);
    const signal = controller.signal;
    abortSignalContext.enterWith(signal);
    // R2: every AI call in this turn (understand, reply loop, validate) logs these ids.
    aiCallContext.enterWith({
      organizationId: event.organizationId,
      conversationId: event.conversationId,
      turnId: randomUUID(),
    });

    let acquired = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      if (signal.aborted) {
        this.logger.log(
          `[AiAgentService] Processing aborted while waiting for lock on conversation ${event.conversationId}`,
        );
        return;
      }
      const res = await (this.redis.getClient() as any).set(lockKey, lockValue, 'EX', 120, 'NX');
      acquired = res === 'OK';
      if (acquired) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    if (!acquired) {
      if (this.activeControllers.get(event.conversationId) === controller) {
        this.activeControllers.delete(event.conversationId);
      }
      // The turn this one aborted may still hold the lock (abort only stops an LLM call). Queue the
      // turn again so the burst is not left with no reply at all.
      const retry = lockRetryJob(event);
      if (retry) {
        this.logger.warn(
          `[AiAgentService] Failed to acquire processing lock for conversation ${event.conversationId} after 10 attempts. Queued again (${retry.data.lockRetryAttempt}).`,
        );
        await this.aggregationQueue
          .add('aggregate', retry.data, {
            jobId: retry.jobId,
            delay: retry.delayMs,
            removeOnComplete: true,
            removeOnFail: false,
          })
          .catch((err: any) =>
            this.logger.warn(`[AiAgentService] Lock retry queue failed for ${event.conversationId}: ${err.message}`),
          );
        return;
      }
      this.logger.warn(
        `[AiAgentService] Failed to acquire processing lock for conversation ${event.conversationId} after 10 attempts. Skipping this execution.`,
      );
      return;
    }

    const handoffCtx = {
      suppressOutboundToCustomer: false,
      leadId: undefined as string | undefined,
      messageAnalysis: {
        intent: 'UNKNOWN',
        intentConfidence: 0,
      },
    };
    let skipCancelRetriesOnExit = false;

    // AI orchestration redesign, Phase 0 (see ai-orchestration-redesign/02-plan.md at repo root):
    // additive-only event log, feeds later simulation/replay. Never let this affect the main flow.
    // Chat brain v3 P1: goes through the experience ledger (outbox, actor, hash). While the org's
    // ledger is off the row's payload is exactly the old one; when on, a reference instead of the text.
    void appendLedgerEvent(this.db.db, {
      organizationId: event.organizationId,
      conversationId: event.conversationId,
      type: 'inbound_message',
      actorKind: 'customer',
      channel: event.channel ?? null,
      sourceRef: `conversations:${event.conversationId}`,
      payload: {
        channel: event.channel,
        contactId: event.contactId,
        chars: typeof event.content === 'string' ? event.content.length : 0,
        systemResume: !!event.isSystemResume,
      },
      legacyPayload: {
        content: event.content,
        channel: event.channel,
        contactId: event.contactId,
      },
    });

    try {
      // Ignore internal notes (e.g. agent guidance) — they must not block a reply.
      const [lastMessage] = await this.db.db
        .select({
          senderType: messages.senderType,
          metadata: messages.metadata,
        })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, event.organizationId),
            eq(messages.conversationId, event.conversationId),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      if (lastMessage && lastMessage.senderType !== 'customer') {
        if (
          event.isClosingContinuation ||
          event.isProcessContinuation ||
          event.isSystemResume
        ) {
          this.logger.log(
            `[AiAgentService] Allowing process continuation/resume for ${event.conversationId} despite last sender=${lastMessage.senderType}`,
          );
        } else if (event.answerCustomerMessagesAfter && isAiWrittenMessage(lastMessage)) {
          // Our stale reply (sent at the stale-reply cap) sits on top of unanswered customer messages.
          this.logger.log(
            `[AiAgentService] Answering customer messages after ${event.answerCustomerMessagesAfter} on ${event.conversationId} below our last reply`,
          );
        } else {
          this.logger.debug(
            `[AiAgentService] Skipping aggregated processing for ${event.conversationId}: last message is from ${lastMessage.senderType}, reply already sent or human engaged.`,
          );
          return;
        }
      }

      // Tag/nurture classify on real customer inbound even if AI is paused later.
      const [leadForNurture] = await this.db.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, event.organizationId),
            eq(leads.conversationId, event.conversationId),
            eq(leads.isOpen, true),
            isNull(leads.deletedAt),
          ),
        )
        .orderBy(desc(leads.updatedAt))
        .limit(1);
      if (leadForNurture) {
        try {
          await this.nurtureClassifier.classifyInbound(
            event.organizationId,
            leadForNurture.id,
            { reason: 'inbound' },
          );
        } catch (err: any) {
          this.logger.error(
            `[AiAgentService] Nurture classification failed: ${err.message}`,
          );
        }
      }

      const [convGate] = await this.db.db
        .select({ aiStatus: conversations.aiStatus, labels: conversations.labels })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, event.conversationId),
            eq(conversations.organizationId, event.organizationId),
          ),
        )
        .limit(1);

      // A label on the org's AI stop list ("Auto-Reply", "Non-Stone Business", …): no reply, no
      // draft (so no Validate block → no handoff / holding message), AI kept off for the chat.
      const stopLabel = convGate
        ? await this.aiStopLabels?.stoppedBy(event.organizationId, convGate.labels)
        : null;
      if (stopLabel) {
        this.logger.log(
          `[AiAgentService] Not replying on ${event.conversationId}: stop label "${stopLabel}"`,
        );
        await this.inboxService.pauseForStopLabel(event.organizationId, event.conversationId, stopLabel);
        return;
      }

      if (!convGate || convGate.aiStatus !== 'active') {
        this.logger.debug(
          `[AiAgentService] Skipping aggregated processing for ${event.conversationId}: ai_status=${convGate?.aiStatus ?? 'missing'}`,
        );
        return;
      }

      if (!event.apiFailureRetryAttempt) {
        await this.cancelPendingApiRetries(event.conversationId);
      } else {
        this.logger.warn(
          `[AiAgentService] Retrying after API failure (attempt ${event.apiFailureRetryAttempt}/${AI_API_FAILURE_MAX_RETRIES}) for conversation ${event.conversationId}`,
        );
      }

      let isPassiveMode = false;
      const isPlayground = Boolean(
        event.providerInstanceId?.startsWith('playground_instance_'),
      );

      // §10bk: which number the reply goes out on. Only a WhatsApp instance id is a valid send-channel
      // override for InboxService.sendMessage; Instagram / Messenger replies go out on the conversation's
      // own channel. Passing an IG / Messenger account id made sendMessage throw "Selected send channel
      // was not found" AFTER the whole AI turn had run — on prod only 2 of 61 Instagram conversations got
      // an AI reply in 30 days, and the stuck-inbound scanner re-ran those turns every 15 minutes.
      let sendProviderInstanceId: string | undefined = event.providerInstanceId;
      if (!isPlayground && event.providerInstanceId) {
        let [instance] = await this.db.db
          .select()
          .from(whatsappInstances)
          .where(
            eq(whatsappInstances.providerInstanceId, event.providerInstanceId),
          );
        const isWhatsappInstance = Boolean(instance);
        if (!instance) {
          const [insta] = await this.db.db
            .select()
            .from(instagramInstances)
            .where(eq(instagramInstances.id, event.providerInstanceId));
          instance = insta as any;
        }
        if (!instance) {
          const [messenger] = await this.db.db
            .select()
            .from(messengerInstances)
            .where(eq(messengerInstances.id, event.providerInstanceId));
          instance = messenger as any;
        }

        // Can't send → don't spend AI calls drafting a reply nobody will receive.
        if (!instance) {
          this.logger.warn(
            `[AiAgentService] Skipping AI turn for ${event.conversationId}: its number/account (${event.providerInstanceId}) no longer exists — the reply could not be sent.`,
          );
          return;
        }
        if (isWhatsappInstance && (instance as any).status !== 'CONNECTED') {
          this.logger.warn(
            `[AiAgentService] Skipping AI turn for ${event.conversationId}: WhatsApp number ${(instance as any).name || event.providerInstanceId} is ${(instance as any).status} — the reply could not be sent.`,
          );
          return;
        }
        if (!isWhatsappInstance) sendProviderInstanceId = undefined;

        if (instance.aiMode === 'disabled') return;
        // Team-late backup reply (inbox resumeAi allowPassive): this one turn may speak.
        if (instance.aiMode === 'passive' && !event.allowPassiveSend) isPassiveMode = true;
      }

      // Real WhatsApp passive: suppress outbound customer messages (testing on own number).
      // Playground always gets full messages so escalation/handoff can be tested there.
      const suppressOutboundToCustomer = isPassiveMode && !isPlayground;
      handoffCtx.suppressOutboundToCustomer = suppressOutboundToCustomer;

      const raceResult = await Promise.race([
        this.db.db
          .select()
          .from(conversations)
          .where(
            and(
              eq(conversations.id, event.conversationId),
              eq(conversations.organizationId, event.organizationId),
            ),
          ),
        new Promise((_, r) =>
          setTimeout(() => r(new Error('DB Timeout on conv fetch')), 5000),
        ),
      ]);
      const [conv] = raceResult as any[];
      if (!conv) {
        return;
      }
      if (conv.aiStatus !== 'active') {
        return;
      }

      // Trading desk (off unless enabled): an open trade deal answers this turn itself.
      if (await this.tradingHandles(event)) return;

      // Greeting card burst (good-morning / god / festival image with no real caption): no reply,
      // no photo-search, no handoff — and follow-ups / session keeper untouched, as if nothing
      // arrived. Before this, every such card was photo-matched and answered with stock + rates
      // ("closest matches to the photo you shared"). Checked before the follow-up cancel below.
      // System resumes too (stuck-inbound re-kick, AI resume / team late takeover): the card is
      // still the customer's last word, and skipping the check here re-ran the photo search on
      // the same old greeting every 15 minutes.
      if (!event.isClosingContinuation && !event.isProcessContinuation) {
        const greetingOnly = await this.escalationTasks
          .isGreetingOnlyCustomerBurst(event.organizationId, event.conversationId)
          .catch((err) => {
            this.logger.warn(`[AiAgentService] Greeting image check failed (replying normally): ${err}`);
            return false;
          });
        if (greetingOnly) {
          this.logger.log(
            `[AiAgentService] Not replying on ${event.conversationId}: greeting card only (no caption)`,
          );
          return;
        }
      }

      try {
        await this.db.db
          .update(leadFollowups)
          .set({ status: sql`'cancelled'::followup_status` })
          .where(
            and(
              eq(leadFollowups.conversationId, event.conversationId),
              eq(
                leadFollowups.status,
                sql`'scheduled'::followup_status` as any,
              ),
              eq(leadFollowups.type, sql`'ai_initiated'::followup_type` as any),
            ),
          );
      } catch (err: any) {
        this.logger.error(`Failed to cancel followups: ${err.message}`);
      }

      // Phase 1 §6.3 — reset session-keeper fast lane on customer reply
      try {
        const [leadForSk] = await this.db.db
          .select({ id: leads.id, aiMemory: leads.aiMemory })
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, event.organizationId),
              eq(leads.conversationId, event.conversationId),
              eq(leads.isOpen, true),
              isNull(leads.deletedAt),
            ),
          )
          .orderBy(desc(leads.updatedAt))
          .limit(1);
        if (leadForSk) {
          const mem = (leadForSk.aiMemory || {}) as Record<string, unknown>;
          if (
            Number(mem.session_keeper_touch_count) > 0 ||
            Boolean(mem.session_keeper_last_chance_sent)
          ) {
            await this.db.db
              .update(leads)
              .set({
                aiMemory: resetSessionKeeperMemory(mem) as any,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(leads.id, leadForSk.id),
                  eq(leads.organizationId, event.organizationId),
                ),
              );
          }
        }
      } catch (err: any) {
        this.logger.warn(
          `Failed to reset session-keeper memory: ${err.message}`,
        );
      }

      const recentMessages = await this.db.db
        .select({
          id: messages.id,
          senderType: messages.senderType,
          createdAt: messages.createdAt,
          isInternal: messages.isInternal,
          content: messages.content,
          metadata: messages.metadata,
        })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, event.organizationId),
            eq(messages.conversationId, event.conversationId),
            isNull(messages.deletedAt),
            // §10ba: real chat only — internal notes / call recordings go into their own clearly
            // marked internal block instead of appearing as things the AI said to the customer.
            eq(messages.isInternal, false),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(10);

      // Inbound photos: prefer this customer burst, but also look back at recent
      // customer images (last ~30 min) so "send similar to what I shared" still
      // finds the prior photo after an AI reply broke the consecutive burst.
      const customerBurst: typeof recentMessages = [];
      for (const msg of recentMessages) {
        if (msg.isInternal) continue;
        if (msg.senderType !== 'customer') break;
        customerBurst.push(msg);
      }
      let inboundCustomerImages: InboundCustomerImageRef[] =
        extractInboundCustomerImages(customerBurst, { max: 3 });
      if (inboundCustomerImages.length === 0) {
        const cutoffMs = Date.now() - 30 * 60 * 1000;
        const recentCustomerMsgs = recentMessages.filter((msg) => {
          if (msg.isInternal || msg.senderType !== 'customer') return false;
          const ts = msg.createdAt ? new Date(msg.createdAt).getTime() : 0;
          return !ts || ts >= cutoffMs;
        });
        inboundCustomerImages = extractInboundCustomerImages(
          recentCustomerMsgs,
          { max: 3 },
        );
      }
      if (inboundCustomerImages.length > 0) {
        this.logger.log(
          `[AiAgentService] ${inboundCustomerImages.length} customer photo(s) in turn for ${event.conversationId}`,
        );
      }

      // Sanitize event content to fallback to the last actual customer message if it is system-generated or empty
      if (!event.content || event.content.trim() === '' || event.content.startsWith('[SYSTEM:') || event.content === '[Audio]') {
        const lastCust = recentMessages.find((m) => m.senderType === 'customer');
        if (lastCust) {
          event.content = messageText(lastCust.content, lastCust.metadata as any) || lastCust.content;
        }
      }

      let consecutiveFastReplies = 0;
      for (let i = 0; i < recentMessages.length - 1; i++) {
        const currentMsg = recentMessages[i];
        const prevMsg = recentMessages[i + 1];
        if (currentMsg.isInternal || prevMsg.isInternal) break;
        if (
          currentMsg.senderType === 'customer' &&
          prevMsg.senderType === 'user'
        ) {
          if (
            currentMsg.createdAt.getTime() - prevMsg.createdAt.getTime() <
            3000
          )
            consecutiveFastReplies++;
          else break;
        } else if (
          currentMsg.senderType === 'customer' &&
          prevMsg.senderType === 'customer'
        ) {
          continue;
        } else if (
          currentMsg.senderType === 'user' &&
          prevMsg.senderType === 'customer'
        ) {
          continue;
        } else if (
          currentMsg.senderType === 'user' &&
          prevMsg.senderType === 'user'
        ) {
          continue;
        } else break;
      }

      if (consecutiveFastReplies >= 3) {
        await this.inboxService.pauseAi(
          event.organizationId,
          null,
          event.conversationId,
          'Bot loop detected: Customer is replying instantly like an automated bot.',
          'paused_by_system',
          { skipTaskCreation: true, skipAgentNotification: true },
        );
        return;
      }

      // [STAGE 5] GLOBAL LISTENERS (ZERO-COST INTERRUPTS)
      // 1. Regex Layer (100% token savings)
      const lowerMessage = event.content.toLowerCase().trim();

      if (
        lowerMessage === 'human' ||
        lowerMessage === 'agent' ||
        lowerMessage === 'talk to a human'
      ) {
        await this.inboxService.pauseAi(
          event.organizationId,
          null,
          event.conversationId,
          'Human requested via Global Listener.',
          'paused_by_system',
          { escalationCategory: 'handoff', createHumanTask: true },
        );
        return;
      }

      let [lead] = await this.db.db
        .select()
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, event.organizationId),
            eq(leads.conversationId, event.conversationId),
            eq(leads.isOpen, true),
            isNull(leads.deletedAt),
          ),
        )
        .orderBy(desc(leads.updatedAt))
        .limit(1);
      if (!lead) {
        // Never drop a customer message silently. A closed lead still in an open/future
        // stage is the same deal: reopen it and carry on.
        const [closed] = await this.db.db
          .select({ lead: leads, stageKind: leadStages.kind })
          .from(leads)
          .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
          .where(
            and(
              eq(leads.organizationId, event.organizationId),
              eq(leads.conversationId, event.conversationId),
              isNull(leads.deletedAt),
            ),
          )
          .orderBy(desc(leads.updatedAt))
          .limit(1);
        if (closed && closed.stageKind !== 'won' && closed.stageKind !== 'lost') {
          const [reopened] = await this.db.db
            .update(leads)
            .set({ isOpen: true, updatedAt: new Date() })
            .where(
              and(
                eq(leads.id, closed.lead.id),
                eq(leads.organizationId, event.organizationId),
              ),
            )
            .returning();
          lead = reopened;
          this.logger.warn(
            `[AiAgentService] Reopened closed lead ${closed.lead.id} (stage kind ${closed.stageKind ?? 'none'}) on ${event.conversationId} so the customer gets a reply.`,
          );
        }
      }
      if (!lead) {
        this.logger.warn(
          `[AiAgentService] No open lead on ${event.conversationId} — AI cannot reply; handing off to an agent.`,
        );
        await this.inboxService.pauseAi(
          event.organizationId,
          null,
          event.conversationId,
          'Customer wrote but the chat has no open lead — AI could not reply. Please reply and check the lead.',
          'paused_by_system',
          { escalationCategory: 'handoff', createHumanTask: true },
        );
        return;
      }
      handoffCtx.leadId = lead.id;
      patchAiCallContext({ leadId: lead.id });
      // Memory v2: the lead scope has new customer text for the debounced ingest (no-op while off).
      void this.memoryV2.markDirty(event.organizationId, { kind: 'lead', id: lead.id }, 'messages').catch(() => undefined);

      // Opt-out → Lost (no escalation task). Also matches aggregated
      // `STOP\nSTOP` bursts that used to miss exact equality and escalate as ANGRY.
      // A spoken "STOP" in a voice note opts out like a typed one (optOutProbeText unwraps it).
      if (isCustomerOptOutMessage(optOutProbeText(event.content))) {
        this.logger.log(
          `[AiAgentService] Opt-out detected for ${event.conversationId}; moving to Lost.`,
        );
        const stages = await this.db.db
          .select()
          .from(leadStages)
          .where(eq(leadStages.organizationId, event.organizationId));
        const lostStage = stages.find((s) => s.kind === 'lost');
        if (lostStage) {
          await this.db.db
            .update(leads)
            .set({
              stageId: lostStage.id,
              reviewStatus: 'resolved',
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(leads.id, lead.id),
                eq(leads.organizationId, event.organizationId),
              ),
            );
          await logStageMoveActivity(this.db.db, { organizationId: event.organizationId, leadId: lead.id, fromStageId: lead.stageId ?? null, toStageId: lostStage.id, toStageName: lostStage.name, description: `Moved to ${lostStage.name}: the customer opted out (STOP)`, metadata: { source: 'ai_agent', reason: 'opt_out' } }).catch(() => undefined);
          void this.domainEvents?.leadStageChanged({ organizationId: event.organizationId, leadId: lead.id, fromStageId: lead.stageId ?? null, toStageId: lostStage.id, toStageKind: lostStage.kind, source: 'ai_agent' });
        }

        await this.inboxService.pauseAi(
          event.organizationId,
          null,
          event.conversationId,
          'Customer opted out.',
          'paused_by_system',
          { skipAgentNotification: true, skipTaskCreation: true },
        );
        return;
      }

      // Load Runtime State, Business Context, and Custom Intents in parallel
      const [runtimeStateWrapper, globalContext, activeCustomIntents] =
        await Promise.all([
          this.runtimeStateService.loadRuntimeState(lead.id),
          this.contextBuilder.buildContext(
            event.organizationId,
            event.content,
          ),
          this.db.db.query.customIntents
            .findMany({
              where: and(
                eq(customIntents.organizationId, event.organizationId),
                eq(customIntents.isActive, true),
              ),
            })
            .catch((err) => {
              this.logger.error(
                `Failed to load custom intents: ${err.message}`,
              );
              return [];
            }),
        ]);

      const leadState = runtimeStateWrapper?.leadState;
      if (!leadState) {
        this.logger.warn(`No lead state found for lead ${lead.id}`);
        return;
      }

      // R6: a handoff whose pause failed twice last turn is retried before anything else. When the
      // pause lands now, the chat belongs to the team and this message gets the holding line; when
      // it fails again, the turn runs with the handoff still unconfirmed (no callback promise).
      let handoffUnconfirmed = false;
      const pendingHandoff = readPendingHandoffRetry(leadState.runtimeContext as Record<string, unknown> | undefined);
      if (pendingHandoff) {
        const paused = await this.pauseBeforeHandoff({
          organizationId: event.organizationId,
          conversationId: event.conversationId,
          reason: pendingHandoff.reason,
          leadState,
          options: { escalationCategory: 'handoff' },
        });
        const rc = (leadState.runtimeContext ||= {}) as Record<string, unknown>;
        if (paused) {
          delete rc[PENDING_HANDOFF_RETRY_KEY];
          await this.runtimeStateService.saveLeadState(lead.id, leadState).catch(() => undefined);
          this.logger.log(`[Handoff] Retried pause landed for ${event.conversationId} (${pendingHandoff.reason})`);
          if (!suppressOutboundToCustomer) {
            await this.sendEscalationHoldingMessage({
              organizationId: event.organizationId,
              conversationId: event.conversationId,
              providerInstanceId: sendProviderInstanceId,
              escalationReason: pendingHandoff.reason,
              lead: { name: lead.name, id: lead.id },
              leadState,
              decisionTrace: { handoffRetried: true, attempts: pendingHandoff.attempts + 1 },
            });
          }
          return;
        }
        rc[PENDING_HANDOFF_RETRY_KEY] = { ...pendingHandoff, at: new Date().toISOString(), attempts: pendingHandoff.attempts + 1 };
        handoffUnconfirmed = true;
      }

      // Prefer a real person profile/display name so goals don't re-ask for name.
      // If chat already extracted a better person name, upgrade unreliable leads.name.
      leadState.extractedData = leadState.extractedData || {};
      const profilePerson = personNameForExtractionSeed(lead.name);
      const extractedPerson = personNameForExtractionSeed(
        leadState.extractedData.contact_name ||
          leadState.extractedData.customer_name,
      );
      if (
        profilePerson &&
        !personNameForExtractionSeed(leadState.extractedData.contact_name)
      ) {
        leadState.extractedData.contact_name = profilePerson;
      }
      if (
        extractedPerson &&
        shouldReplaceLeadName(lead.name, extractedPerson)
      ) {
        await this.db.db
          .update(leads)
          .set({ name: extractedPerson, updatedAt: new Date() })
          .where(
            and(
              eq(leads.id, lead.id),
              eq(leads.organizationId, event.organizationId),
            ),
          );
        lead.name = extractedPerson;
      }

      await this.applyLeadFormPreExtraction(lead.id, lead, leadState, event);

      // Chat brain v3 (P4): flag off → no-op. Shadow drafts beside this reply (never sent); live answers
      // the turn itself and the old path below is skipped (any v3 failure → the old path answers).
      if (
        await brainV3Handles(this.moduleRefForTrading, {
          event,
          lead,
          leadState,
          conversation: conv,
          isPlayground,
          suppressOutboundToCustomer,
          sendProviderInstanceId,
          handoffUnconfirmed,
          inboundCustomerImages,
          signal,
        })
      )
        return;

      // Country is decided here, in code — the reply prompt and Validate get one verified line and
      // never read the raw number themselves. Domestic customers do not get international-only rules.
      const [orgRow] = await this.db.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, event.organizationId))
        .limit(1);
      // AI setting aiDraftProforma (default off): the draft_proforma tool + its prompt line.
      const draftPiOn =
        (orgRow?.settings as { aiSettings?: { aiDraftProforma?: unknown } } | null)?.aiSettings?.aiDraftProforma === true;
      // AI setting aiSendCatalogProducts (default off): product cards from the WhatsApp catalog, only
      // on a Cloud API chat whose number has the catalog connected.
      const catalogCardsOn =
        (orgRow?.settings as { aiSettings?: { aiSendCatalogProducts?: unknown } } | null)?.aiSettings?.aiSendCatalogProducts !== false &&
        event.channel === 'whatsapp' &&
        (await this.whatsappCommerce
          .availability(event.organizationId, event.conversationId)
          .then((a) => a.available)
          .catch(() => false));
      const customerCountry = resolveCustomerCountry({
        homeCallingCode: (orgRow?.settings as { defaultCountryCode?: string } | null)?.defaultCountryCode,
        phone: this.resolveCustomerPhoneForPrompt(lead, leadState, event.channel, conv.customerPhone),
        statedCountry:
          leadState.extractedData?.country ??
          (lead.customerData as Record<string, unknown> | null)?.country,
      });
      const customerCountryLine = customerCountryPromptLine(customerCountry);
      // Lead's customer type + its playbook, loaded once: the script goes into the per-turn prompt
      // ([CUSTOMER TYPE]) and the required fields feed update_lead_info below.
      const [segmentRow] = lead.segmentId
        ? await this.db.db
            .select({
              label: nurtureSegments.label,
              slug: nurtureSegments.slug,
              toneGuidance: segmentPlaybooks.toneGuidance,
              requiredFields: segmentPlaybooks.requiredFields,
              mode: segmentPlaybooks.mode,
            })
            .from(nurtureSegments)
            .leftJoin(
              segmentPlaybooks,
              and(
                eq(segmentPlaybooks.segmentId, nurtureSegments.id),
                eq(segmentPlaybooks.organizationId, event.organizationId),
                eq(segmentPlaybooks.isActive, true),
              ),
            )
            .where(
              and(
                eq(nurtureSegments.id, lead.segmentId),
                eq(nurtureSegments.organizationId, event.organizationId),
              ),
            )
            .limit(1)
        : [];

      // Rules gated by country, then by customer type (ai_behavior_rules.customer_types). A guessed
      // (provisional) type never removes rules; the rules skipped here show in the turn diagnostics.
      const countryGatedRules = gateRulesForCountry(globalContext.behaviorRules, customerCountry);
      const behaviorRules = gateRulesForCustomerType(
        countryGatedRules,
        lead.segmentClassificationStatus === 'provisional' ? null : (segmentRow?.slug ?? null),
      );
      const rulesSkippedForType = countryGatedRules
        .filter((r: any) => !behaviorRules.includes(r))
        .map((r: any) => ({ ruleName: String(r.ruleName), reason: 'customer_type' }));

      const uniqueTags = Array.from(
        new Set(
          (globalContext.behaviorRules || [])
            .flatMap((r: any) => r.tags || [])
            .filter((t: string) => t && t.trim() !== ''),
        ),
      );

      const chatHistoryStr = recentMessages
        .slice(0, 6)
        .map((m) => {
          const text = historyLineText(m);
          if (m.senderType === 'customer') return `Customer: ${text}`;
          // Phase 3A: surface agent notes clearly (not as "AI:")
          if (
            m.isInternal ||
            text.startsWith('[AGENT NOTE]') ||
            text.startsWith('[AGENT FEEDBACK]') ||
            text.startsWith('[AGENT PERSONAL REPLY]')
          ) {
            return `Agent: ${text}`;
          }
          return `AI: ${text}`;
        })
        .reverse()
        .join('\n');

      // Format recent messages for extraction
      const formattedMessages = recentMessages
        .slice(0, 4)
        .map((m) => ({
          role: m.senderType === 'customer' ? 'customer' : 'agent',
          content: historyLineText(m),
        }))
        .reverse();

      const currentFacts = leadState.extractedData || {};

      const turnStartedAt = Date.now();
      // Run Context Analysis and Pre-Extraction in parallel
      const [messageAnalysis, extractedFacts] = await Promise.all([
        withServiceCapFallback(
          this.aiOperations.analyzeMessageContext(
            event.organizationId,
            event.content,
            uniqueTags,
            globalContext.escalationRules || [],
            globalContext.objectionPlaybooks || [],
            chatHistoryStr,
            leadState,
            {
              // One intent source per turn: custom intents, the rules behind each tag, and the summary.
              customIntents: activeCustomIntents as any[],
              leadSummary: (lead.aiMemory as any)?.summary ?? null,
              tagDescriptions: describeTags(globalContext.behaviorRules || []),
            },
          ),
          // R4: the 'decisions' service at its own daily cap must not cost the customer the reply.
          // Understand runs with defaults (no intent, no tags, no escalation) and the turn goes on;
          // the org-wide day / month caps still bubble to the handoff path below.
          () => ({
            intent: 'GENERAL_INQUIRY',
            intentConfidence: 0,
            requiresEscalation: false,
            escalationReason: '',
            escalationConfidence: 0,
            matchedTags: [] as string[],
            detectedLanguage: '',
            matchedObjectionPlaybook: 'NONE',
          }),
          (err) =>
            this.logger.warn(
              `[Understand] ${event.conversationId}: ${err.scope} service at its daily cap — analysis skipped, reply continues with defaults`,
            ),
        ),
        this.deterministicExtraction
          .extractData(
            event.organizationId,
            currentFacts,
            formattedMessages,
          )
          .catch((err) => {
            this.logger.error(
              `[Pre-Extraction] Failed synchronous extraction in parallel: ${err.message}`,
            );
            return null;
          }),
      ]);

      // §10am: the §10l shadow Retrieve comparison was removed — it rebuilt the whole context (plus a
      // query embedding) on every turn purely to write a comparison log row.

      handoffCtx.messageAnalysis = {
        intent: messageAnalysis.intent,
        intentConfidence: messageAnalysis.intentConfidence,
      };

      // Never instruct the model to "reply in OTHER" — that caused false escalations.
      // Prefer: LLM label → text heuristic (hindi/hinglish) → last known → history → english.
      const runtimeCtx = (leadState.runtimeContext ||= {}) as Record<
        string,
        unknown
      >;
      const recentCustomerTexts = recentMessages
        .filter((m) => m.senderType === 'customer')
        .map((m) => messageText(m.content, m.metadata as any))
        .slice(0, 8);
      const {
        language: replyLanguage,
        usedFallback: languageFallback,
        source: languageSource,
        persistLanguage,
      } = resolveReplyLanguage({
        detectedLanguage: messageAnalysis.detectedLanguage,
        lastKnownLanguage:
          typeof runtimeCtx.lastDetectedLanguage === 'string'
            ? runtimeCtx.lastDetectedLanguage
            : null,
        messageText: event.content,
        recentCustomerTexts,
        // The AI's own replies only: a human agent's Hinglish line or a Hinglish template is not
        // the language this customer writes in.
        recentBusinessTexts: recentMessages
          .filter((m) => isAiWrittenMessage(m))
          .map((m) => parseOutboundMessageContent(m.content))
          .slice(0, 3),
      });
      if (languageFallback) {
        this.logger.log(
          `[Language] detected=${messageAnalysis.detectedLanguage ?? 'n/a'} → reply=${replyLanguage} (source=${languageSource})`,
        );
      }
      messageAnalysis.detectedLanguage = replyLanguage;
      patchAiCallContext({ language: replyLanguage });
      if (persistLanguage) {
        runtimeCtx.lastDetectedLanguage = replyLanguage;
      }

      // Safety net if early listener was skipped: bare STOP bursts must not escalate.
      if (
        messageAnalysis.intent === 'ANGRY_CUSTOMER' &&
        isCustomerOptOutMessage(optOutProbeText(event.content))
      ) {
        messageAnalysis.intent = 'CANCEL_REQUEST';
        messageAnalysis.requiresEscalation = false;
      }

      if (messageAnalysis.intent === 'ANGRY_CUSTOMER') {
        this.logger.warn(
          `Auto-escalating conversation ${event.conversationId} due to ANGRY_CUSTOMER intent.`,
        );
        messageAnalysis.requiresEscalation = true;
        messageAnalysis.escalationReason =
          'Auto-escalation due to ANGRY_CUSTOMER intent.';
      }

      // Sticky: customer asked for pricing at some point (used for process-complete handoff criteria).
      if (
        leadState &&
        shouldMarkCustomerAskedForPricing({
          intent: messageAnalysis.intent,
          message: event.content,
        })
      ) {
        leadState.extractedData = {
          ...(leadState.extractedData || {}),
          [CUSTOMER_ASKED_FOR_PRICING_KEY]: true,
        };
        if (leadState.runtimeContext) {
          leadState.runtimeContext.customerAskedForPricing = true;
        }
      }

      // Catalog/goals already have prices — never mid-chat escalate for price/rate/quote asks alone.
      if (
        messageAnalysis.requiresEscalation &&
        isPriceAskOnlyEscalation({
          intent: messageAnalysis.intent,
          reason: messageAnalysis.escalationReason,
          message: event.content,
        })
      ) {
        this.logger.log(
          `[AiAgentService] Blocked price-ask escalation for ${event.conversationId}: ${messageAnalysis.escalationReason}`,
        );
        messageAnalysis.requiresEscalation = false;
      }

      // Customer-type MODE (orchestration-v2/customer-type-mode.util.ts): `ignore` pauses the AI on
      // this chat without a reply; `collect` turns the rest of this turn into a procurement interview
      // (vendor / supplier) — no stage, offer, pricing, sales tools, buying signals or escalation rules.
      // A provisional (likely, unconfirmed) type keeps the previous confirmed type's mode.
      const customerTypeMode = await customerTypeModeForLeadRow(
        this.db,
        event.organizationId,
        lead,
      );
      const isCollectMode = customerTypeMode === 'collect';
      // Support (a support org, or a support customer type): a help desk — the same sales parts stay
      // out as in collect mode, with a help-desk prompt instead of the procurement one.
      const isSupportMode = customerTypeMode === 'support';
      const noSales = isCollectMode || isSupportMode;
      if (customerTypeMode === 'ignore') {
        if (leadState?.runtimeContext) applyHardHumanOwned(leadState.runtimeContext);
        await this.inboxService.pauseAi(
          event.organizationId,
          null,
          event.conversationId,
          'Customer type is set to ignore — the AI does not reply to this type.',
          'paused_by_system',
          { skipTaskCreation: true, skipAgentNotification: true },
        );
        if (leadState) await this.runtimeStateService.saveLeadState(lead.id, leadState);
        return;
      }
      // sales_intent stage rules read the message analysis (extraction no longer carries an intent).
      if (!noSales && messageAnalysis.intent && messageAnalysis.intent !== 'UNKNOWN') {
        void this.stageProgression
          .evaluate(event.organizationId, lead.id, {
            trigger: 'sales_intent',
            intent: messageAnalysis.intent,
            confidence: normalizeUnitConfidence(messageAnalysis.intentConfidence),
          })
          .catch((err: any) =>
            this.logger.warn(`[StageProgression] sales_intent failed for lead ${lead.id}: ${err?.message || err}`),
          );
      }
      if (messageAnalysis.intent === 'BOT_AUTOREPLY') {
        // Flag it so silent-lead / reply-while-paused checks do not count it as a customer reply.
        await this.markUnansweredCustomerMessagesAutoReply(event.conversationId);
        if (leadState?.runtimeContext) applyHardHumanOwned(leadState.runtimeContext);
        await this.inboxService.pauseAi(
          event.organizationId,
          null,
          event.conversationId,
          'Bot loop detected: Automated bot message text detected.',
          'paused_by_system',
          { skipTaskCreation: true, skipAgentNotification: true },
        );
        if (leadState) await this.runtimeStateService.saveLeadState(lead.id, leadState);
        return;
      }
      if (messageAnalysis.intent === 'CANCEL_REQUEST') {
        this.logger.log(
          `[AiAgentService] Customer intent is CANCEL_REQUEST. Moving lead ${lead.id} to Lost stage and pausing AI.`,
        );
        const stages = await this.db.db
          .select()
          .from(leadStages)
          .where(eq(leadStages.organizationId, event.organizationId));
        // S4: the Lost stage by kind (a stage named "Lost deals" that is open no longer matches), org-scoped write.
        const lostStage =
          stages.find((s) => s.kind === 'lost') ??
          stages.find((s) => s.name.toLowerCase().includes('lost'));
        if (lostStage) {
          await this.db.db
            .update(leads)
            .set({
              stageId: lostStage.id,
              reviewStatus: 'resolved',
              updatedAt: new Date(),
            })
            .where(and(eq(leads.id, lead.id), eq(leads.organizationId, event.organizationId)));
          await logStageMoveActivity(this.db.db, { organizationId: event.organizationId, leadId: lead.id, fromStageId: lead.stageId ?? null, toStageId: lostStage.id, toStageName: lostStage.name, description: `Moved to ${lostStage.name}: the customer asked to cancel`, metadata: { source: 'ai_agent', reason: 'cancel_request' } }).catch(() => undefined);
          void this.domainEvents?.leadStageChanged({ organizationId: event.organizationId, leadId: lead.id, fromStageId: lead.stageId ?? null, toStageId: lostStage.id, toStageKind: lostStage.kind, source: 'ai_agent' });
        }

        if (leadState?.runtimeContext) applyHardHumanOwned(leadState.runtimeContext);
        await this.inboxService.pauseAi(
          event.organizationId,
          null,
          event.conversationId,
          'Customer requested cancellation / opted out (CANCEL_REQUEST).',
          'paused_by_system',
          { skipAgentNotification: true, skipTaskCreation: true },
        );
        if (leadState) await this.runtimeStateService.saveLeadState(lead.id, leadState);
        return;
      }

      if (messageAnalysis.requiresEscalation) {
        const [convAfterEscalationCheck] = await this.db.db
          .select({ aiStatus: conversations.aiStatus })
          .from(conversations)
          .where(eq(conversations.id, event.conversationId));
        if (
          !convAfterEscalationCheck ||
          convAfterEscalationCheck.aiStatus !== 'active'
        )
          return;

        const gate = await this.gateSoftEscalationWithArbiter({
          organizationId: event.organizationId,
          conversationId: event.conversationId,
          leadId: lead.id,
          leadState,
          triggerType: 'llm_escalation',
          proposedPauseReason: `Escalation detected: ${messageAnalysis.escalationReason}`,
          proposedEscalationReason: messageAnalysis.escalationReason,
          messageAnalysis,
          recentMessages,
          isPlayground,
        });

        if (gate.action !== 'continue') {
          const shouldSkipHolding =
            gate.action === 'escalate' && gate.skipCustomerMessage;

          // R6: pause first, promise after (pause-before-handoff.util.ts).
          const paused = await this.pauseBeforeHandoff({
            organizationId: event.organizationId,
            conversationId: event.conversationId,
            reason: `Escalation detected: ${messageAnalysis.escalationReason}`,
            leadState,
            options: {
              escalationCategory:
                messageAnalysis.intent === 'ANGRY_CUSTOMER' ? 'angry' : 'llm',
              createHumanTask: true,
            },
          });
          if (paused && !suppressOutboundToCustomer && !shouldSkipHolding) {
            await this.sendEscalationHoldingMessage({
              organizationId: event.organizationId,
              conversationId: event.conversationId,
              providerInstanceId: sendProviderInstanceId,
              escalationReason:
                messageAnalysis.escalationReason || 'Escalation detected',
              lead: { name: lead.name, id: lead.id },
              leadState,
              decisionTrace: {
                intent: messageAnalysis.intent,
                intentConfidence: messageAnalysis.intentConfidence,
              },
            });
          }
          if (leadState) await this.runtimeStateService.saveLeadState(lead.id, leadState);
          return;
        }
      }

      // Merge extracted facts if available
      if (extractedFacts && Object.keys(extractedFacts).length > 0) {
        leadState.extractedData = {
          ...leadState.extractedData,
          ...extractedFacts,
        };
      }
      // The message intent is kept on the lead state (Intent lead filter / summary note), from the
      // one intent source per turn — extraction no longer writes it.
      const turnIntent = intentForStageRules(messageAnalysis.intent, messageAnalysis.intentConfidence);
      if (turnIntent) {
        leadState.extractedData = {
          ...(leadState.extractedData || {}),
          intent: turnIntent.intent,
          intent_confidence: turnIntent.confidence,
        };
      }

      // Buying signals (§10az): the pre-extractor tagged this message with one of the org's
      // configured signals → add its weight to the lead's score (once per signal). Never blocks the reply.
      const buyingSignal = matchBuyingSignal(
        messageAnalysis.intent,
        normalizeUnitConfidence(messageAnalysis.intentConfidence),
        activeCustomIntents as any[],
      );
      if (buyingSignal && !noSales) {
        void this.recordBuyingSignal(event.organizationId, lead.id, buyingSignal).catch((err: any) =>
          this.logger.warn(`[BuyingSignal] Failed for lead ${lead.id}: ${err?.message || err}`),
        );
      }
      this.applyRoutingFieldInference(leadState, event.content);

      // Context already loaded early

      // §10bc — what the AI does is driven by the lead's stage (exit criteria + stage
      // instructions), customer type, template offers and the lead profile.

      // The current customer burst (and the newest rows around it) reaches the model whole — a long
      // voice-note transcript, a pasted size list or a product link is the question being answered.
      // Older rows are history and get the 600-char history line.
      const currentTurnRows = new Set<unknown>([...customerBurst, ...recentMessages.slice(0, 3)]);
      const chatMessages: AIMessage[] = [...recentMessages]
        .reverse()
        .map((m) => {
          let role: 'user' | 'assistant' | 'system' = 'user';
          if (m.senderType === 'user' || m.senderType === 'ai')
            role = 'assistant';
          if (m.senderType === 'system') role = 'system';

          // One renderer for stored rows: JSON replies → text + "[sent photos: …]", customer
          // media → "[Photo]: …", voice notes → their transcript, never a URL (history-line.util.ts).
          const line = currentTurnRows.has(m)
            ? historyLineText(m, { maxChars: MAX_CURRENT_TURN_CHARS, keepUrls: true })
            : historyLineText(m);
          // A person on the team typed this one: mark it so the model never takes it for its own
          // reply and "corrects" it (rule 5c).
          return { role, content: isTeamSentRow(m) && line ? `${TEAM_REPLY_MARKER} ${line}` : line };
        });

      // product-discovery: how many products/photos/videos per reply (Settings → Product Sharing).
      const productSharing = await this.productsService.getProductSharingSettings(
        event.organizationId,
      );
      // Export buyer (phone outside the home country, export pricing on in Settings → Product
      // sharing): every product price the model sees is the export price (e.g. FOB USD/sqm) and no
      // home-currency figure is shown — see products/export-price.util.ts.
      const exportPricingSettings = await this.productsService.getExportPricing(
        event.organizationId,
      );
      const exportBuyer: ExportPricingSettings | null =
        exportPricingSettings.enabled &&
        isExportPhone(conv.customerPhone || lead.phone, exportPricingSettings.homeCountryCode)
          ? exportPricingSettings
          : null;

      // §10ak Template offers — the new-architecture replacement for template-trigger processes.
      // If the customer is replying to a broadcast template with an active offer, the offer brief
      // + its linked products go into this turn's prompt as authorized facts, the products lead the
      // preferred list (search still covers the full catalog), and Validate treats the brief as
      // authorized rather than "fabricated".
      const activeOffer =
        event.channel === 'whatsapp' && event.providerInstanceId
          ? await this.templateOffers.resolveActiveOfferForTurn(
              event.organizationId,
              event.conversationId,
              event.providerInstanceId,
              new Date(),
              (leadState?.runtimeContext?.lastOutboundTemplate as any) || null,
              [
                { content: event.content, at: new Date() },
                ...recentMessages
                  .filter((m: any) => m.senderType === 'customer')
                  .slice(0, 5)
                  .map((m: any) => ({ content: historyLineText(m), at: m.createdAt })),
              ],
            )
          : null;
      let activeOfferBlock = '';
      if (activeOffer) {
        if (!leadState.runtimeContext) leadState.runtimeContext = {};
        leadState.runtimeContext.lastOutboundTemplate = activeOffer.lastOutboundTemplate;
        const offerProducts = await this.templateOffers
          .loadOfferProducts(event.organizationId, activeOffer.offer.productIds)
          .catch(() => []);
        activeOfferBlock = buildActiveOfferPromptBlock(
          activeOffer.offer,
          activeOffer.lastOutboundTemplate,
          offerProducts,
          activeOffer.otherOffers,
          exportBuyer,
        );
        this.logger.log(
          `[TemplateOffer] "${activeOffer.offer.title}" active for ${event.conversationId} (template ${activeOffer.offer.templateName}, ${offerProducts.length} product(s), picked by ${activeOffer.reason}${activeOffer.matchedWord ? ` "${activeOffer.matchedWord}"` : ''}${activeOffer.otherOffers.length ? `, also received: ${activeOffer.otherOffers.join(', ')}` : ''})`,
        );
      }

      // Seed material facts from the template the customer is replying to (continuity).
      this.applyTemplateAndBroadcastContinuity(
        leadState,
        activeOffer?.lastOutboundTemplate || null,
      );
      const cumulativePreferredProductIds = [
        ...new Set([
          ...(activeOffer?.offer.productIds || []),
          ...(Array.isArray(leadState?.runtimeContext?.preferredProductIds)
            ? leadState.runtimeContext.preferredProductIds.map(String)
            : []),
        ]),
      ];
      const purchaseHistory = lead.customerId
        ? await this.db.db
            .select({
              summary: customerPurchases.summary,
              value: customerPurchases.value,
              currency: customerPurchases.currency,
              closedAt: customerPurchases.closedAt,
              products: customerPurchases.products,
            })
            .from(customerPurchases)
            .where(
              and(
                eq(customerPurchases.organizationId, event.organizationId),
                eq(customerPurchases.customerId, lead.customerId),
              ),
            )
            .orderBy(desc(customerPurchases.closedAt))
            .limit(5)
        : [];

      const preferredProductsBlock = noSales
        ? ''
        : buildPreferredProductsBlock(cumulativePreferredProductIds);

      // Only "nurturing" (parked by park_for_later) still changes behaviour. The old "closing" mode
      // belonged to the process engine; stage instructions replace it.
      const salesMode =
        getSalesMode(leadState.runtimeContext) === 'nurturing'
          ? 'nurturing'
          : 'selling';

      // R6: never fall back to "AI Assistant" — the bot speaks as the company when no name is set.
      const agentName =
        globalContext.agentIdentity?.name ||
        globalContext.businessProfile.companyName ||
        'the team';
      const agentPersonaStr = isCollectMode
        ? buildCollectModePersona(
            agentName,
            globalContext.businessProfile.companyName || 'our company',
          )
        : globalContext.agentIdentity?.persona ||
          (isSupportMode
            ? buildSupportModePersona(agentName, globalContext.businessProfile.companyName || 'our organisation')
            : '');
      const toneOfVoice = globalContext.agentIdentity?.toneOfVoice || '';
      const advancedPrompt = globalContext.agentIdentity?.advancedPrompt || '';

      // --- Token Optimization Helpers ---
      const trunc = (s: string | null | undefined, max: number) =>
        s && s.length > max ? s.slice(0, max) + '…' : s || '';

      const intentKey = messageAnalysis?.intent?.toUpperCase() || 'UNKNOWN';
      const isTrustOrFaq = [
        'TRUST',
        'FAQ',
        'HUMAN_REQUEST',
        'PRICE_OBJECTION',
        'COMPETITOR_OBJECTION',
        'ANGRY_CUSTOMER',
        'UNKNOWN',
      ].includes(intentKey);
      const isCompetitor = intentKey === 'COMPETITOR_OBJECTION';

      // Cap knowledge arrays to 3 items each, truncate long fields (Intent-Driven Injection)
      const knowledgeSummary = {
        reviews: isTrustOrFaq
          ? (globalContext.knowledge.reviews || [])
              .slice(0, 3)
              .map((r: any) => ({
                title: trunc(r.title, 80),
                content: trunc(r.content, 120),
              }))
          : [],
        projects: isTrustOrFaq
          ? (globalContext.knowledge.projects || [])
              .slice(0, 3)
              .map((p: any) => ({
                title: trunc(p.title, 80),
                summary: trunc(p.summary, 120),
              }))
          : [],
        faqs: isCompetitor
          ? (globalContext.knowledge.faqs || []).slice(0, 3).map((f: any) => ({
              competitorName: trunc(f.competitorName, 60),
              strengths: trunc(f.strengths, 120),
              differentiators: trunc(f.differentiators, 120),
            }))
          : [],
      };

      // --- Intent-Driven Playbook Injection ---
      const matchedPlaybookType = (messageAnalysis as any)
        .matchedObjectionPlaybook;

      if (!leadState.objections) {
        leadState.objections = [];
      }
      if (matchedPlaybookType && matchedPlaybookType !== 'NONE') {
        if (!leadState.objections.includes(matchedPlaybookType)) {
          leadState.objections.push(matchedPlaybookType);
        }
      }

      const activePlaybookTypes = Array.from(
        new Set([
          ...(leadState.objections || []),
          ...(matchedPlaybookType && matchedPlaybookType !== 'NONE'
            ? [matchedPlaybookType]
            : []),
        ]),
      );

      const relevantPlaybooks = (globalContext.objectionPlaybooks || []).filter(
        (p: any) => activePlaybookTypes.includes(p.objectionType),
      );

      // Build playbook section: full form (with responseFramework) for matched ones only
      const playbooksSummary =
        relevantPlaybooks.length > 0 && !noSales
          ? relevantPlaybooks
              .map(
                (p: any) =>
                  `Type: ${p.objectionType}\nGoal: ${p.goal}\nInstructions: ${p.instructions}\nFramework: ${p.responseFramework}`,
              )
              .join('\n\n')
          : null; // null = skip the section entirely

      const showPricing = !noSales && [
        'PRICE',
        'PRICING',
        'COST',
        'NEGOTIATION',
        'CUSTOM',
        'QUOTE',
        'PROPOSAL',
        'PRICE_OBJECTION',
        'DISCOUNT',
      ].some(
        (kw) =>
          intentKey.includes(kw) ||
          (matchedPlaybookType || '').toUpperCase().includes(kw),
      );

      // §10ai prompt caching: always-on rules go in the static (cached) part of the prompt, sorted so
      // the text is byte-identical across turns; only the rest of this turn's relevant rules go in
      // the per-turn part. Together they are exactly the old filterRelevantRules set.
      const alwaysOnRules = sortForStablePrompt(
        behaviorRules.filter((r: any) => isAlwaysOnRule(r)),
        (r: any) => `${String(1000 - (Number(r.priority) || 0)).padStart(5, '0')}|${r.ruleName}|${r.id}`,
      );
      const alwaysOnIds = new Set(alwaysOnRules.map((r: any) => r.id));
      // R1: a country- or type-scoped always-on rule differs per lead, so it goes after the cache
      // break; only org-wide rules stay in the static [RULES] block.
      const { orgWide: staticAlwaysOnRules, leadScoped: leadScopedAlwaysOnRules } =
        splitRulesByScope(alwaysOnRules as any[]);
      // Collect mode: the per-turn sales rules (pricing, visit push, offers…) stay out; only the
      // always-on core rules (format, language, tone) and the type's own script apply.
      const turnOnlyRules = noSales
        ? []
        : this.filterRelevantRules(
            behaviorRules,
            messageAnalysis,
            event.content,
          ).filter((r: any) => !alwaysOnIds.has(r.id));

      // Owner rule: a vendor / supplier (collect mode, a vendor customer type or a "Type: Vendor" tag)
      // never gets our product photos / videos and its photos are never matched against our stock —
      // they are what the vendor sells, recorded on the vendor profile instead.
      const isVendorContact =
        isCollectMode ||
        isVendorCustomerType({ mode: segmentRow?.mode, label: segmentRow?.label }) ||
        Boolean(firstVendorLabel(lead.tags));
      // Vendors and support chats: no catalogue photo matching, no product photos / marketing out.
      // A support chat's photo is the person's problem (a leak, a bill), never a product to match.
      const noStockPhotos = isVendorContact || isSupportMode;
      // AI orchestration redesign — segmentation rebuild + Act-loop extraction (see
      // ai-orchestration-redesign/06-current-state-and-resume-guide.md §3). Replaces the old
      // "merge every active Goal Engine node's extractionSchema" approach: stage + segment are both
      // already known by this point in the turn (stage always; segment via the live
      // NurtureClassifierService), so the required-fields list is computed ONCE here and does not
      // need Goal Engine's mid-loop rebuild — see the (now-removed) rebuild blocks this replaced.
      const [requiredFieldsStageRows, requiredFieldsSegmentRows] = await Promise.all([
        lead.stageId
          ? this.db.db
              .select({
                exitCriteria: leadStages.exitCriteria,
                name: leadStages.name,
                aiInstructions: leadStages.aiInstructions,
              })
              .from(leadStages)
              .where(
                and(
                  eq(leadStages.id, lead.stageId),
                  eq(leadStages.organizationId, event.organizationId),
                ),
              )
              .limit(1)
          : Promise.resolve([]),
        Promise.resolve(segmentRow?.requiredFields ? [{ requiredFields: segmentRow.requiredFields }] : []),
      ]);
      const leadFieldIndex = await this.leadFieldIndex(event.organizationId);
      const requiredFields = resolveRequiredFields(
        requiredFieldsStageRows[0]?.exitCriteria,
        requiredFieldsSegmentRows[0]?.requiredFields,
        leadFieldIndex,
      );
      const extractionProperties = resolvedFieldsToJsonSchema(requiredFields).properties;

      // §10ba — what we know about this lead: rolling summary (chat + calls + team notes), the merged
      // lead profile (facts + old extracted data + import + lead columns), what is still needed, and
      // team notes / calls newer than the summary. See lead-context-blocks.util.ts.
      const leadMemory = (lead.aiMemory || {}) as Record<string, any>;
      const summaryUntilRaw = leadMemory.last_updated ? new Date(String(leadMemory.last_updated)) : null;
      const summaryUntil = summaryUntilRaw && !Number.isNaN(summaryUntilRaw.getTime()) ? summaryUntilRaw : null;
      const oldestRecent = recentMessages[recentMessages.length - 1];
      // Other leads of the same person need an identity key: customer id or a real phone.
      const hasIdentity =
        Boolean(lead.customerId) || String(lead.phone || '').replace(/\D/g, '').length >= 8;
      const [
        [leadFactsRow],
        internalMessagesForContext,
        callLogsForContext,
        leadNotesForContext,
        openCommitments,
        gapRows,
        leadProductRows,
        siblingLeadRows,
        enquiryRows,
        orgTimeZone,
        leadAdContext,
      ] = await Promise.all([
        this.db.db
          .select({ facts: leadStates.facts })
          .from(leadStates)
          .where(eq(leadStates.leadId, lead.id))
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
              eq(messages.conversationId, event.conversationId),
              eq(messages.isInternal, true),
              isNull(messages.deletedAt),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(10),
        this.db.db
          .select({
            description: leadActivities.description,
            metadata: leadActivities.metadata,
            createdAt: leadActivities.createdAt,
          })
          .from(leadActivities)
          .where(and(eq(leadActivities.leadId, lead.id), eq(leadActivities.type, 'call')))
          .orderBy(desc(leadActivities.createdAt))
          .limit(10),
        this.db.db
          .select({ content: leadNotes.content, createdAt: leadNotes.createdAt })
          .from(leadNotes)
          .where(eq(leadNotes.leadId, lead.id))
          .orderBy(desc(leadNotes.createdAt))
          .limit(10),
        // What is already promised / planned / in progress (proforma, tasks, follow-ups, memory).
        loadOpenCommitments(this.db.db, event.organizationId, lead.id, { memory: leadMemory }).catch(
          (err: any) => {
            this.logger.warn(`[AiAgentService] open commitments load failed: ${err?.message || err}`);
            return { openTasks: [], followups: [], memory: {} };
          },
        ),
        // Lines between the summary and the 10 recent messages (only when the window is full).
        recentMessages.length === 10 && oldestRecent
          ? this.db.db
              .select({
                senderType: messages.senderType,
                content: messages.content,
                metadata: messages.metadata,
                createdAt: messages.createdAt,
              })
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, event.conversationId),
                  eq(messages.isInternal, false),
                  isNull(messages.deletedAt),
                  lt(messages.createdAt, oldestRecent.createdAt),
                  ...(summaryUntil ? [gt(messages.createdAt, summaryUntil)] : []),
                ),
              )
              .orderBy(desc(messages.createdAt))
              .limit(21)
          : Promise.resolve([] as Array<{ senderType: string; content: string; metadata: unknown; createdAt: Date }>),
        this.db.db
          .select({ name: productsTable.name, quantity: leadProductsTable.quantity })
          .from(leadProductsTable)
          .innerJoin(productsTable, eq(productsTable.id, leadProductsTable.productId))
          .where(and(eq(leadProductsTable.leadId, lead.id), isNull(productsTable.deletedAt)))
          .orderBy(desc(leadProductsTable.createdAt))
          .limit(6),
        hasIdentity
          ? this.db.db
              .select({
                id: leads.id,
                name: leads.name,
                isOpen: leads.isOpen,
                source: leads.source,
                updatedAt: leads.updatedAt,
                stageName: leadStages.name,
                summary: sql<string | null>`${leads.aiMemory}->>'summary'`,
                originChannel: sql<string | null>`${leads.aiMemory}->>'origin_channel'`,
                productInterest: sql<string | null>`${leads.customerData}->>'productInterest'`,
              })
              .from(leads)
              .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
              .where(
                and(
                  eq(leads.organizationId, event.organizationId),
                  ne(leads.id, lead.id),
                  isNull(leads.deletedAt),
                  or(
                    ...(lead.customerId ? [eq(leads.customerId, lead.customerId)] : []),
                    ...(lead.phone ? [eq(leads.phone, lead.phone)] : []),
                  ),
                ),
              )
              .orderBy(desc(leads.updatedAt))
              .limit(3)
          : Promise.resolve([]),
        // This lead's own enquiries are keyed by lead id — no phone / customer id needed (an
        // Instagram lead without a phone still has its "Enquiry (needs review)" line).
        this.db.db
          .select({
            requestedName: leadEnquiriesTable.requestedName,
            quantity: leadEnquiriesTable.quantity,
            unit: leadEnquiriesTable.unit,
            status: leadEnquiriesTable.status,
            createdAt: leadEnquiriesTable.createdAt,
          })
          .from(leadEnquiriesTable)
          .where(and(eq(leadEnquiriesTable.leadId, lead.id), ne(leadEnquiriesTable.status, 'rejected')))
          .orderBy(desc(leadEnquiriesTable.createdAt))
          .limit(3),
        // Only needed when the blocks below are rendered — one round trip with the rest.
        loadOrgTimezone(this.db.db, event.organizationId),
        // Meta 360 C7: the ad / lead form this lead came from and the owner's playbook for it.
        loadLeadAdContext(this.db.db, event.organizationId, lead.id),
      ]);
      const indiamartRows = hasIdentity
        ? await this.db.db
            .select({ payload: indiamartLeadsTable.payload, createdAt: indiamartLeadsTable.createdAt })
            .from(indiamartLeadsTable)
            .where(
              and(
                eq(indiamartLeadsTable.organizationId, event.organizationId),
                inArray(indiamartLeadsTable.leadId, [lead.id, ...siblingLeadRows.map((r) => r.id)]),
              ),
            )
            .orderBy(desc(indiamartLeadsTable.createdAt))
            .limit(2)
            .catch(() => [])
        : [];
      let gapLinesBlock = '';
      if (gapRows.length) {
        const ordered = [...gapRows].reverse();
        // No summary yet: the newest 12 only — the history is unbounded before the first run.
        const kept = (summaryUntil ? ordered : ordered.slice(-12)).map((r) => ({
          ...r,
          metadata: (r.metadata ?? null) as Record<string, any> | null,
        }));
        gapLinesBlock = buildUnsummarizedGapBlock(kept, {
          truncatedAtStart: gapRows.length === 21 || kept.length < ordered.length,
        });
      }
      const leadProfile = buildLeadProfile({
        facts: leadFactsRow?.facts as Record<string, unknown>,
        extractedData: leadState.extractedData,
        customerData: lead.customerData as Record<string, unknown>,
        record: lead,
        labels: Object.fromEntries(requiredFields.map((f) => [f.key, f.label])),
        index: leadFieldIndex,
      });
      const stillNeededFields = requiredFields.filter((f) => !profileHas(leadProfile, f.key));
      // Continuity: purchase history + the template the customer received.
      const continuityPromptBlock = buildContinuityPromptSections({
        runtimeContext: leadState.runtimeContext,
        purchaseHistory,
      });
      // Memory v2 live mode: remembered notes, after the profile so form / person values win (826eb0003).
      const rememberedNotesBlock = await this.replyMemoryNotes(event.organizationId, lead.id, event.content || '');
      const knownContextBlock = buildKnownContextBlock({
        summary: leadMemory.summary,
        profile: leadProfile,
        stillNeeded: stillNeededFields,
        // Name / phone / email already sit in [CUSTOMER METADATA]; products linked to the lead.
        index: leadFieldIndex,
        leadProducts: leadProductRows,
      });
      const internalContextItems = collectInternalItems({
        internalMessages: internalMessagesForContext as any,
        callLogs: callLogsForContext as any,
        leadNotes: leadNotesForContext as any,
        summarizedUntil: leadMemory.last_updated,
        // The summary runs ~1 min after a call / note is saved and may condense away the detail the
        // next reply needs: the raw items of the last 48 h stay in the block regardless.
        keepRecentMs: INTERNAL_KEEP_RECENT_MS,
      });
      const internalContextBlock = buildInternalContextBlock(internalContextItems, { timeZone: orgTimeZone });
      // Task remarks are internal too: a reply must never quote one verbatim. Task titles and
      // follow-up subjects are NOT in the guard — rule 10 tells the model to refer to them, and the
      // system's own tasks ("… — AI paused", "Customer is waiting for a reply") are no longer loaded.
      const internalContextTexts = [
        ...internalContextItems.map((i) => i.text),
        ...openCommitments.openTasks.map((t) => t.remarks || '').filter((r) => r.length > 0),
      ];
      const openCommitmentsBlock = isCollectMode
        ? ''
        : buildOpenCommitmentsBlock(openCommitments, { now: new Date(), timeZone: orgTimeZone });
      const otherEnquiriesBlock = noSales
        ? ''
        : buildOtherEnquiriesBlock(
            {
              siblingLeads: siblingLeadRows,
              enquiries: enquiryRows,
              indiamart: (indiamartRows as Array<{ payload: Record<string, any>; createdAt: Date }>).map((r) => {
                const p = r.payload || {};
                const resp = (p.RESPONSE || {}) as Record<string, any>;
                return {
                  subject: p.SUBJECT ?? resp.SUBJECT ?? null,
                  product: p.QUERY_PRODUCT_NAME ?? resp.QUERY_PRODUCT_NAME ?? null,
                  message: p.QUERY_MESSAGE ?? resp.QUERY_MESSAGE ?? null,
                  createdAt: r.createdAt,
                };
              }),
            },
            { timeZone: orgTimeZone },
          );

      // [AD THIS LEAD CAME FROM]: sales context only (never in collect / support mode). The first
      // reply opens from the ad's promise; rules, the stage script and the reply checks still decide.
      const adContextBlock =
        noSales || !leadAdContext || !leadAdContext.settings.adContextInReplies
          ? ''
          : buildAdContextBlock({
              facts: leadAdContext.facts,
              playbook: leadAdContext.playbook,
              firstReply: !recentMessages.some(
                (m: any) => (m.senderType === 'ai' || m.senderType === 'user') && !m.isInternal,
              ),
              formatDate: (d) => shortDateTime(d, orgTimeZone),
            });
      // An ad lead just had a chat turn: its hot / warm / cold score is worked out again shortly.
      if (leadAdContext) {
        this.eventEmitter?.emit(META_AD_LEAD_TOUCHED_EVENT, {
          organizationId: event.organizationId,
          leadId: lead.id,
        });
      }

      const segmentProvisional = lead.segmentClassificationStatus === 'provisional';
      const segmentPlaybookBlock = buildSegmentPlaybookPromptBlock(segmentRow, {
        provisional: segmentProvisional,
        provisionalMode: segmentRow?.mode,
      });
      // §10bc — the stage's own instructions (e.g. the closing script for a Negotiation stage).
      // Collect mode: the stage and the active offer are sales context — neither reaches the prompt.
      const currentStageBlock = noSales
        ? ''
        : buildStagePromptBlock(requiredFieldsStageRows[0]);
      if (noSales) activeOfferBlock = '';
      const collectModeBlock = isCollectMode
        ? buildCollectModePromptBlock({
            typeLabel: segmentRow?.label || 'Vendor / Supplier',
            companyName: globalContext.businessProfile.companyName || 'our company',
          })
        : isSupportMode
          ? buildSupportModePromptBlock({
              companyName: globalContext.businessProfile.companyName || 'our organisation',
            })
          : '';

      // the owner's indicative category price ranges (shown when the customer is asking about price).
      const promptFacets = showPricing
        ? await this.getCatalogSearchFacets(event.organizationId)
        : null;
      const categoryPriceBlock = exportBuyer
        ? `[EXPORT PRICING]\nThis customer is an export buyer (outside the home country). Quote prices ONLY as ${exportBuyer.term} ${exportBuyer.currency} per ${exportBuyer.unit}, exactly as search_products returns them (field "price"). Never quote ₹/INR or per sqft — not in the message, not in a photo caption — and never convert or recalculate a price yourself. "Price on Request" = no number.`
        : Object.keys(promptFacets?.priceRanges || {}).length
        ? `[CATEGORY PRICE RANGES — indicative]\n${Object.entries(promptFacets?.priceRanges || {})
            .map(([n, r]) => `${n}: ${r}`)
            .join('\n')}\nUse these only for a general "what is the rate of <category>" ask, before a specific stone is chosen. Always say it is an indicative range and the final rate depends on the stone/lot. For a named stone, quote that stone's own price from search_products.`
        : '';
      const mediaRule = productSharing.sendVideos
        ? `up to ${productSharing.maxPhotosPerProduct} photo(s) and ${productSharing.maxVideosPerProduct} video(s) per product`
        : `up to ${productSharing.maxPhotosPerProduct} photo(s) per product, no videos`;

      const contactNumberBlock =
        !noSales && isContactNumberAsk(event.content)
          ? buildContactNumberPromptBlock(
              // The chat's assignee only — the person a handoff names too. No lead-owner fallback:
              // that is often the owner / a manager whose personal number is not for customers.
              await this.shareableMemberWhatsapp(event.organizationId, conv?.assignedUserId),
            )
          : '';
      const customerPhoneForPrompt = this.resolveCustomerPhoneForPrompt(
        lead,
        leadState,
        event.channel,
        conv.customerPhone,
      );
      let systemPrompt = `You are ${agentName}.
${agentPersonaStr ? `Persona: ${agentPersonaStr}\n` : ''}
${toneOfVoice ? `Tone: ${toneOfVoice}\n` : ''}
${advancedPrompt ? `[AGENT INSTRUCTIONS]\n${advancedPrompt}\n` : ''}
[BUSINESS PROFILE]
${globalContext.businessProfile.companyName || 'Our Company'} | ${globalContext.businessProfile.industry || 'Unknown'}
${globalContext.businessProfile.description || ''}

[ESCALATION]
${isCollectMode ? 'Only when the contact explicitly asks for a human, or clearly wants to BUY from us.' : isSupportMode && !globalContext.escalationRules?.length ? 'When the person asks for a human, reports an emergency, or needs something you cannot answer.' : globalContext.escalationRules?.length ? sortForStablePrompt(globalContext.escalationRules, (r: any) => `${r.priority}|${r.rule}`).map((r: any) => `P${r.priority}: ${r.rule}`).join('\n') : 'None.'}

${collectModeBlock}[INSTRUCTIONS]
1. PRIORITY: Answer the customer's actual question first. Then follow [CURRENT STAGE], the [CUSTOMER TYPE] script and any [ACTIVE OFFER] (offer instructions win over general rules for that offer's product). When [AD THIS LEAD CAME FROM] is present, keep the reply on what that ad promised.
2. STAGE FOCUS (CRITICAL): Move the conversation toward what [CURRENT STAGE] asks for and the "Still needed" items in [WHAT WE ALREADY KNOW] — one question per message, never re-asking known info. Do not interrogate the customer with details the stage or customer type does not need.
2b. CUSTOMER DEFERS DEAL — NOT the same as answering a timeline field:
   - DO call park_for_later ONLY when the customer is stopping the current sales push: they refuse to continue qualify/close now and want to be contacted later (e.g. "abhi mat becho, 2 mahine baad call karna", "not buying now, follow up next quarter", "budget nahi abhi — baad me baat karna").
   - DO NOT call park_for_later when you asked about timeline/when/delivery date and they simply answer "2 months" / "next quarter" — that is a normal answer: save it with update_lead_info and CONTINUE the conversation.
   - DO NOT park for short delays ("10 minutes", "after lunch", "kal subah call").
   - When you do park: acknowledge warmly, confirm follow-up timing, and DO NOT ask more qualification questions in that message.
3. INTERRUPTION & OFF-PATH QUESTIONS (CRITICAL): If the customer asks a question or raises an objection that is outside what you were just discussing (e.g., asking about location, transport, refund policy, general FAQs, or competitor comparisons), you MUST:
   - Answer their question/objection clearly and directly using the information in [KNOWLEDGE], [RULES], or [OBJECTION PLAYBOOK].
   - Politely steer back to what the stage still needs in the SAME message — UNLESS rule 2b (true deal defer) applies.
   - Do NOT ignore the customer's question, but do NOT let them steer the conversation permanently off-track.
4. DATA PERSISTENCE (CRITICAL): IF the fact maps to a field of update_lead_info → use update_lead_info. ELSE IF valuable sales context not covered by those fields → save_lead_memory. ELSE do not persist. Answer off-path questions in your message; only persist when valuable.
5. SINGLE SOURCE OF TRUTH: Before asking, check if the customer ALREADY provided it — in [WHAT WE ALREADY KNOW] OR in the customer's CURRENT turn message(s). If they already named the answer (e.g. "alaska", a product type, a city), call update_lead_info immediately and do NOT ask that field again.
5b. CONFLICTS: when the summary, a team note / call and the chat disagree, the NEWEST wins — "Now" at the top of [DYNAMIC CONTEXT] is the current time, [TEAM NOTES & CALLS] is oldest → newest with each item dated, task remarks carry their date, and the chat below is in order (newest last); compare dates before choosing. A human decision (team note, task remark, proforma status) wins over your own earlier reply.
5c. TEAM REPLIES: a chat line that starts with "[Team reply]" was typed by a person on our team, not by you. Treat what it says (prices, plans, terms, how the product works) as verified information: repeat and build on it, never retract, "correct" or contradict it, and never call it your own earlier message. Do not copy the "[Team reply]" tag into your reply.
6. IMMEDIATE EXTRACTION (CRITICAL): The moment the customer provides information for any update_lead_info field, you MUST call update_lead_info immediately in that turn — even while asking the next question in the same message.
7. FIELD SENTINELS (CRITICAL): Use exact string values in update_lead_info — "${FIELD_DECLINED}" = customer refused/cannot provide; "${FIELD_NOT_RELEVANT}" = field does not apply to this customer (do NOT ask, set silently). Do NOT guess or hallucinate field values. Do NOT store a value in the wrong field — match each field's type and description. REQUIRED field refused → "${FIELD_DECLINED}" and move on. OPTIONAL field: ask each applicable field at most ONCE. Field does not apply to this customer → "${FIELD_NOT_RELEVANT}" without asking. Customer refuses applicable optional → "${FIELD_DECLINED}". Never leave optionals empty — real value, "${FIELD_DECLINED}", or "${FIELD_NOT_RELEVANT}".
8. Output ONE JSON object only (no prose before/after, no second JSON inside "message"): {"message":"...","images":[{"url":"...","caption":"..."}], "resolvedObjections": ["ObjectionType"]}. Put media URLs ONLY in the top-level "images" array — never paste raw JSON into "message". For catalog pitches: at most ${Math.max(productSharing.productsPerReply, productSharing.lotsPerVariety)} products, ${mediaRule}, best match first — use the media search_products returns. If you have successfully resolved/answered an active objection/playbook in your message (e.g. calculated the transport rate or answered their question), you MUST list its type in the "resolvedObjections" array so the system knows it is resolved. Never put a staff or Leadhood login email (e.g. palak@gmail.com) or the literal "[Image]" in "message" or captions — write a real customer sentence, and put photos only in "images".
9. PROFORMA / QUOTATION DOCUMENT: ${draftPiOn ? "when the customer asks for a PI / proforma / quotation document and the products and quantity are clear, call search_products, then draft_proforma with the productIds and quantities. Our team checks and sends it; never say it was sent and never give a PI total." : "our team makes and sends PIs / quotation documents; say the team will send it and never say you made or sent one."} Never hallucinate prices or URLs.
9b. PRICE / RATE / QUOTE ASK (CRITICAL): When the customer asks for rate, price, pricing, quote, or cost — call search_products and reply with the real basePrice/unit/currency from results (and preferred products if listed). The price you quote MUST belong to the product the customer is asking about (the one they named or said they liked) — from its search_products result, or from [ACTIVE OFFER] only when that offer is for that same product. Never quote one product's price for another. Do NOT call escalate_to_human for that alone. Human handoff for pricing happens only through the stage handoff or the [ESCALATION] rules.
9c. NAMED PRODUCT / STOCK CHECK (CRITICAL): When the customer names a product, material, block, color, or asks for pics/rates of something — ALWAYS call search_products with that short name BEFORE saying it is unavailable / nahi hai / don't have. The template offer and preferred products are NOT proof of absence. Only say unavailable after search_products returns empty. If search returns hits, present those with images/prices even if they differ from the offered product.
9d. CUSTOMER PHOTO (CRITICAL): If the customer sent a product/material photo (or content is [Image]), you MUST call search_products this turn (query may be empty or a short name from any caption). The system matches the photo against catalog image embeddings — present returned slabs in rank order (best first), at most ${productSharing.productsPerReply} options, ${mediaRule}. Do NOT say you cannot see the image.
9e. Photos already sent are marked "[sent photos: …]" in the chat. Do not resend the same product unless the customer asks for it again (search_products skips already-sent media automatically).
10. EXISTING WORK: Read [OPEN COMMITMENTS] before answering. Never offer or create what is already there — a proforma / proposal document, a scheduled follow-up or call, a sample already sent, or a task our team owns when only a person can do it (a call, a site visit, a sample dispatch, a custom / approved price, a document). Refer to it instead; if the customer wants it changed, say the team will update it. A team task to send photos, rates or the catalog never stops you — share them now via search_products (9b/9c); you may add that the team is also on it. Never contradict a price, quantity or date on a proforma, task or follow-up line there; the "Earlier notes" line is undated background and may be stale — it never overrides the chat or 9b. A proforma there is a document, not a product rate: rate / price asks still follow 9b (search_products). This never overrides [ESCALATION] or escalate_to_human — a customer asking for a person is still handed off.
11. LANGUAGE: reply in the language named under [DYNAMIC INSTRUCTIONS] — it mirrors the customer (Hindi → Devanagari, Hinglish → Roman Hindi, English → English). Never answer Hindi/Hinglish customers in English, and do not let Hinglish/Hindi example rules bias you when the customer writes English. Write the WHOLE reply in that one language — never an English sentence next to a Hinglish one (product names, units and prices stay as they are). The language is decided from the customer's own typed words; an ad prefill like "Hello! Can I get more info on this?" or form text is not his language.

[RULES]
${RULE_PRIORITY_NOTE}
${staticAlwaysOnRules.map((r: any) => rulePromptLine(r)).join('\n')}
${PROMPT_CACHE_BREAK}[MODE: ${salesMode}]
${leadScopedAlwaysOnRules.length ? `[RULES FOR THIS CUSTOMER]\n${leadScopedAlwaysOnRules.map((r: any) => rulePromptLine(r)).join('\n')}\n` : ''}
${salesMode === 'nurturing'
  ? `\n[MODE: nurturing / PARKED]\nThis lead is parked for later follow-up. Do NOT restart qualification. Keep replies short and warm. Answer brief questions only. Remind them you will follow up at the agreed time. Do NOT push product discovery or quotes unless they explicitly re-engage to buy now.\n`
  : ''}

[DYNAMIC CONTEXT]
Now: ${shortDateTime(new Date(), orgTimeZone)} (${orgTimeZone || 'UTC'})
[CUSTOMER METADATA]
Name: ${
  personNameForExtractionSeed(
    leadState?.extractedData?.contact_name ||
      leadState?.extractedData?.customer_name ||
      lead?.name,
  ) ||
  (typeof lead?.name === 'string' && lead.name.trim() ? lead.name.trim() : 'Unknown')
}
Phone Number: ${customerPhoneForPrompt}
${customerCountryLine ? `${customerCountryLine}\n` : ''}${customerPhoneForPrompt === SOCIAL_PHONE_MISSING
  ? `[PHONE FIRST]\nThis chat is on Instagram/Messenger and we do not have the customer's phone yet. In this reply, after answering what they asked, ask for their WhatsApp number in one short line (their language) — before any other qualification question. If they decline, do not push; continue normally. A number they type is saved automatically.\n`
  : ''}${continuityPromptBlock ? `\n${continuityPromptBlock}\n` : ''}
${turnOnlyRules.length ? `[RULES (THIS TURN)]\n${turnOnlyRules.map((r: any) => rulePromptLine(r)).join('\n')}\n` : ''}${contactNumberBlock ? `${contactNumberBlock}\n` : ''}
[KNOWLEDGE]
${JSON.stringify(knowledgeSummary)}

${showPricing && globalContext.pricingRules?.length ? `[PRICING]\n${globalContext.pricingRules.map((r: any) => `${r.ruleType}: Discount ${r.discountPercentage}%${exportBuyer ? '' : ` / MinPrice ${r.minimumPrice}`}`).join('\n')}` : ''}

${categoryPriceBlock}

${showPricing && globalContext.negotiationRules ? `[NEGOTIATION]\nMaxDiscount:${globalContext.negotiationRules.maxDiscountPercent}% AutoApprove:${globalContext.negotiationRules.autoApprovalDiscountPercent}% CustomPrice:${globalContext.negotiationRules.allowCustomPricing} SubstituteProd:${globalContext.negotiationRules.allowProductSubstitution}` : ''}

${playbooksSummary ? `[OBJECTION PLAYBOOK — ${intentKey}]\n${playbooksSummary}` : ''}

${currentStageBlock ? `${currentStageBlock}\n` : ''}${knownContextBlock ? `${knownContextBlock}\n` : ''}${rememberedNotesBlock ? `${rememberedNotesBlock}\n` : ''}${gapLinesBlock ? `${gapLinesBlock}\n` : ''}${internalContextBlock ? `${internalContextBlock}\n` : ''}${openCommitmentsBlock ? `${openCommitmentsBlock}\n` : ''}${otherEnquiriesBlock ? `${otherEnquiriesBlock}\n` : ''}${adContextBlock ? `${adContextBlock}\n` : ''}${activeOfferBlock ? `${activeOfferBlock}\n` : ''}${segmentPlaybookBlock ? `${segmentPlaybookBlock}\n` : ''}
${preferredProductsBlock}
[DYNAMIC INSTRUCTIONS]
12. REPLY LANGUAGE THIS TURN: "${(messageAnalysis?.detectedLanguage || 'english').toUpperCase()}" (rule 11 applies). Never escalate because the language was unknown.
`;

      if (isPassiveMode) {
        systemPrompt += `\nPASSIVE MODE: Do NOT output a message, just extract data using tools if available.`;
      }


      const tools: AITool[] = [];
      if (Object.keys(extractionProperties).length > 0) {
        tools.push({
          type: 'function',
          function: {
            name: 'update_lead_info',
            description:
              'Record information needed for this lead\'s current stage and segment. Sentinel values: __DECLINED__ (customer refused), __NOT_RELEVANT__ (field does not apply — do not ask). Save only what the customer provided in their messages, or what was agreed with the customer on a call / recorded in a team note shown under [TEAM NOTES & CALLS]. Never copy the agent/Leadhood self-introduction as the customer name.',
            parameters: {
              type: 'object',
              properties: {
                data: {
                  type: 'object',
                  description:
                    'Key-value pairs of the extracted information. Do NOT provide fields that are already known.',
                  properties: extractionProperties,
                },
              },
              required: ['data'],
            },
          },
        });
      }

      tools.push({
        type: 'function',
        function: {
          name: 'save_lead_memory',
          description:
            'Save a factual detail that is NOT one of the update_lead_info fields (e.g. referral source, warehouse note, post-handoff detail). For update_lead_info fields use update_lead_info. Use context-rich keys (e.g. referral_source, warehouse_city).',
          parameters: {
            type: 'object',
            properties: {
              key: {
                type: 'string',
                description:
                  'Context-rich label (e.g. referral_source, team_size). Must NOT match a goal schema field key.',
              },
              value: {
                description:
                  'The value from the customer (string, number, boolean, or string array).',
              },
            },
            required: ['key', 'value'],
          },
        },
      });

      const productEnquiriesOn =
        await this.leadEnquiries.isProductEnquiriesEnabled(
          event.organizationId,
        );
      if (productEnquiriesOn) {
        const enqCfg = await this.leadEnquiries.getProductEnquiriesConfig(
          event.organizationId,
        );
        const unitHint = enqCfg.defaultUnit
          ? ` Prefer unit "${enqCfg.defaultUnit}" when the customer did not specify a unit.`
          : '';
        const extra = enqCfg.aiInstructions
          ? ` Business hint: ${enqCfg.aiInstructions}`
          : '';
        tools.push({
          type: 'function',
          function: {
            name: 'draft_product_enquiry',
            description:
              'Draft a product/service enquiry line for human review when the customer expresses demand — natural language OR a product/reference photo. Use the customer\'s words (any language) or what you infer from the photo/caption. Creates needs_review only; does NOT map catalog, quote price, or request sourcing.' +
              unitHint +
              extra,
            parameters: {
              type: 'object',
              properties: {
                requestedName: {
                  type: 'string',
                  description:
                    'What the customer wants (free text). From their message or photo analysis — do not invent catalog SKUs.',
                },
                quantity: {
                  type: 'string',
                  description:
                    'Quantity if stated (keep as customer said, e.g. "2500", "2 containers"). Omit if unknown.',
                },
                unit: {
                  type: 'string',
                  description:
                    'Unit if stated or clearly implied (e.g. sqft, pcs, kg, boxes). Omit if unknown.',
                },
                timeline: {
                  type: 'string',
                  description:
                    'Delivery/purchase timeline if stated. Omit if unknown.',
                },
                notes: {
                  type: 'string',
                  description:
                    'Optional short note (city, finish, photo-only cue).',
                },
                items: {
                  type: 'array',
                  description:
                    'Optional multi-line enquiries in one call. If set, each item uses the same fields as above.',
                  items: {
                    type: 'object',
                    properties: {
                      requestedName: { type: 'string' },
                      quantity: { type: 'string' },
                      unit: { type: 'string' },
                      timeline: { type: 'string' },
                      notes: { type: 'string' },
                    },
                    required: ['requestedName'],
                  },
                },
              },
              required: [],
            },
          },
        });
        systemPrompt += `\nPRODUCT ENQUIRIES: When the customer states a product/service need (any language) OR sends a product/reference photo (even image-only), call draft_product_enquiry. Customer photos from this turn are linked automatically — you do not need to pass URLs. Do NOT invent SKUs. Human reviews before catalog map or sourcing.`;
      }

      // Structured catalog search: give the LLM real category/color facet values
      const catalogFacets =
        promptFacets ?? (await this.getCatalogSearchFacets(event.organizationId));
      const categoryProp: Record<string, any> = {
        type: 'string',
        description:
          catalogFacets.categories.length > 0
            ? `Catalog category filter. Prefer one of: ${catalogFacets.categories.join(', ')}.${
                Object.keys(catalogFacets.definitions || {}).length
                  ? ` What each means: ${Object.entries(catalogFacets.definitions || {})
                      // One source for category ranges: the dynamic [CATEGORY PRICE RANGES] block.
                      // R1: never here — the tool schema must not change with the buyer (export vs
                      // home) or it breaks the cached prefix for every chat.
                      .map(([n, d]) => `${n} = ${withoutHomePrices(d)}`)
                      .join(' | ')}`
                  : ''
              }`
            : 'Optional catalog category filter (exact category name).',
      };
      if (
        catalogFacets.categories.length > 0 &&
        catalogFacets.categories.length <= 30
      ) {
        categoryProp.enum = catalogFacets.categories;
      }
      const colorProp: Record<string, any> = {
        type: 'string',
        description:
          catalogFacets.colors.length > 0
            ? `Catalog color filter. Prefer one of: ${catalogFacets.colors.join(', ')}.`
            : 'Optional catalog color filter (exact color name from inventory).',
      };
      if (catalogFacets.colors.length > 0 && catalogFacets.colors.length <= 30) {
        colorProp.enum = catalogFacets.colors;
      }

      tools.push({
        type: 'function',
        function: {
          name: 'search_products',
          description:
            'Search product catalog via structured filters + optional short product name. REQUIRED before saying any product is unavailable / nahi hai / not in stock. Also REQUIRED when the customer sent a product photo — call even with empty query; the system matches the photo to catalog images. PREFER category and/or color filters (exact catalog values). Put specific product/block names in query only (e.g. "galala", "alaska", "Block 682"). NEVER pass chat sentences. If exact item missing, system returns similar options or empty — only say unavailable when matchMode is empty; when products are returned, present them with images/videos.',
          parameters: {
            type: 'object',
            properties: {
              query: {
                type: 'string',
                description:
                  'Optional short product/block name only (1-3 words), always in English letters even if the customer wrote Hindi (साउथ ब्लैक → South Black). Include every product asked for. Empty string is OK when category/color filters are set. NEVER chat sentences.',
              },
              category: categoryProp,
              color: colorProp,
              showAgain: {
                type: 'boolean',
                description:
                  'true ONLY when the customer asks to see products/photos they were already sent. Otherwise omit — already-shared photos are skipped automatically.',
              },
              maxPrice: {
                type: 'number',
                description:
                  'Budget / cheaper ask: highest price per unit the customer wants (e.g. 150 for "under 150", or just below the cheapest price already offered for "cheaper / less range"). The budget applies inside the material in category / query: when the customer named a material, always pass it. Leave category empty only when the customer named no material.',
              },
              minPrice: {
                type: 'number',
                description: 'Lowest price of the customer\'s budget range (e.g. 100 for "100 to 150"). Omit otherwise.',
              },
              cheapest: {
                type: 'boolean',
                description: 'true when the customer asks for the cheapest / lowest-price options. Results come cheapest first, inside the material and colour asked for: always pass them too.',
              },
              exclude: {
                type: 'array',
                items: { type: 'string' },
                description: 'Product names the customer turned down (e.g. ["Alaska White"]). They are never returned.',
              },
            },
          },
        },
      });

      const marketingCandidates = isPassiveMode || noSales
        ? []
        : await this.liveMarketingCandidates(
            event.organizationId,
            event.conversationId,
            String(event.content || ''),
          );
      // R1: the tool is always in the list (collect mode excepted) with a fixed description and a
      // plain materialId, so the tool array — and with it the cached prefix — never changes per
      // turn. The candidates live in [MARKETING MATERIALS] after the cache break as M1..M8 and
      // pickChosenMaterial maps the alias back to the id.
      if (!noSales) {
        tools.push({
          type: 'function',
          function: {
            name: 'share_marketing_material',
            description: SHARE_MARKETING_TOOL_DESCRIPTION,
            parameters: {
              type: 'object',
              properties: {
                materialId: {
                  type: 'string',
                  description: 'Alias of the material from [MARKETING MATERIALS], e.g. "M1".',
                },
              },
              required: ['materialId'],
            },
          },
        });
        systemPrompt += `\n${buildMarketingAliasBlock(marketingCandidates)}`;
      }

      if (draftPiOn && !noSales && !isPassiveMode) {
        tools.push({
          type: 'function',
          function: {
            name: 'draft_proforma',
            description:
              'Make a DRAFT proforma invoice (PI) for this customer from catalog products, for our team to check and send. Use search_products first and pass its productIds; rates come from the catalog, never from you. Nothing is sent to the customer.',
            parameters: {
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  description: 'Products for the PI.',
                  items: {
                    type: 'object',
                    properties: {
                      productId: { type: 'string', description: 'productId from search_products.' },
                      quantity: { type: 'number', description: 'Quantity the customer asked for.' },
                      unit: { type: 'string', description: 'Unit the customer used (sq ft, pcs…), if any.' },
                    },
                    required: ['productId'],
                  },
                },
                note: { type: 'string', description: 'Short note for the team (size, finish, delivery city…).' },
              },
              required: ['items'],
            },
          },
        });
      }

      if (catalogCardsOn && !noSales && !isPassiveMode) {
        tools.push({
          type: 'function',
          function: {
            name: 'send_catalog_products',
            description:
              'Send products as WhatsApp product cards (photo, name, catalog price) that the customer can add to a cart and order. Use search_products first and pass its productIds (1-10). Use it when the customer asks to see products or is ready to order. Prices come from the catalog, never from you.',
            parameters: {
              type: 'object',
              properties: {
                productIds: {
                  type: 'array',
                  description: 'productIds from search_products (1-10).',
                  items: { type: 'string' },
                },
                text: { type: 'string', description: 'One short line shown with the cards.' },
              },
              required: ['productIds'],
            },
          },
        });
      }

      tools.push({
        type: 'function',
        function: {
          name: 'escalate_to_human',
          description:
            'Transfer to human agent. Use IMMEDIATELY after collecting info a human agent requested via [AGENT FEEDBACK], or if customer demands a human, or if the customer is extremely angry, frustrated, or you detect ANGRY_CUSTOMER intent. NEVER escalate because the customer asked for rate/price/quote/cost — answer with search_products basePrice instead. NEVER escalate because language was classified as other/unknown — keep helping in English or the last known language instead.',
          parameters: {
            type: 'object',
            properties: {
              reason: { type: 'string', description: 'Reason for escalation.' },
            },
            required: ['reason'],
          },
        },
      });

      tools.push({
        type: 'function',
        function: {
          name: 'park_for_later',
          description:
            'Park the lead for future nurture ONLY when the customer is deferring the DEAL (stop selling/qualifying now; contact later). Examples: "don\'t sell now, call in 2 months", "not buying now". NEVER use when the customer simply answers a timeline/when/delivery question with "2 months" — that is update_lead_info + continue. NEVER use for short delays (minutes/hours/tomorrow) — use schedule_followup for that instead, it does NOT stop the active sales conversation. Sets nurturing/parked, moves to Future stage if configured, schedules follow-up.',
          parameters: {
            type: 'object',
            properties: {
              resumeAt: {
                type: 'string',
                description:
                  'When to follow up — ISO date or free text from customer (e.g. "2 months", "after Diwali", "2026-09-01").',
              },
              reason: {
                type: 'string',
                description: 'Short reason / customer quote proving they deferred the deal (not just a timeline field answer).',
              },
            },
            required: ['reason'],
          },
        },
      });

      tools.push({
        type: 'function',
        function: {
          name: 'schedule_followup',
          description:
            'Schedule a follow-up at a SPECIFIC near-term time the customer explicitly asked for — "kal batata hu", "call me at 5pm", "remind me next Monday", "I\'ll confirm tomorrow". Does NOT stop the active sales conversation, does NOT clear goals, does NOT change stage — the qualification/closing flow continues normally. NEVER use this for the customer deferring the deal itself (that is park_for_later) and NEVER call it just because a timeline/delivery-date FIELD was answered (that is update_lead_info). Only call it when the customer is telling YOU when THEY will next engage.',
          parameters: {
            type: 'object',
            properties: {
              whenText: {
                type: 'string',
                description:
                  'When to follow up, in the customer\'s own words or a short paraphrase (e.g. "tomorrow", "kal", "in 2 hours", "next Monday"). Free text, not a computed date — the server resolves it.',
              },
              reason: {
                type: 'string',
                description: 'Short reason / what the customer said, for context on the scheduled follow-up.',
              },
            },
            required: ['whenText', 'reason'],
          },
        },
      });

      tools.push({
        type: 'function',
        function: {
          name: 'schedule_task',
          description:
            'Put a future-dated WORK ITEM on the calendar for a human to do — "send a quote by Friday", "site visit Tuesday", "call back once stock is confirmed". Use when something needs to be DONE, not just when the customer wants to talk again (that is schedule_followup — a customer naming a time to reconnect is NOT a task). NEVER use for the customer themselves deferring the deal (that is park_for_later).',
          parameters: {
            type: 'object',
            properties: {
              whenText: {
                type: 'string',
                description:
                  'When the work is due, in free text (e.g. "Friday", "next Tuesday", "in 3 days"). Free text, not a computed date — the server resolves it.',
              },
              title: {
                type: 'string',
                description: 'Short title for the task, e.g. "Send quote for 500 units".',
              },
              description: {
                type: 'string',
                description: 'Optional extra detail/context for whoever picks up the task.',
              },
            },
            required: ['whenText', 'title'],
          },
        },
      });

      // Collect mode (vendor / supplier): only the non-sales tools stay, plus the offering recorder.
      if (isCollectMode) {
        const kept = tools.filter((t) => collectModeAllowsTool(t.function.name));
        tools.length = 0;
        tools.push(...kept, RECORD_VENDOR_OFFERING_TOOL as AITool);
      } else if (isSupportMode) {
        // Support mode: no product, price, offer, follow-up or PI tools.
        const kept = tools.filter((t) => supportModeAllowsTool(t.function.name));
        tools.length = 0;
        tools.push(...kept);
      }

      let maxLoops = 5;
      const accumulatedMessages: string[] = [];
      const accumulatedImages: any[] = [];
      const accumulatedDocuments: any[] = [];
      /** At most one marketing-library item per reply; sent outside the product media caps. */
      let sharedMarketing: MarketingMaterialCandidate | null = null;
      /** Product images from search_products this turn — used if the LLM leaves images empty. */
      let searchProductImages: any[] = [];
      /** Media of every search_products call this turn (a reply may name a hit of an earlier search). */
      const allSearchProductImages: any[] = [];
      // Application / on-model… photos offered by search_products this turn (url → caption, AI-made).
      const kindPhotoMeta = new Map<string, { aiGenerated: boolean; caption: string }>();
      let kindPhotoLimit = 0;
      let searchProductsMatchMode: string | null = null;
      // The catalog guard is for orgs that sell products. An org with no catalog (e.g. a software
      // seller) got "CATALOG GUARD: call search_products" pushed on every "can't confirm" answer,
      // which derailed replies to plain questions. Looked up once, only when the guard would fire.
      let orgHasCatalogCache: boolean | null = null;
      const orgHasCatalog = async (): Promise<boolean> => {
        if (orgHasCatalogCache === null) {
          const [row] = await this.db.db
            .select({ id: productsTable.id })
            .from(productsTable)
            .where(and(eq(productsTable.organizationId, event.organizationId), isNull(productsTable.deletedAt)))
            .limit(1);
          orgHasCatalogCache = !!row;
        }
        return orgHasCatalogCache;
      };
      const toolsCalled: string[] = [];
      const turnExtractionAttempts: Record<string, any>[] = [];
      let lastOutboundMessage = '';
      /**
       * §10x structural fix (see ai-orchestration-redesign/06-current-state-and-resume-guide.md):
       * gemini.provider.ts only sets `responseMimeType: 'application/json'` when `tools` is absent
       * from the request (some Gemini models reject the combination) — so whenever `tools` IS
       * present, getting the model to emit both a functionCall AND the required "message" JSON in
       * the same turn relies entirely on prompt instructions, which it doesn't reliably follow (root
       * cause of §10u's Bug 1: the model silently calling a tool with no accompanying message,
       * burning the retry budget). When a tool-call turn produces no message, the *next* call in this
       * loop is made with toolChoice 'none' — the model has the tool's result already in
       * `chatMessages` and cannot call another tool. Roadmap R1: the SAME tools are still sent so
       * the cached prefix (tools → static system) stays byte-identical; ClaudeProvider adds
       * tool_choice {type:'none'} + the JSON instruction after the cache break, GeminiProvider
       * drops the tools from the request (no cached-content path on that round) so its API-level
       * JSON mode applies. §10u's stronger retry prompt stays as a defense in depth for the (rarer)
       * case where a tool call happens on the very first message before this flag can apply.
       */
      let forceTextOnlyNextCall = false;
      let cacheCreateRounds = 0;
      let cacheReadRounds = 0;

      // product-discovery #1–4 (Settings → Product sharing). Already-sent media is loaded lazily.
      let sentMediaCache: Set<string> | null = null;
      const loadSentMedia = async (): Promise<Set<string>> => {
        if (!productSharing.skipAlreadySent) return new Set<string>();
        if (!sentMediaCache) {
          sentMediaCache = await this.productsService
            .recentlySentMediaUrls(event.conversationId, productSharing.resendAfterDays)
            .catch(() => new Set<string>());
        }
        return sentMediaCache;
      };
      let showAgainRequested = false;

      // A vendor's photos / PDFs / links show what THEY sell: into the vendor library and catalogue
      // intake (deduped by content hash / source), never photo-matched. Text asks for a re-profile.
      if (isVendorContact && this.vendorsService && customerBurst.length > 0) {
        await this.vendorsService
          .ensureProfileForLead(event.organizationId, lead.id, {})
          .catch((err: any) =>
            this.logger.warn(`[AiAgentService] Vendor profile ensure failed for ${lead.id}: ${err?.message || err}`),
          );
        if (this.vendorMedia) {
          for (const m of customerBurst) {
            if (m.senderType !== 'customer' || m.isInternal) continue;
            const meta = (m.metadata || {}) as Record<string, unknown>;
            await this.vendorMedia
              .ingestInboundMessage(event.organizationId, {
                leadId: lead.id,
                conversationId: event.conversationId,
                messageId: m.id,
                mediaType: typeof meta.mediaType === 'string' ? meta.mediaType : null,
                mimeType: typeof meta.mimeType === 'string' ? meta.mimeType : null,
                storageKey: typeof meta.storageKey === 'string' ? meta.storageKey : null,
                url: typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null,
                fileName: typeof meta.fileName === 'string' ? meta.fileName : null,
                text: m.content || null,
                at: m.createdAt ?? undefined,
              })
              .catch((err: any) =>
                this.logger.warn(`[AiAgentService] Vendor media ingest failed for ${m.id}: ${err?.message || err}`),
              );
          }
        }
      }

      // Pre-match customer photos so image-only turns still get catalog hits
      // even if the model forgets to call search_products.
      let photoPrematchHit = false;
      if (inboundCustomerImages.length > 0 && !isPassiveMode && !noStockPhotos) {
        try {
          const photoLookup = await this.productsService.aiLookup(
            event.organizationId,
            event.conversationId,
            '',
            '',
            '',
            cumulativePreferredProductIds,
            [],
            inboundCustomerImages,
          );
          if (photoLookup.items.length > 0) {
            searchProductsMatchMode = photoLookup.matchMode || 'similar';
            // Different products first: two lots of the same product ("Similar White - Block 754"
            // and "- Block 682") should not fill every slot while other matching products exist.
            const photoPicks = preferDistinctProducts(photoLookup.items).slice(
              0,
              productSharing.productsPerReply,
            );
            // Already-sent media is dropped at the final cap, like every other reply.
            searchProductImages = buildProductMedia(photoPicks, productSharing);
            const preview = photoPicks.map((p: any, idx: number) => ({
              rank: p.matchRank ?? idx + 1,
              matchDistance:
                typeof p.matchDistance === 'number'
                  ? Number(p.matchDistance.toFixed(4))
                  : undefined,
              id: p.id,
              name: p.name,
              ...(exportBuyer
                ? (() => {
                    const v = toExportPrice(p.basePrice, exportBuyer, p.currency);
                    return v === null
                      ? { basePrice: 'Price on Request' }
                      : { basePrice: v.toFixed(2), price: formatExportPrice(v, exportBuyer) };
                  })()
                : { basePrice: p.basePrice }),
              images: (p.images || []).slice(0, productSharing.maxPhotosPerProduct),
              videos: productSharing.sendVideos
                ? (p.videos || []).slice(0, productSharing.maxVideosPerProduct)
                : [],
            }));
            chatMessages.push({
              role: 'system',
              content: `[CUSTOMER PHOTO CATALOG MATCH]\nmatchMode=${photoLookup.matchMode}\nvisualQuery=${photoLookup.resolvedQuery}\nproducts=${JSON.stringify(preview)}\nCRITICAL: products[] is sorted best→worst visual match (rank 1 = closest). Present in that order. Share at most ${productSharing.productsPerReply} options. Attach up to ${productSharing.maxPhotosPerProduct} photo(s)${productSharing.sendVideos ? ` and ${productSharing.maxVideosPerProduct} video(s)` : ''} per product from its images/videos. Do not invent other stock.`,
            });
            toolsCalled.push('search_products_photo_prematch');
            photoPrematchHit = true;
            this.logger.log(
              `[AiAgentService] Photo pre-match ${preview.length} products for ${event.conversationId}`,
            );
          }
        } catch (err: any) {
          this.logger.warn(
            `[AiAgentService] Photo pre-match failed: ${err?.message || err}`,
          );
        }
      }
      // The customer-photo rule once per turn, and only when the pre-match did not already put the
      // catalog matches in front of the model (static rule 9d covers the rest).
      if (inboundCustomerImages.length > 0 && !noStockPhotos && !isPassiveMode && !photoPrematchHit) {
        systemPrompt += `\n[CUSTOMER SENT PRODUCT PHOTO] ${inboundCustomerImages.length} photo(s) this turn${isImageOnlyCustomerContent(event.content) ? ' (image-only message)' : ''} — rule 9d applies: call search_products now (empty query OK).\n`;
      }

      while (maxLoops > 0) {
        if (signal.aborted) {
          this.logger.log(
            `Aborted loop execution for conversation ${event.conversationId} since a new message arrived`,
          );
          return;
        }
        maxLoops--;

        this.logger.debug(
          `[AI-LOOP] Loop iteration. tools length: ${tools.length}`,
        );
        this.logger.debug(`[AI-LOOP] SYSTEM PROMPT:\n${systemPrompt}`);

        const forceJson = true;

        // Consume the flag for this call only — see its declaration for the full rationale. The
        // tools stay in the request (cache prefix); the provider turns tool use off for this round.
        const toolChoiceForThisCall: 'none' | undefined = forceTextOnlyNextCall ? 'none' : undefined;
        if (forceTextOnlyNextCall) {
          this.logger.log(
            `[AI-LOOP] Forcing a text-only (tool_choice none), JSON-enforced call for ${event.conversationId} — previous call had a tool result pending with no message.`,
          );
        }
        forceTextOnlyNextCall = false;

        const genericResponse = await this.aiCore.generateText(
          event.organizationId,
          'general_chat',
          chatMessages,
          systemPrompt,
          false,
          'high',
          tools,
          forceJson,
          undefined,
          toolChoiceForThisCall,
        );
        // R1 KPIs (turn diagnostics): how often a round wrote a new prompt cache vs read one.
        if ((genericResponse.usage?.cacheCreatedTokens ?? 0) > 0) cacheCreateRounds++;
        if ((genericResponse.usage?.cachedTokens ?? 0) > 0) cacheReadRounds++;

        // Always capture the text if it exists
        let hasRealMessage = false;
        if (genericResponse.text) {
          const normalized = normalizeAiReplyText(genericResponse.text);
          if (normalized.recovered) {
            this.logger.warn(
              `[AI-LOOP] Recovered dual-format / nested JSON reply for conversation ${event.conversationId}`,
            );
          }

          if (
            normalized.resolvedObjections &&
            normalized.resolvedObjections.length > 0
          ) {
            leadState.objections = (leadState.objections || []).filter(
              (obj: string) => !normalized.resolvedObjections.includes(obj),
            );
          }

          if (normalized.message && normalized.message.trim() !== '') {
            const msgStr = normalized.message.trim();
            genericResponse.text = msgStr;
            hasRealMessage = true;
            accumulatedMessages.push(msgStr);
            lastOutboundMessage = msgStr;
          } else if (normalized.message === '') {
            // Explicit empty message from structured reply
            genericResponse.text = '';
          }

          if (normalized.images.length > 0) {
            accumulatedImages.push(...normalized.images);
          }
          if (normalized.documents.length > 0) {
            accumulatedDocuments.push(...normalized.documents);
          }
        }

        if (genericResponse.toolCalls && genericResponse.toolCalls.length > 0) {
          chatMessages.push({
            role: 'assistant',
            content: genericResponse.text || '',
            tool_calls: genericResponse.toolCalls,
          });

          for (const tc of genericResponse.toolCalls) {
            let toolName = tc.function.name;
            toolsCalled.push(toolName);
            // Chat brain v3 P1: ledger tool_call (name + argument size only; written while the ledger is on).
            void appendLedgerEvent(this.db.db, ledgerToolCall(event.organizationId, lead?.id, tc));

            let parsedArgs: any;
            try {
              parsedArgs = JSON.parse(tc.function.arguments);
            } catch {
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify({ error: 'Invalid tool arguments' }),
                tool_call_id: tc.id,
              });
              continue;
            }

            // The old save_lead_memory -> update_lead_info redirect (when the LLM's chosen key
            // matched a live goal schema field) is removed — both tools write to the same
            // lead_states.facts store now (see update-lead-info.handler.ts / save-lead-memory.handler.ts),
            // so which one the LLM picked no longer matters for where the data lands.

            if (toolName === 'update_lead_info') {
              // AI orchestration redesign — Act-loop extraction, tool 6 of 7 (see
              // orchestration-v2/tool-handlers/update-lead-info.handler.ts for the full design
              // rationale). Replaces ~240 lines of inline Goal Engine re-planning (dynamic
              // extraction-schema rediscovery, mid-loop systemPrompt/tools rebuild, per-field retry
              // tracking) — all of that is deliberately not replicated here.
              //
              // Saves to lead_states.facts under the org's Lead Fields keys; every reader resolves
              // facts + older stores through the same dictionary (lead-fields-dictionary/).
              const updateResult = await executeUpdateLeadInfo(
                {
                  db: this.db,
                  stageProgression: this.stageProgression,
                  logger: this.logger,
                },
                {
                  organizationId: event.organizationId,
                  leadId: lead.id,
                  requiredFields,
                  index: leadFieldIndex,
                },
                tc.function.arguments,
              );
              // §10ba: name / phone / email / company the AI just saved also fill the lead record —
              // only placeholders / empty columns, never a value a person set.
              if (updateResult.success && Object.keys(updateResult.saved).length) {
                await this.syncLeadRecordFromSavedInfo(event.organizationId, lead, updateResult.saved).catch(
                  (err: any) =>
                    this.logger.warn(`[LeadProfile] Lead record sync failed for ${lead.id}: ${err?.message || err}`),
                );
              }
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  updateResult.success
                    ? {
                        success: true,
                        message:
                          'Lead info updated. CRITICAL: You have ALREADY greeted the user in your previous message. Your next message MUST ONLY contain the NEW question. DO NOT say "Hello", "Hi", or "How can I help you" again. Start DIRECTLY with the specific question.',
                      }
                    : { error: updateResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (toolName === 'draft_product_enquiry') {
              // Extracted to orchestration-v2/tool-handlers/draft-product-enquiry.handler.ts
              // (AI orchestration redesign, Phase 4 — see ai-orchestration-redesign/
              // 05-act-loop-extraction-plan.md). Mechanical extraction: behavior unchanged, including
              // that a throw from buildReferencePhotos itself (not the upsert call) is intentionally
              // NOT caught here, matching the original inline code.
              const referencePhotos = buildReferencePhotos(inboundCustomerImages);
              const enquiryResult = await executeDraftProductEnquiry(
                { leadEnquiries: this.leadEnquiries },
                event.organizationId,
                lead.id,
                (parsedArgs || {}) as Record<string, unknown>,
                referencePhotos,
              );
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  enquiryResult.success
                    ? { success: true, message: enquiryResult.message }
                    : { error: enquiryResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (toolName === 'record_vendor_offering') {
              // Collect mode only (vendor / supplier) — writes vendor_profiles + vendor_offerings,
              // never the buyer facts (material / city roles).
              const vendorResult = await executeRecordVendorOffering(
                { vendors: this.vendorsService, logger: this.logger },
                {
                  organizationId: event.organizationId,
                  leadId: lead.id,
                  inboundMedia: inboundCustomerImages,
                },
                tc.function.arguments,
              );
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  vendorResult.success
                    ? { success: true, message: vendorResult.message }
                    : { error: vendorResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (toolName === 'save_lead_memory') {
              // AI orchestration redesign — Act-loop extraction, tool 7 of 7 (see
              // orchestration-v2/tool-handlers/save-lead-memory.handler.ts). Writes lead_states.facts,
              // a known fact under its Lead Fields key.
              const memoryResult = await executeSaveLeadMemory(
                { db: this.db },
                { leadId: lead.id, index: leadFieldIndex },
                tc.function.arguments,
              );
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  memoryResult.success
                    ? { success: true, message: memoryResult.message }
                    : { error: memoryResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'search_products') {
              // Extracted to orchestration-v2/tool-handlers/search-products.handler.ts (AI
              // orchestration redesign, Phase 4 — see ai-orchestration-redesign/
              // 05-act-loop-extraction-plan.md). Mechanical extraction: behavior unchanged. The
              // handler only WRITES searchProductImages/searchProductsMatchMode (never reads them
              // mid-computation), so it returns the new values for this loop-level state instead of
              // mutating a closure — same pattern as leadState in park_for_later, applied here to
              // plain variables instead of an object.
              // Lead profile as of now (facts saved earlier in this turn included), in the org's Lead Fields.
              const [{ facts: currentFacts } = { facts: undefined }] = await this.db.db
                .select({ facts: leadStates.facts })
                .from(leadStates)
                .where(eq(leadStates.leadId, lead.id))
                .limit(1);
              const currentProfile = buildLeadProfile({
                facts: currentFacts as Record<string, unknown> | undefined,
                extractedData: leadState.extractedData,
                customerData: lead.customerData as Record<string, unknown>,
                record: lead,
                index: leadFieldIndex,
              });
              const searchResult = await executeSearchProducts(
                { productsService: this.productsService, logger: this.logger },
                {
                  organizationId: event.organizationId,
                  conversationId: event.conversationId,
                  preferredProductIds: cumulativePreferredProductIds,
                  inboundCustomerImages,
                  currentSearchProductImages: searchProductImages,
                  photoPrematchCalledThisTurn: toolsCalled.includes(
                    'search_products_photo_prematch',
                  ),
                  profile: currentProfile,
                  exportPricing: exportBuyer,
                },
                tc.function.arguments,
                leadState,
              );

              if (searchResult.success) {
                if (searchResult.searchProductImages !== undefined) {
                  searchProductImages = searchResult.searchProductImages;
                  allSearchProductImages.push(...searchResult.searchProductImages);
                }
                searchProductsMatchMode = searchResult.searchProductsMatchMode;
                if (searchResult.showAgain) showAgainRequested = true;
                for (const kp of searchResult.kindPhotos) {
                  kindPhotoMeta.set(kp.url, { aiGenerated: kp.aiGenerated, caption: kp.caption });
                }
                if (searchResult.kindPhotoSettings) {
                  kindPhotoLimit = searchResult.kindPhotoSettings.maxPhotosPerReply;
                }
              }

              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(searchResult.toolResultContent),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'share_marketing_material') {
              const picked = pickChosenMaterial(
                marketingCandidates,
                parsedArgs?.materialId,
              );
              if (picked && !sharedMarketing) sharedMarketing = picked;
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  picked
                    ? {
                        success: true,
                        attached: sharedMarketing?.name,
                        note: 'The file is sent right after your message. Write a short line that introduces it; never paste links or ids.',
                      }
                    : { error: 'Unknown materialId — nothing attached.' },
                ),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'draft_proforma') {
              const piResult = await executeDraftProforma(
                { proformas: this.proformas, tasks: this.escalationTasks },
                {
                  organizationId: event.organizationId,
                  leadId: lead.id,
                  conversationId: event.conversationId,
                  assignedUserId: lead.assignedUserId,
                  leadName: lead.name,
                },
                tc.function.arguments,
              );
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  piResult.success ? { success: true, message: piResult.message } : { error: piResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'send_catalog_products') {
              const cardsResult = await executeSendCatalogProducts(
                { commerce: this.whatsappCommerce },
                { organizationId: event.organizationId, conversationId: event.conversationId },
                tc.function.arguments,
              );
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  cardsResult.success ? { success: true, message: cardsResult.message } : { error: cardsResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'park_for_later') {
              // Extracted to orchestration-v2/tool-handlers/park-for-later.handler.ts (AI
              // orchestration redesign, Phase 4 — see ai-orchestration-redesign/
              // 05-act-loop-extraction-plan.md). Mechanical extraction: behavior unchanged.
              const parkResult = await executeParkForLater(
                { dispatcher: this.dispatcher },
                {
                  organizationId: event.organizationId,
                  leadId: lead.id,
                },
                tc.function.arguments,
                leadState,
              );
              if (!parkResult.success) {
                this.logger.warn(
                  `Failed to execute park_for_later: ${parkResult.error}`,
                );
              }
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  parkResult.success
                    ? { success: true, message: parkResult.message }
                    : { success: false, error: parkResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'schedule_followup') {
              // AI orchestration redesign — new tool, not an extraction (see
              // orchestration-v2/tool-handlers/schedule-followup.handler.ts's file header and
              // ai-orchestration-redesign/06-current-state-and-resume-guide.md §10b).
              const scheduleResult = await executeScheduleFollowup(
                { followups: this.followupsService },
                {
                  organizationId: event.organizationId,
                  leadId: lead.id,
                  conversationId: event.conversationId,
                },
                tc.function.arguments,
              );
              if (!scheduleResult.success) {
                this.logger.warn(
                  `Failed to execute schedule_followup: ${scheduleResult.error}`,
                );
              }
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  scheduleResult.success
                    ? { success: true, message: scheduleResult.message }
                    : { success: false, error: scheduleResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'schedule_task') {
              // AI orchestration redesign §10j — see
              // orchestration-v2/tool-handlers/schedule-task.handler.ts's file header.
              const taskResult = await executeScheduleTask(
                { tasks: this.escalationTasks },
                {
                  organizationId: event.organizationId,
                  leadId: lead.id,
                  conversationId: event.conversationId,
                  assignedUserId: lead.assignedUserId,
                },
                tc.function.arguments,
              );
              if (!taskResult.success) {
                this.logger.warn(
                  `Failed to execute schedule_task: ${taskResult.error}`,
                );
              }
              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(
                  taskResult.success
                    ? { success: true, message: taskResult.message }
                    : { success: false, error: taskResult.error },
                ),
                tool_call_id: tc.id,
              });
            } else if (tc.function.name === 'escalate_to_human') {
              // Extracted to orchestration-v2/tool-handlers/escalate-to-human.handler.ts (AI
              // orchestration redesign, Phase 4 — see ai-orchestration-redesign/
              // 05-act-loop-extraction-plan.md). Mechanical extraction: behavior unchanged, including
              // the `break` after a successful escalation (signaled via shouldBreakLoop, applied below)
              // and every early-block/arbiter/holding-message/pause side effect and their ordering.
              const searchedThisTurn =
                toolsCalled.includes('search_products') ||
                toolsCalled.includes('search_products_photo_prematch') ||
                searchProductsMatchMode != null;

              const escalateResult = await executeEscalateToHuman(
                {
                  gateSoftEscalationWithArbiter: (params) =>
                    this.gateSoftEscalationWithArbiter(params),
                  sendEscalationHoldingMessage: (params) =>
                    this.sendEscalationHoldingMessage(params),
                  inboxService: this.inboxService,
                  logger: this.logger,
                  onHandoffFailed: ({ conversationId, reason, error }) =>
                    this.recordHandoffFailed(event.organizationId, conversationId, reason, error),
                },
                {
                  organizationId: event.organizationId,
                  conversationId: event.conversationId,
                  providerInstanceId: sendProviderInstanceId,
                  leadId: lead.id,
                  leadName: lead.name,
                  messageAnalysisIntent: messageAnalysis?.intent,
                  messageAnalysis,
                  recentMessages,
                  isPlayground,
                  suppressOutboundToCustomer,
                  eventContent: event.content,
                  searchedThisTurn,
                  toolsCalled,
                },
                tc.function.arguments,
                leadState,
              );

              chatMessages.push({
                role: 'tool',
                name: tc.function.name,
                content: JSON.stringify(escalateResult.toolResultContent),
                tool_call_id: tc.id,
              });

              if (escalateResult.outcome === 'escalated') {
                if (escalateResult.holdingText) {
                  hasRealMessage = true;
                  accumulatedMessages.push(escalateResult.holdingText);
                }
                break;
              }
              if (escalateResult.outcome === 'escalation_failed') {
                // R6: the pause failed twice — nobody owns the chat. The model answers itself this
                // round (no callback promise; Validate checks the draft for one below), and the next
                // customer turn retries the pause before anything else.
                handoffUnconfirmed = true;
                const rc = (leadState.runtimeContext ||= {}) as Record<string, unknown>;
                const prior = readPendingHandoffRetry(rc);
                rc[PENDING_HANDOFF_RETRY_KEY] = {
                  reason: escalateResult.reason,
                  at: new Date().toISOString(),
                  attempts: (prior?.attempts ?? 0) + 1,
                };
                chatMessages.push({ role: 'system', content: HANDOFF_UNCONFIRMED_SYSTEM_NOTE });
              }
            }
          }
          // Chat brain v3 P1: ledger tool_result per call of this round (ok / error, read from its tool message).
          for (const tc of genericResponse.toolCalls) void appendLedgerEvent(this.db.db, ledgerToolResult(event.organizationId, lead?.id, tc, chatMessages));

          // Catalog denial without verified search → strip bad reply and force search.
          const denialReply = accumulatedMessages[accumulatedMessages.length - 1];
          if (
            shouldForceCatalogSearchRetry({
              replyMessage: denialReply,
              searchProductsCalled:
                toolsCalled.includes('search_products') ||
                toolsCalled.includes('search_products_photo_prematch') ||
                searchProductsMatchMode != null,
              matchMode: searchProductsMatchMode,
            }) &&
            maxLoops > 0 &&
            (await orgHasCatalog())
          ) {
            this.logger.warn(
              `[AiAgentService] Catalog guard: denial without verified search for ${event.conversationId}. Forcing search_products retry.`,
            );
            accumulatedMessages.pop();
            if (accumulatedMessages.length === 0) {
              lastOutboundMessage = '';
            } else {
              lastOutboundMessage =
                accumulatedMessages[accumulatedMessages.length - 1];
            }
            hasRealMessage = accumulatedMessages.length > 0;
            chatMessages.push({
              role: 'system',
              content: CATALOG_SEARCH_REQUIRED_RETRY_PROMPT,
              name: 'retry_prompt',
            });
            continue;
          }

          // CRITICAL CIRCUIT BREAKER:
          // If the AI has generated ANY message in this turn that asks a question (contains '?'),
          // we MUST break immediately. The user needs to answer the question before we proceed.
          const askedQuestion = accumulatedMessages.some((msg) =>
            msg.includes('?'),
          );

          if (askedQuestion) {
            this.logger.log(
              `[AI-LOOP] Circuit Breaker: AI asked a question. Breaking loop to wait for user answer.`,
            );
            break;
          }

          // HARD LIMIT CIRCUIT BREAKER:
          // Prevent cyclic graphs from generating 3-4 messages all at once.
          // At most, an AI should say "Got it." (Msg 1) and "Next question" (Msg 2).
          if (accumulatedMessages.length >= 2) {
            this.logger.log(
              `[AI-LOOP] Circuit Breaker: Generated 2 messages. Breaking to prevent runaway cyclic output.`,
            );
            break;
          }

          if (hasRealMessage) {
            // We already have a reply for the customer — done.
            break;
          } else {
            // No message was generated.
            // The AI is silently calling tools without generating text for the user.
            // A search_products call this turn is the common real-world case (§10u): an empty/
            // similar result leaves the model unsure what to do, so it tends to re-call
            // search_products instead of answering — burning the retry budget until it gives up
            // and escalates rather than presenting what it already found. Point it at the result
            // it already has instead of the generic prompt.
            const searchedThisFailedTurn =
              toolsCalled.includes('search_products') &&
              searchProductsMatchMode != null;
            this.logger.warn(
              `[AI-LOOP] AI called tool but generated no message. Forcing retry.${searchedThisFailedTurn ? ' (search_products already returned a result this turn)' : ''}`,
            );
            chatMessages.push({
              role: 'system',
              content: searchedThisFailedTurn
                ? SEARCH_RESULT_MESSAGE_REQUIRED_RETRY_PROMPT
                : 'You called a tool but did not output a message to the user. You MUST output a valid JSON response with a "message" field containing your reply or question to the user. Do not output an empty message.',
              name: 'retry_prompt',
            });
            // §10x structural fix: a tool already ran and its result is already in chatMessages —
            // the next call cannot need ANOTHER tool to answer this, so drop `tools` entirely and
            // let the API-level JSON mode do the enforcing instead of just the prompt above.
            forceTextOnlyNextCall = true;
            continue;
          }
        } else {
          if (!hasRealMessage) {
            this.logger.warn(
              `[AI-LOOP] Normal goal returned empty message. Forcing retry.`,
            );
            chatMessages.push({
              role: 'system',
              content:
                'You must provide a valid JSON response with a "message" field containing the question to ask the user. Do not output an empty message. Try again.',
              name: 'retry_prompt',
            });
            continue;
          }

          const denialReplyNoTools =
            accumulatedMessages[accumulatedMessages.length - 1];
          if (
            shouldForceCatalogSearchRetry({
              replyMessage: denialReplyNoTools,
              searchProductsCalled:
                toolsCalled.includes('search_products') ||
                toolsCalled.includes('search_products_photo_prematch') ||
                searchProductsMatchMode != null,
              matchMode: searchProductsMatchMode,
            }) &&
            maxLoops > 0 &&
            (await orgHasCatalog())
          ) {
            this.logger.warn(
              `[AiAgentService] Catalog guard: denial without search (no tools) for ${event.conversationId}. Forcing search_products retry.`,
            );
            accumulatedMessages.pop();
            lastOutboundMessage =
              accumulatedMessages[accumulatedMessages.length - 1] || '';
            hasRealMessage = accumulatedMessages.length > 0;
            chatMessages.push({
              role: 'system',
              content: CATALOG_SEARCH_REQUIRED_RETRY_PROMPT,
              name: 'retry_prompt',
            });
            continue;
          }

          break;
        }
      }

      // A new customer message may have arrived while we were generating the
      // final reply. If so, bail out BEFORE persisting state or sending: the
      // newer invocation already loaded the lead state, so saving here would
      // overwrite it with a stale snapshot and we'd send a reply to a message
      // the customer has already followed up on (double-reply / stale reply).
      if (signal.aborted) {
        this.logger.log(
          `[AiAgentService] Skipping save+send for conversation ${event.conversationId}: aborted by a newer message.`,
        );
        return;
      }
      // Same case when the newer message's own turn has not started yet (it waits out the
      // aggregation delay): drop this draft so the burst gets ONE reply, from that turn.
      const turnReadUntil = newestCustomerMessageAt(recentMessages);
      const staleVerdict: StaleDraftVerdict =
        !isPlayground && !suppressOutboundToCustomer
          ? await this.staleDraftVerdictForTurn(event, turnReadUntil)
          : 'send';
      if (staleVerdict === 'drop') {
        return;
      }

      // Photo demand safety net: if customer sent product photos this turn and
      // the model forgot draft_product_enquiry, still create a needs_review row
      // with those photos linked (never auto-source).
      if (
        productEnquiriesOn &&
        inboundCustomerImages.length > 0 &&
        !toolsCalled.includes('draft_product_enquiry')
      ) {
        const referencePhotos = buildReferencePhotos(inboundCustomerImages);
        await this.leadEnquiries.upsertAiDraftsFromExtraction(
          event.organizationId,
          lead.id,
          {
            requestedName: isImageOnlyCustomerContent(event.content)
              ? 'Photo enquiry'
              : (event.content || 'Photo enquiry').slice(0, 200),
            notes: 'Auto-drafted from customer product photo',
          },
          { referencePhotos },
        );
        this.logger.log(
          `[AiAgentService] Auto-drafted photo enquiry for lead ${lead.id} (${referencePhotos.length} photo(s))`,
        );
      }

      // Save final lead state
      await this.runtimeStateService.saveLeadState(lead.id, leadState);

      if (!suppressOutboundToCustomer && accumulatedMessages.length > 0) {
        let finalCombinedMessage = stripJsonStructureLeakFromMessage(
          accumulatedMessages.join('\n\n'),
        );

        // AI orchestration redesign — Validate step (Understand → Retrieve → Act → Validate, see
        // orchestration-v2/validate-reply-structure.util.ts and validate.service.ts file headers,
        // ai-orchestration-redesign/02-plan.md §1 step 4). Cheap deterministic check first, then an
        // LLM-judged behavior-rule compliance check — only if the reply is structurally sound, so an
        // obviously-broken draft never even reaches the second model call. On failure: suppress the
        // draft (never send it), pause AI, send a generic holding message, and open a human task with
        // the draft attached — same "escalate, never guess" shape as the rest of this session's
        // handoff triggers, reusing EscalationTaskService's pipeline.
        const relevantRulesForValidate = this.filterRelevantRules(
          behaviorRules,
          messageAnalysis,
          event.content,
        );
        // Collect mode: Validate judges the draft against the core rules and the type's own script,
        // not the sales rules (prod: a buyer rule "Location Maps Gated" blocked a correct vendor reply).
        const relevantRulesForValidatePayload = isCollectMode
          ? [
              ...alwaysOnRules
                .filter((r: any) => r.isCoreRule)
                .map((r: any) => ({ ruleName: r.ruleName, content: r.content })),
              buildCollectModeValidationRule({
                typeLabel: segmentRow?.label || 'Vendor / Supplier',
                script: segmentRow?.toneGuidance,
              }),
            ]
          : isSupportMode
            ? [
                ...alwaysOnRules
                  .filter((r: any) => r.isCoreRule)
                  .map((r: any) => ({ ruleName: r.ruleName, content: r.content })),
                buildSupportModeValidationRule({ script: advancedPrompt }),
              ]
          : relevantRulesForValidate.map(
              (r: any) => ({ ruleName: r.ruleName, content: r.content, priority: r.priority ?? null }),
            );
        // Same name resolution as the prompt's [CUSTOMER METADATA] "Name:" line, so Validate judges
        // name-omission claims against what the model actually knew (§10ae).
        const validateContext = {
          customerName: personNameForExtractionSeed(
            leadState?.extractedData?.contact_name ||
              leadState?.extractedData?.customer_name ||
              lead?.name,
          ),
          authorizedFacts: isCollectMode
            ? segmentRow?.toneGuidance || null
            : isSupportMode
              ? advancedPrompt || null
            : activeOfferBlock || null,
          knownContext: knownContextBlock || null,
          customerCountry: customerCountryLine || null,
          // The judge knows the customer type: a rule for another type does not apply here.
          customerType: segmentRow
            ? {
                label: segmentRow.label,
                mode: isCollectMode ? ('collect' as const) : isSupportMode ? ('support' as const) : ('sell' as const),
                provisional: segmentProvisional,
              }
            : null,
        };

        const structureCheck = validateReplyStructure(finalCombinedMessage);
        let validateFailureReason: string | null = structureCheck.valid
          ? null
          : structureCheck.reason || 'Failed structural validation';

        let blockingVerdict: {
          evidence?: string | null;
          fix?: string | null;
          violatedRule?: string | null;
          reason?: string | null;
        } | null = null;
        // A deterministic guard (structure, invented price, internal-note or vendor-phone leak) or
        // the LLM rule judge can stop the reply. A stopped draft gets one guided rewrite; if that
        // does not land the reply is held and a person takes over — a judge-flagged draft is never
        // sent as written (validate-gate.util.ts). R6 enforce sales guards keep their own
        // sentence-removal path below.
        let validateRuleBlock = false;
        // The rule judge could not give a verdict (provider error / timeout): hold, no rewrite.
        let validateJudgeUnavailable = false;
        let ruleJudgeSkipped = false;
        let validateSaysAutoReply = false;
        let validateSaysNoReply = false;
        let validateOutcome: ValidateOutcome = validateFailureReason ? 'blocked' : 'passed';
        // §10ao: every ₹ figure must come from somewhere real — the prompt (rules, offer, product
        // data), tool results, or the conversation. Checked in code before the LLM judge (which
        // passed an invented "₹7,000 transport cost"); a hit skips the judge call entirely.
        const moneySources = {
          // Internal notes are not a source a price may be quoted from (e.g. a margin floor).
          prompt: internalContextBlock ? systemPrompt.replace(internalContextBlock, '') : systemPrompt,
          // Tool results, plus the customer-photo catalog match, which is injected as a system
          // message (not a tool message) — its product rates are real database prices.
          tools: JSON.stringify(
            chatMessages.filter(
              (m: any) =>
                m.role === 'tool' ||
                (m.role === 'system' &&
                  String(m.content || '').startsWith('[CUSTOMER PHOTO CATALOG MATCH]')),
            ),
          ),
          conversation: [
            ...chatMessages.filter((m: any) => m.role === 'user' || m.role === 'assistant').map((m: any) => String(m.content || '')),
            event.content,
          ].join('\n'),
        };
        const ungroundedMoney = structureCheck.valid
          ? findUngroundedMoneyFigures(finalCombinedMessage, moneySources, exportBuyer?.currency)
          : [];
        // R6 deterministic sales guards: price floor (shadow by default), binding phrase, identity.
        // Every hit is an ai_mistakes row (kind guard); only an "enforce" hit drives the rewrite.
        const salesGuardSettings = resolveSalesGuardSettings(
          (orgRow?.settings as { aiSettings?: Record<string, unknown> } | null)?.aiSettings,
        );
        const salesGuardInput = {
          customerMessage: event.content,
          customerText: [
            ...chatMessages.filter((m: any) => m.role === 'user').map((m: any) => String(m.content || '')),
            event.content,
          ].join('\n'),
          promptText: moneySources.prompt,
          toolContents: chatMessages
            .filter((m: any) => m.role === 'tool')
            .map((m: any) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? null))),
          activeOfferText: activeOfferBlock,
          agentName,
          companyName: globalContext.businessProfile.companyName || 'our company',
          settings: salesGuardSettings,
        };
        const salesGuardHits: SalesGuardHit[] = structureCheck.valid
          ? runSalesGuards({ ...salesGuardInput, reply: finalCombinedMessage })
          : [];
        for (const hit of salesGuardHits) {
          void recordAiMistake(
            this.db.db,
            guardMistakeInput({
              organizationId: event.organizationId,
              conversationId: event.conversationId,
              turnStartedAt: new Date(turnStartedAt),
              hit,
              draft: finalCombinedMessage,
              customerMessage: event.content,
            }),
          );
        }
        const salesGuardBlock = salesGuardHits.find((h) => h.mode === 'enforce') || null;
        // R6: on a turn whose handoff is not confirmed, "team aapko call karegi" is a promise nobody
        // owns. Code check, no model; handled like an enforce guard (one rewrite, then the sentence
        // is dropped — never a handoff, which is exactly what just failed).
        const callbackPromise =
          handoffUnconfirmed && structureCheck.valid ? findCallbackPromise(finalCombinedMessage) : null;
        const callbackPromiseBlock = callbackPromise
          ? {
              evidence: callbackPromise,
              reason: `Promises a callback ("${callbackPromise}") while the handoff is not confirmed — nobody owns this chat yet`,
              fix: 'Remove the callback promise. Answer the customer yourself; if a person is needed, share the team phone number from the business profile and invite them to call or WhatsApp it.',
            }
          : null;
        if (callbackPromiseBlock) {
          void recordAiMistake(this.db.db, {
            organizationId: event.organizationId,
            conversationId: event.conversationId,
            kind: 'guard',
            clusterKey: 'guard:handoff-failed',
            description: callbackPromiseBlock.reason,
            evidence: callbackPromise!,
            source: 'validate_block',
            status: 'open',
            dedupeKey: `guard:callback-promise:${event.conversationId}:${Math.floor(Date.now() / 60_000)}`,
            metadata: { draft: finalCombinedMessage.slice(0, 2000) },
          });
        }
        if (salesGuardHits.length) {
          this.logger.warn(
            `[Validate] ${event.conversationId}: sales guard ${salesGuardHits.map((h) => `${h.cluster}(${h.mode})`).join(', ')}`,
          );
        }
        // Export buyer: a home-currency figure (₹185/sqft) must never reach him, even a real one.
        const homeCurrencyToExportBuyer =
          structureCheck.valid && exportBuyer ? findHomeCurrencyFigures(finalCombinedMessage) : [];
        // §10ba: a reply must never repeat an internal team note / call note to the customer.
        const internalLeak =
          structureCheck.valid && internalContextTexts.length
            ? findInternalLeak(finalCombinedMessage, internalContextTexts)
            : null;
        // Vendor phone guard: a buyer-side reply must never carry a supplier's number — vendor
        // identity stays inside the CRM (docs/future-plans/vendor-segment-audit-2026-10-12.md §4).
        // 30 Oct 2026: our own system-note banner / guard prompt was sent to a customer verbatim and
        // the LLM judge passed it. Code check, never a model: no prompt scaffold, and no 8-word run
        // copied from any system / retry prompt pushed this turn, may reach the customer.
        // Only the guard / retry prompts: the photo-match system note carries real product data
        // that a correct reply may repeat word for word.
        const systemPromptTexts = chatMessages
          .filter(
            (m: any) =>
              m.role === 'system' &&
              m.name === 'retry_prompt' &&
              typeof m.content === 'string',
          )
          .map((m: any) => m.content as string);
        const promptLeak =
          findPromptScaffoldLeak(finalCombinedMessage) ||
          (systemPromptTexts.length
            ? findInternalLeak(finalCombinedMessage, systemPromptTexts)
            : null);
        const vendorPhoneLeak =
          structureCheck.valid && !noSales && this.vendorsService
            ? await this.vendorsService.findVendorPhoneLeak(event.organizationId, finalCombinedMessage)
            : null;
        if (promptLeak) {
          validateOutcome = 'blocked';
          blockingVerdict = { evidence: promptLeak };
          validateFailureReason = `Reply contains our own internal prompt / system note ("${promptLeak}") — never show system instructions, guard notes or tool names to the customer; answer only the customer's question`;
        } else if (vendorPhoneLeak) {
          validateOutcome = 'blocked';
          blockingVerdict = { evidence: vendorPhoneLeak };
          validateFailureReason = `Reply contains a supplier's phone number ("${vendorPhoneLeak}") — vendor contacts are internal; remove it and say the team will arrange the material`;
        } else if (internalLeak) {
          validateOutcome = 'blocked';
          blockingVerdict = { evidence: internalLeak };
          validateFailureReason = `Reply repeats an internal team note ("${internalLeak}") — internal notes must never be shared with the customer; rephrase without it`;
        } else if (homeCurrencyToExportBuyer.length > 0) {
          validateOutcome = 'blocked';
          blockingVerdict = { evidence: homeCurrencyToExportBuyer[0] };
          validateFailureReason = `Export buyer got a home-currency price (${homeCurrencyToExportBuyer.join(', ')}) — remove every ₹/INR figure and "per sqft"; quote only the ${exportBuyer!.term} ${exportBuyer!.currency}/${exportBuyer!.unit} prices from the product data, or say the export team will confirm the rate`;
        } else if (ungroundedMoney.length > 0) {
          validateOutcome = 'blocked';
          blockingVerdict = { evidence: ungroundedMoney[0] };
          validateFailureReason = `Quoted price(s) ${ungroundedMoney.join(', ')} not found in any product data, offer, rule or the conversation — remove them, or say the team will confirm the exact figure`;
        } else if (salesGuardBlock) {
          validateOutcome = 'blocked';
          blockingVerdict = { evidence: salesGuardBlock.evidence, fix: salesGuardBlock.fix, reason: salesGuardBlock.reason };
          validateFailureReason = salesGuardBlock.reason;
        } else if (callbackPromiseBlock) {
          validateOutcome = 'blocked';
          blockingVerdict = { ...callbackPromiseBlock };
          validateFailureReason = callbackPromiseBlock.reason;
        } else if (
          structureCheck.valid &&
          !shouldRunRuleJudge({
            reply: finalCombinedMessage,
            customerMessage: event.content,
            isCollectMode: noSales,
          })
        ) {
          // Short conversational reply with no figure, link or price / delivery / contact word:
          // the rules were in the reply prompt and the code guards above passed — no judge call.
          ruleJudgeSkipped = true;
        } else if (structureCheck.valid) {
          const ruleCheck = await this.validateService.validateReply(
            event.organizationId,
            finalCombinedMessage,
            event.content,
            relevantRulesForValidatePayload,
            { ...validateContext, moneyFiguresVerified: true },
          );
          if (ruleCheck.judgeError) {
            // Fail closed on the live path: an unchecked reply is not sent (validate-gate.util.ts).
            validateOutcome = 'blocked';
            validateJudgeUnavailable = true;
            validateFailureReason = judgeUnavailableReason(ruleCheck.judgeError);
          } else if (!ruleCheck.compliant) {
            validateOutcome = 'blocked';
            blockingVerdict = ruleCheck;
            // Judge the reason text only — the rule's own name may say "auto-reply" too.
            const verdictText = (ruleCheck.reason || '')
              .split(ruleCheck.violatedRule || '\u0000')
              .join(' ');
            validateSaysAutoReply = AUTO_REPLY_VERDICT.test(verdictText);
            validateSaysNoReply = validateSaysNoReplyNeeded(verdictText, event.content);
            validateRuleBlock = true;
            validateFailureReason = ruleCheck.reason
              ? `Violated rule "${ruleCheck.violatedRule || 'unknown'}": ${ruleCheck.reason}`
              : `Violated rule "${ruleCheck.violatedRule || 'unknown'}"`;
          }
        }

        // Audit R6 (owner, 11 Nov 2026): a wrong customer name or a rate that disagrees with one we
        // already gave blocks the draft. It gets the one guided retry below, told the mistake and the
        // right fact; Validate runs on the retry and any blocking flag on it hands the chat to a
        // person (reply-consistency.util.ts, validate-gate.util.ts).
        const earlierAssistantReplies = chatMessages
          .filter((m: any) => m.role === 'assistant' && typeof m.content === 'string')
          .map((m: any) => m.content as string);
        const consistencyHold = (reply: string) =>
          this.findReplyConsistencyHold({
            organizationId: event.organizationId,
            conversationId: event.conversationId,
            reply,
            leadName: lead?.name ?? null,
            customerText: salesGuardInput.customerText,
            ownNames: [agentName, globalContext.businessProfile.companyName],
            earlierReplies: earlierAssistantReplies,
          });
        let validateHardHold: Awaited<ReturnType<typeof consistencyHold>> = null;
        if (structureCheck.valid) {
          validateHardHold = await consistencyHold(finalCombinedMessage);
          if (validateHardHold) {
            validateOutcome = 'blocked';
            validateRuleBlock = false;
            validateJudgeUnavailable = false;
            blockingVerdict = {
              evidence: validateHardHold.evidence,
              reason: validateHardHold.reason,
              fix: validateHardHold.fix,
              violatedRule: validateHardHold.tag === 'wrong_name' ? 'Wrong customer name' : 'Rate conflict',
            };
            validateFailureReason = validateHardHold.reason;
          }
        }
        /** The retry's text when a check rejected it: the person sees both drafts. */
        let validateRetryDraft: string | null = null;

        // The customer's own bot wrote (Validate's verdict says so, or the text matches the
        // auto-reply patterns): stay silent — no corrected reply, no holding message, no task.
        if (
          validateFailureReason &&
          (validateSaysAutoReply || looksLikeAutoReply(event.content))
        ) {
          this.logger.log(
            `[Validate] ${event.conversationId}: customer's message is their bot's auto-reply — no reply, no task`,
          );
          await this.markUnansweredCustomerMessagesAutoReply(event.conversationId);
          return;
        }

        // A person's "Ok thanks" / 👍 that Validate says needs no reply: stay silent too, but it
        // is a real customer message, so it is not flagged as an auto-reply.
        if (validateFailureReason && validateSaysNoReply) {
          this.logger.log(
            `[Validate] ${event.conversationId}: customer's message needs no reply — no reply, no pause, no task`,
          );
          return;
        }

        // One corrective regeneration attempt before escalating (§10u) — see
        // attemptValidateCorrectiveRegeneration's own header for the full rationale. If it does not
        // land (error, timeout, empty, rejected by a code check) the reply is not sent as written
        // (validate-gate.util.ts): a rule-judge / code-guard block is held for a person below; an
        // R6 enforce guard goes to its sentence-removal path.
        let validateCorrectionRejected: string | null = null;
        // The draft as written, before any correction — for the AI mistake log.
        const draftBeforeValidate = finalCombinedMessage;
        if (validateFailureReason && !validateJudgeUnavailable) {
          const blockedDraft = finalCombinedMessage;
          const violationReason = validateFailureReason;
          const correction = await correctOrHold({
            regenerate: () =>
              this.attemptValidateCorrectiveRegeneration({
                organizationId: event.organizationId,
                systemPrompt,
                customerMessage: event.content,
                draftReply: blockedDraft,
                violationReason,
                fix: blockingVerdict?.fix ?? null,
                conversation: correctionConversation(recentMessages),
              }),
            checkCorrection: async (corrected) => {
              // §10aa: the correction has no tools/catalog data, so any number it adds is invented.
              const introducedNumbers = findIntroducedNumbers(corrected, [
                blockedDraft,
                event.content,
                activeOfferBlock,
                // A rate conflict's retry may use the rate this chat already gave.
                validateHardHold?.allowedText ?? '',
              ]);
              if (introducedNumbers.length > 0) {
                return `Correction introduced numbers not in the draft: ${introducedNumbers.join(', ')}`;
              }
              // §10an: the correction is checked deterministically only — no second LLM judge
              // call. It was prompted to fix exactly the named violation; the dangerous failure
              // modes (broken structure, invented figures) are code-checked here.
              const correctedStructureCheck = validateReplyStructure(corrected);
              if (!correctedStructureCheck.valid) {
                return `Correction failed structural validation: ${correctedStructureCheck.reason || 'invalid'}`;
              }
              if (!correctionAddressesVerdict(blockingVerdict, blockedDraft, corrected)) {
                return 'Correction did not change the blocked text';
              }
              const correctedMoney = findUngroundedMoneyFigures(corrected, moneySources, exportBuyer?.currency);
              if (correctedMoney.length > 0) {
                return `Correction quoted price(s) not in any source: ${correctedMoney.join(', ')}`;
              }
              if (runSalesGuards({ ...salesGuardInput, reply: corrected }).some((h) => h.mode === 'enforce')) {
                return 'Correction still trips an enforce sales guard';
              }
              if (handoffUnconfirmed && findCallbackPromise(corrected)) {
                return 'Correction still promises a callback';
              }
              if (exportBuyer && findHomeCurrencyFigures(corrected).length > 0) {
                return 'Correction gave an export buyer a home-currency price';
              }
              if (
                findInternalLeak(corrected, internalContextTexts) ||
                findPromptScaffoldLeak(corrected) ||
                (systemPromptTexts.length && findInternalLeak(corrected, systemPromptTexts))
              ) {
                return 'Correction repeats an internal note or system prompt';
              }
              // The same mistake again, or the other one (wrong name / conflicting rate): hand off.
              const retryHold = await consistencyHold(corrected);
              if (retryHold) {
                validateHardHold = retryHold;
                return `Retry still blocked: ${retryHold.reason}`;
              }
              return null;
            },
          });
          if (correction.kind === 'corrected') {
            this.logger.log(
              `[Validate] Corrective regeneration accepted for ${event.conversationId}`,
            );
            finalCombinedMessage = correction.message;
            validateOutcome = 'corrected';
            validateFailureReason = null;
            if (validateHardHold) {
              this.logger.log(`[Validate] ${event.conversationId}: ${validateHardHold.tag} fixed on retry`);
              validateHardHold = null;
            }
          } else {
            validateCorrectionRejected = correction.correctionRejected;
            validateRetryDraft = correction.retryDraft ?? null;
            if (validateHardHold) validateFailureReason = `${validateFailureReason} | ${correction.correctionRejected}`;
            this.logger.warn(
              `[Validate] Corrective regeneration did not land for ${event.conversationId}: ${validateCorrectionRejected}`,
            );
          }
        }

        // R6: an enforce sales guard (or the callback-promise check) drives one rewrite, never a
        // handoff. When the rewrite did not land, the reply goes out without the flagged sentence;
        // when nothing sensible is left, the draft goes out as in shadow mode — the guard row is
        // already on the AI mistakes list either way.
        let validateSoftFlagReason: string | null = null;
        const codeGuardBlock = salesGuardBlock || callbackPromiseBlock;
        if (validateFailureReason && codeGuardBlock && validateFailureReason === codeGuardBlock.reason) {
          const flagged = [
            ...salesGuardHits.filter((h) => h.mode === 'enforce').map((h) => h.evidence),
            callbackPromise,
          ];
          const trimmed = removeFlaggedSentences(finalCombinedMessage, flagged);
          const trimmedOk =
            !!trimmed &&
            validateReplyStructure(trimmed).valid &&
            !runSalesGuards({ ...salesGuardInput, reply: trimmed }).some((h) => h.mode === 'enforce') &&
            !(handoffUnconfirmed && findCallbackPromise(trimmed));
          if (trimmedOk) {
            this.logger.warn(
              `[Validate] ${event.conversationId}: guard rewrite did not land (${validateFailureReason}) — flagged sentence removed, reply sent`,
            );
            finalCombinedMessage = trimmed!;
            validateOutcome = 'guard_sentence_removed';
          } else {
            this.logger.warn(
              `[Validate] ${event.conversationId}: guard rewrite did not land (${validateFailureReason}) — draft sent as in shadow mode`,
            );
            validateOutcome = 'sent_despite_guard';
          }
          validateSoftFlagReason = validateFailureReason;
          validateFailureReason = null;
        }

        // A rule-judge flag whose rewrite did not land (or a judge error) is NOT sent: it falls
        // through to the hold + handoff below. Before 3 Nov 2026 the draft was sent here as
        // `sent_despite_rule_flag` (25 bad replies in 7 days) — validate-gate.util.ts.
        const validateHoldTag: ValidateHoldTag = validateHardHold
          ? validateHardHold.tag
          : validateJudgeUnavailable
            ? 'validator_unavailable'
            : 'validator_blocked';
        if (validateFailureReason && (validateRuleBlock || validateJudgeUnavailable || validateHardHold)) {
          this.logger.warn(
            `[Validate] ${event.conversationId}: ${validateHoldTag} (${validateFailureReason}) — reply held, handed to a person`,
          );
        }

        const validateMistake = validateMistakeInput({
          organizationId: event.organizationId,
          conversationId: event.conversationId,
          turnStartedAt: new Date(turnStartedAt),
          outcome: validateOutcome,
          violatedRule: blockingVerdict?.violatedRule,
          reason: validateFailureReason || validateSoftFlagReason || blockingVerdict?.reason,
          // Both attempts: the blocked draft, then the retry (sent when outcome = corrected).
          draft:
            validateOutcome === 'corrected' && finalCombinedMessage !== draftBeforeValidate
              ? `${draftBeforeValidate}\n[Retry, sent] ${finalCombinedMessage}`
              : validateRetryDraft
                ? `${draftBeforeValidate}\n[Retry, held] ${validateRetryDraft}`
                : draftBeforeValidate,
          customerMessage: event.content,
        });
        // A judge outage is not an AI mistake: the hold + task already cover it.
        if (validateMistake && !validateJudgeUnavailable) {
          void recordAiMistake(this.db.db, validateMistake);
        }

        const promptSplit = splitCacheablePrompt(systemPrompt);
        const pipeline = buildTurnDiagnostics({
          startedAt: turnStartedAt,
          promptStaticChars: promptSplit?.staticPart.length,
          promptDynamicChars: promptSplit?.dynamicPart.length,
          toolsHash: stableToolsHash(tools),
          cacheCreateRounds,
          cacheReadRounds,
          analysis: messageAnalysis,
          languageSource,
          stage: requiredFieldsStageRows[0]?.name ?? null,
          stageInstructions: requiredFieldsStageRows[0]?.aiInstructions ?? null,
          customerType: segmentRow ?? null,
          skippedRules: rulesSkippedForType,
          activeOffer,
          alwaysOnRuleCount: alwaysOnRules.length,
          turnRules: turnOnlyRules.map((r: any) => r.ruleName),
          fieldsToCollect: stillNeededFields.map((f) => f.key),
          llmRounds: 5 - maxLoops,
          toolsCalled,
          searchMatchMode: searchProductsMatchMode,
          extractionAttempts: turnExtractionAttempts,
          validate: {
            outcome: validateOutcome,
            reason:
              validateOutcome === 'passed'
                ? null
                : validateFailureReason || validateSoftFlagReason || blockingVerdict?.evidence || null,
            moneyFlagged: ungroundedMoney,
            correctionRejected: validateCorrectionRejected,
            ruleJudgeSkipped,
            guards: salesGuardHits.map((h) => `${h.cluster}:${h.mode}`),
          },
        });

        if (validateFailureReason) {
          this.logger.warn(
            `[Validate] Blocked reply for ${event.conversationId}: ${validateFailureReason}`,
          );
          const escalationReason = validateHoldReason(validateHoldTag, validateFailureReason);
          // R6: pause first, promise after (pause-before-handoff.util.ts).
          const paused = await this.pauseBeforeHandoff({
            organizationId: event.organizationId,
            conversationId: event.conversationId,
            reason: escalationReason,
            leadState,
            options: { escalationCategory: 'validate_flagged' },
          });
          if (paused) {
            await this.sendEscalationHoldingMessage({
              organizationId: event.organizationId,
              conversationId: event.conversationId,
              providerInstanceId: sendProviderInstanceId,
              escalationReason,
              lead: { name: lead.name, id: lead.id },
              leadState,
              decisionTrace: {
                intent: messageAnalysis.intent,
                intentConfidence: messageAnalysis.intentConfidence,
                toolsCalled,
                validateBlockedReason: validateFailureReason,
                validateBlockedDraft: finalCombinedMessage,
                validateHoldTag,
                ...(validateCorrectionRejected ? { validateCorrectionRejected } : {}),
                ...(validateRetryDraft ? { validateRetryDraft } : {}),
                pipeline,
              },
            });
          }
          try {
            await this.escalationTasks.onReplyFlaggedByValidate({
              organizationId: event.organizationId,
              leadId: lead.id,
              conversationId: event.conversationId,
              assignedUserId: lead.assignedUserId,
              leadName: lead.name,
              draftReply: validateRetryDraft
                ? `First draft:\n${finalCombinedMessage}\n\nRetry:\n${validateRetryDraft}`
                : finalCombinedMessage,
              reason: `[${validateHoldTag}] ${validateFailureReason}`,
            });
          } catch (err: any) {
            this.logger.warn(
              `Failed to open Validate-flagged task for ${event.conversationId}: ${err?.message || err}`,
            );
          }
          return;
        }

        // LLM often describes products but leaves images:[]. Backfill only for
        // real exact/similar hits — never onto a "no photo found" denial.
        if (
          shouldAutoAttachSearchImages({
            matchMode: searchProductsMatchMode,
            replyMessage: finalCombinedMessage,
            searchImageCount: searchProductImages.length,
            alreadyHasImages: accumulatedImages.length > 0,
          })
        ) {
          // Attach the photos of the product the reply names ("Spain White (Block 10/1039)"),
          // not simply the first search hit (that sent a Pyramid photo under a Spain White line).
          const named = pickMediaNamedInReply(finalCombinedMessage, [
            ...searchProductImages,
            ...allSearchProductImages,
          ]);
          const toAttach = named.length > 0 ? named : searchProductImages;
          accumulatedImages.push(...toAttach);
          this.logger.warn(
            `[AI] Auto-attached ${toAttach.length} product image(s) after search_products (${searchProductsMatchMode}${named.length > 0 ? ', named in reply' : ''}) for ${event.conversationId}`,
          );
        }

        // Model attached a product's photo but not its video → add the video (if videos are on).
        if (productSharing.sendVideos && accumulatedImages.length > 0) {
          const captions = new Set(
            accumulatedImages.map((m: any) => String(m?.caption || '').trim().toLowerCase()),
          );
          const urls = new Set(accumulatedImages.map((m: any) => String(m?.url || '').trim()));
          for (const m of [...searchProductImages, ...allSearchProductImages] as any[]) {
            const url = String(m?.url || '').trim();
            const cap = String(m?.caption || '').trim().toLowerCase();
            if (url && cap && isVideoUrl(url) && captions.has(cap) && !urls.has(url)) {
              accumulatedImages.push(m);
            }
          }
        }
        // Drop media this chat already received (unless the customer asked to see it again).
        const sentMedia = showAgainRequested ? new Set<string>() : await loadSentMedia();
        const unsent = accumulatedImages.filter((m: any) => !wasSent(sentMedia, String(m?.url || '')));
        const isKindPhoto = (m: any) => kindPhotoMeta.has(String(m?.url || '').trim());
        // Vendor / supplier: no product media of ours, whatever the model or a search attached.
        const outboundImages = noStockPhotos
          ? []
          : capOutboundProductMedia(
              unsent.filter((m: any) => !isKindPhoto(m)),
              productSharing,
            );
        // Application photos have their own cap and always carry our caption (AI-made label included).
        const kindSeen = new Set<string>();
        for (const m of noStockPhotos ? [] : unsent.filter(isKindPhoto)) {
          const url = String(m.url).trim();
          if (kindSeen.has(url) || kindSeen.size >= kindPhotoLimit) continue;
          kindSeen.add(url);
          outboundImages.push({ url, caption: kindPhotoMeta.get(url)!.caption });
        }
        // Export buyer: no home-currency price in any photo caption ("Black Granite - ₹185/sqft").
        if (exportBuyer) {
          for (const m of outboundImages) {
            if (typeof m.caption === 'string' && findHomeCurrencyFigures(m.caption).length > 0) {
              const clean = stripHomeCurrencyFromCaption(m.caption);
              if (clean) m.caption = clean;
              else delete m.caption;
            }
          }
        }
        const marketingShared = noStockPhotos ? null : (sharedMarketing as MarketingMaterialCandidate | null);
        if (marketingShared) {
          outboundImages.push({
            url: marketingShared.url,
            ...(marketingShared.storageKey ? { key: marketingShared.storageKey } : {}),
            caption: marketingCaption(marketingShared),
          } as any);
        }
        // Instagram / Messenger without a phone: make sure the reply asks for their WhatsApp number.
        finalCombinedMessage = withSocialPhoneAsk({
          reply: finalCombinedMessage,
          phoneMissing: customerPhoneForPrompt === SOCIAL_PHONE_MISSING,
          language: replyLanguage,
          previousOutbound: recentMessages
            .filter((m) => m.senderType !== 'customer' && !m.isInternal)
            .map((m) => historyLineText(m)),
        });
        const messageContent = JSON.stringify({
          message: finalCombinedMessage,
          images: outboundImages,
          documents: accumulatedDocuments,
        });

        await this.inboxService.sendMessage(
          event.organizationId,
          'system_agent',
          event.conversationId,
          messageContent,
          {
            decisionTrace: {
              intent: messageAnalysis.intent,
              intentConfidence: messageAnalysis.intentConfidence,
              rulesUsed: this.filterRelevantRules(
                behaviorRules,
                messageAnalysis,
                event.content,
              ).map((r) => r.ruleName),
              toolsCalled,
              pipeline,
              ...(marketingShared
                ? {
                    marketingMaterial: {
                      id: marketingShared.id,
                      name: marketingShared.name,
                      mediaType: marketingShared.mediaType,
                    },
                  }
                : {}),
            },
            playgroundLeadStateSnapshot: JSON.parse(JSON.stringify(leadState)),
            // Product names of the photos sent with this reply (jsonb only; the inbox ignores it).
            // historyLineText reads these first, so a later caption edit cannot change the chat the
            // model sees.
            sentProductNames: sentPhotoNames(outboundImages),
            // Team-late backup reply on an Extract Only number: the outbound worker's passive /
            // paused kill-switches let this one message through (inbox.service allowWhilePaused).
            ...(event.allowPassiveSend ? { isTeamLateBackup: true } : {}),
          },
          sendProviderInstanceId,
        );
        void this.redis.del(staleReplyDropKey(event.conversationId)).catch(() => undefined);
        if (staleVerdict === 'send_then_follow_up' && turnReadUntil) {
          void this.queueUnansweredAfterStaleReply(event, turnReadUntil);
        }
        // R2 zero-LLM post-send checks: a price ask answered without a catalogue search, and a
        // reply in the wrong script. Signals only (needs_review); never block or cost a call.
        const priceAsk = isPriceAskText(event.content) || isPriceAskIntent(messageAnalysis.intent);
        const postSendChecks = [
          noToolUseMistakeInput({
            organizationId: event.organizationId,
            conversationId: event.conversationId,
            turnStartedAt: new Date(turnStartedAt),
            priceAsk,
            toolsCalled,
            // Follow-up price turns after a search a turn or two earlier are not a missed call.
            searchedRecently:
              priceAsk && !toolsCalled.some((t) => (CATALOGUE_SEARCH_TOOLS as readonly string[]).includes(t))
                ? await this.catalogueSearchedRecently(event.conversationId, turnStartedAt)
                : false,
            customerMessage: event.content,
            reply: finalCombinedMessage,
          }),
          scriptMismatchMistakeInput({
            organizationId: event.organizationId,
            conversationId: event.conversationId,
            turnStartedAt: new Date(turnStartedAt),
            language: replyLanguage,
            reply: finalCombinedMessage,
            customerMessage: event.content,
          }),
        ];
        for (const check of postSendChecks) {
          if (check) void recordAiMistake(this.db.db, check);
        }
        if (marketingShared) {
          void this.marketingMaterials
            ?.recordSent(event.organizationId, [marketingShared.id])
            .catch(() => undefined);
        }

        void this.followupLifecycle
          .ensureLeadHasFollowup(
            event.organizationId,
            lead.id,
            event.conversationId,
          )
          .catch((err: any) =>
            this.logger.warn(
              `Followup coverage kickoff failed after AI reply: ${err.message}`,
            ),
          );
      }
    } catch (e: any) {
      this.logger.error('Error in handleAggregatedMessages', e.stack);

      if (signal.aborted) {
        this.logger.log(
          `[AiAgentService] Skipping API failure recovery for ${event.conversationId}: processing aborted.`,
        );
        return;
      }

      if (e?.name === 'AiSpendCapExceededError') {
        // Deliberate org-wide pause, not a transient provider outage — retrying won't help until
        // the cap is manually cleared from AI Orchestration → Cost Controls, so skip straight to
        // the same quiet provider-wait handoff used for real outages instead of scheduling a
        // pointless retry against a cap that isn't going anywhere.
        try {
          await this.handleApiFailureHandoff(event, handoffCtx);
        } catch (handoffErr: any) {
          this.logger.error(
            `Spend-cap handoff failed for ${event.conversationId}: ${handoffErr.message}`,
            handoffErr.stack,
          );
        }
        return;
      }

      if (!isRecoverableAiProviderFailure(e)) {
        return;
      }

      const retryScheduled = await this.scheduleApiFailureRetry(event);
      if (retryScheduled) {
        skipCancelRetriesOnExit = true;
        return;
      }

      try {
        await this.handleApiFailureHandoff(event, handoffCtx);
      } catch (handoffErr: any) {
        this.logger.error(
          `API failure handoff failed for ${event.conversationId}: ${handoffErr.message}`,
          handoffErr.stack,
        );
      }
    } finally {
      try {
        const currentLock = await this.redis.getClient().get(lockKey);
        if (currentLock === lockValue) {
          await this.redis.getClient().del(lockKey);
        }
      } catch (err: any) {
        this.logger.error(
          `[AiAgentService] Failed to release processing lock for conversation ${event.conversationId}: ${err.message}`,
        );
      }

      if (!skipCancelRetriesOnExit) {
        await this.cancelPendingApiRetries(event.conversationId);
      }
      if (this.activeControllers.get(event.conversationId) === controller) {
        this.activeControllers.delete(event.conversationId);
      }
    }
  }
}

/** Product name without the lot / block part: "Similar White (Alaska Granite - Block 754)" -> "similar white". */
export function productBaseName(name: unknown): string {
  return textOf(name || '')
    .replace(/\(.*$/, '')
    .replace(/\b(block|lot)\b.*$/i, '')
    .trim()
    .toLowerCase();
}

/** Keeps the ranking, but puts the best lot of each distinct product first and repeats after. */
export function preferDistinctProducts<T extends { name?: unknown }>(items: T[]): T[] {
  const seen = new Set<string>();
  const first: T[] = [];
  const rest: T[] = [];
  for (const it of items) {
    const key = productBaseName(it.name);
    if (key && seen.has(key)) rest.push(it);
    else {
      if (key) seen.add(key);
      first.push(it);
    }
  }
  return [...first, ...rest];
}
