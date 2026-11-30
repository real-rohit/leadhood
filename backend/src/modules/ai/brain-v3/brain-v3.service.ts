import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  brainV3Turns,
  businessProfiles,
  conversations,
  leads,
  leadStages,
  leadStates,
  messages,
  nurtureSegments,
  segmentPlaybooks,
} from '../../../core/database/schema/index.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import { loadOrgInternalPhones } from '../../leads/utils/org-internal-phones.loader.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { FollowupsService } from '../../followups/followups.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { LeadFieldsService } from '../../leads/lead-fields/lead-fields.service.js';
import { StageProgressionService } from '../../leads/stage-progression.service.js';
import { buildLeadProfile } from '../../leads/utils/lead-profile.util.js';
import { LedgerService } from '../../ledger/ledger.service.js';
import { MarketingMaterialsService } from '../../marketing-materials/marketing-materials.service.js';
import {
  buildMarketingAliasBlock,
  marketingCaption,
  type MarketingMaterialCandidate,
} from '../../marketing-materials/marketing-materials.util.js';
import { isExportPhone } from '../../products/export-price.util.js';
import { VendorsService } from '../../vendors/vendors.service.js';
import { VendorMediaService } from '../../vendors/vendor-media.service.js';
import {
  buildProductMedia,
  capOutboundProductMedia,
  wasSent,
} from '../../products/product-share.util.js';
import { ProductsService } from '../../products/products.service.js';
import { ProformaService } from '../../documents/proforma.service.js';
import { WhatsappCommerceService } from '../../commerce/whatsapp-commerce.service.js';
import {
  firstVendorLabel,
  isVendorCustomerType,
} from '../../vendors/vendor-guard.js';
import { AiCoreService } from '../services/ai-core.service.js';
import {
  aiCallContext,
  currentAiCallContext,
} from '../services/ai-call-context.js';
import { resolveRequiredFields } from '../services/orchestration-v2/resolve-required-fields.util.js';
import { resolvedFieldsToJsonSchema } from '../services/orchestration-v2/resolved-fields-to-json-schema.util.js';
import { customerTypeModeForLeadRow } from '../services/segment-playbooks/customer-type-mode.query.js';
import { textCallCostUsd } from '../utils/ai-call-cost.util.js';
import { sentPhotoNames } from '../utils/history-line.util.js';
import { buildConversation } from './brain-v3-conversation.util.js';
import { decideBrainV3, resolveBrainV3Flag } from './brain-v3-flag.util.js';
import {
  BrainLoopError,
  runBrainLoop,
  type BrainLoopResult,
} from './brain-v3-loop.js';
import { buildBrainPrompt, estimateTokens } from './brain-v3-prompt.util.js';
import { BrainV3ToolRunner } from './brain-v3-tool-runner.js';
import {
  agentVersionIdOf,
  BrainV3Ports,
  lookupNotStocked,
  notStockedBlock,
} from './brain-v3-integrations.js';
import { resolveUnitSettings } from '../../products/units/length-units.util.js';
import { BrainV3RateRequestService } from './rate-request.service.js';
import {
  decideTurnHandover,
  rateRequestsOf,
  resolveRateSettings,
} from './rate-request.util.js';
import { buildBrainTools, leadFieldsBlock } from './brain-v3-tools.js';
import {
  decideTurnKind,
  exportBuyerBlock,
  SELL_MODE,
  supportModeBlock,
  vendorModeBlock,
  type BrainTurnMode,
} from './brain-v3-turn-mode.util.js';
import { oldAiFallbackOn } from './brain-v3-fallback.util.js';
import { brainConfigFromSettings } from './default-providers.js';
import {
  APPLICABLE_PLAYBOOK,
  BRAIN_CONFIG_PROVIDER,
  BRAIN_POLICY_GATE,
  CUSTOMER_FILE_PROVIDER,
  type ApplicablePlaybook,
  type BrainConfig,
  type BrainConfigProvider,
  type BrainV3FlagSettings,
  type CustomerFileProvider,
  type PolicyGate,
} from './contracts.js';

/** What the reply path hands over at the hook (all of it already loaded there). */
export interface BrainV3TurnContext {
  event: {
    organizationId: string;
    conversationId: string;
    content?: string | null;
    channel?: string | null;
    isSystemResume?: boolean;
    isClosingContinuation?: boolean;
    isProcessContinuation?: boolean;
  };
  lead: Record<string, any>;
  leadState: any;
  conversation: { customerPhone?: string | null; labels?: unknown } | null;
  isPlayground: boolean;
  suppressOutboundToCustomer: boolean;
  sendProviderInstanceId?: string;
  handoffUnconfirmed: boolean;
  inboundCustomerImages: any[];
  signal?: AbortSignal;
  /** Read the chat only up to this time (sandbox / replays: the reply already sent is not shown). */
  historyUntil?: Date;
}

export interface BrainV3TurnDecision {
  /** true: v3 answered this turn (live); the old path must not reply. */
  handled: boolean;
  mode: 'off' | 'shadow' | 'live';
  reason?: string;
}

const MAX_ROWS = 1500;

/**
 * Chat brain v3 (P4): one model loop per customer turn on Claude Sonnet 5.5 for orgs where the
 * `chatBrainV3` module is on and the owner picked shadow or live (Settings → AI). See README.md.
 *
 * - off      → nothing happens (one cached settings read); the old path runs as before.
 * - shadow   → the v3 draft is made in the background and saved in brain_v3_turns, never sent;
 *              write tools are recorded, not run. The old path sends the real reply.
 * - live     → v3 sends the reply; any failure returns handled=false so the old path answers.
 */
@Injectable()
export class BrainV3Service {
  private readonly logger = new Logger(BrainV3Service.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly aiCore: AiCoreService,
    @Inject(BRAIN_CONFIG_PROVIDER)
    private readonly configProvider: BrainConfigProvider,
    @Inject(CUSTOMER_FILE_PROVIDER)
    private readonly customerFiles: CustomerFileProvider,
    @Inject(BRAIN_POLICY_GATE) private readonly gate: PolicyGate,
    @Inject(APPLICABLE_PLAYBOOK) private readonly playbook: ApplicablePlaybook,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
    @Inject(forwardRef(() => ProductsService))
    private readonly products: ProductsService,
    @Inject(forwardRef(() => ProformaService))
    private readonly proformas: ProformaService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly tasks: EscalationTaskService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followups: FollowupsService,
    @Inject(forwardRef(() => StageProgressionService))
    private readonly stageProgression: StageProgressionService,
    private readonly commerce: WhatsappCommerceService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional()
    @Inject(forwardRef(() => MarketingMaterialsService))
    private readonly marketing?: MarketingMaterialsService,
    @Optional() private readonly ledger?: LedgerService,
    @Optional() private readonly ports?: BrainV3Ports,
    @Optional() private readonly rateRequests?: BrainV3RateRequestService,
    @Optional()
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors?: VendorsService,
    @Optional()
    @Inject(forwardRef(() => VendorMediaService))
    private readonly vendorMedia?: VendorMediaService,
  ) {}

  /**
   * The hook. Flag off or not in the rollout → returns at once (no write, no model call). Never
   * throws: any failure counts as "not handled".
   */
  async handleTurn(ctx: BrainV3TurnContext): Promise<BrainV3TurnDecision> {
    const orgId = ctx.event.organizationId;
    let settings: Record<string, unknown>;
    try {
      settings = await orgSettingsCached(this.database.db, orgId);
    } catch {
      return { handled: false, mode: 'off', reason: 'settings_unreadable' };
    }
    const decision = decideBrainV3(settings, ctx.event.conversationId);
    if (!decision.run)
      return { handled: false, mode: 'off', reason: decision.reason };

    try {
      const skip = await this.ineligible(ctx, decision.mode);
      if (skip) return { handled: false, mode: decision.mode, reason: skip };
      const turnMode = await this.turnMode(ctx);
      if (turnMode.kind === 'ignore') {
        // Nobody replies: the chat is paused without a message, as the old path did. Shadow leaves
        // it to the old path (which does the same).
        if (decision.mode === 'shadow')
          return {
            handled: false,
            mode: 'shadow',
            reason: 'customer_type_ignore',
          };
        await this.inbox.pauseAi(
          orgId,
          null,
          ctx.event.conversationId,
          'Customer type is set to ignore — the AI does not reply to this type.',
          'paused_by_system',
          { skipTaskCreation: true, skipAgentNotification: true },
        );
        return { handled: true, mode: 'live', reason: 'customer_type_ignore' };
      }
      const config = await this.configProvider.load(orgId, {
        conversationId: ctx.event.conversationId,
      });
      if (!config.briefing.trim())
        return this.noAnswer(ctx, decision.mode, settings, 'no_briefing');

      if (decision.mode === 'shadow') {
        // Background: the old path's reply time does not change. Same turn id and abort signal.
        void this.runTurn('shadow', ctx, config, decision.flag, turnMode).catch(
          (err) =>
            this.logger.warn(
              `[BrainV3] shadow turn failed on ${ctx.event.conversationId}: ${err?.message || err}`,
            ),
        );
        return { handled: false, mode: 'shadow' };
      }
      const out = await this.runTurn(
        'live',
        ctx,
        config,
        decision.flag,
        turnMode,
      );
      if (out.handled)
        return { handled: true, mode: 'live', reason: out.status };
      return this.noAnswer(ctx, 'live', settings, out.status);
    } catch (err: any) {
      this.logger.warn(
        `[BrainV3] ${decision.mode} skipped on ${ctx.event.conversationId}: ${err?.message || err}`,
      );
      return this.noAnswer(ctx, decision.mode, settings, 'error');
    }
  }

  /**
   * F7: v3 could not answer a live turn (an error, no briefing). "Old AI fallback when the new AI
   * fails" on (default): the old path answers this one turn. Off: the old path never answers; the
   * chat goes to a person with a task (an aborted turn needs nothing: a newer message has its own
   * turn). Shadow always leaves the turn to the old path.
   */
  private async noAnswer(
    ctx: BrainV3TurnContext,
    mode: 'shadow' | 'live',
    settings: Record<string, unknown>,
    reason: string,
  ): Promise<BrainV3TurnDecision> {
    if (mode === 'shadow' || oldAiFallbackOn(settings))
      return { handled: false, mode, reason };
    if (reason === 'aborted' || ctx.signal?.aborted)
      return { handled: true, mode, reason: `${reason}_no_fallback` };
    try {
      await this.inbox.pauseAi(
        ctx.event.organizationId,
        null,
        ctx.event.conversationId,
        'The new AI could not answer this message and the old AI fallback is off. Please reply to the customer.',
        'paused_by_system',
        { escalationCategory: 'handoff', createHumanTask: true } as any,
      );
    } catch (err: any) {
      this.logger.warn(
        `[BrainV3] no-fallback hand-over failed on ${ctx.event.conversationId}: ${err?.message || err}`,
      );
    }
    return { handled: true, mode, reason: `${reason}_no_fallback` };
  }

  /** Stage name and customer type (segment slug) of the lead, for the playbook / move chooser. */
  private async playbookSituation(
    orgId: string,
    lead: Record<string, any>,
  ): Promise<{ stageName: string | null; customerType: string | null }> {
    const db = this.database.db;
    const [[stage], [seg]] = await Promise.all([
      lead.stageId
        ? db
            .select({ name: leadStages.name })
            .from(leadStages)
            .where(
              and(
                eq(leadStages.id, lead.stageId),
                eq(leadStages.organizationId, orgId),
              ),
            )
            .limit(1)
        : Promise.resolve([] as Array<{ name: string }>),
      lead.segmentId
        ? db
            .select({ slug: nurtureSegments.slug })
            .from(nurtureSegments)
            .where(
              and(
                eq(nurtureSegments.id, lead.segmentId),
                eq(nurtureSegments.organizationId, orgId),
              ),
            )
            .limit(1)
        : Promise.resolve([] as Array<{ slug: string }>),
    ]).catch(() => [[], []] as any);
    return {
      stageName: stage?.name ?? null,
      customerType: seg?.slug ?? null,
    };
  }

  /**
   * Turns v3 does not take. F7: every reason here means nobody replies to the customer:
   *  - no_lead: the reply path never reaches v3 without an open lead;
   *  - passive_number (live): an Extract Only number; the old path runs only to extract facts and
   *    sends nothing (every send there is gated on suppressOutboundToCustomer);
   *  - channel: a channel v3 cannot send on (email has no AI replies on either path today).
   * Vendors, support / collect / ignore types, export buyers, a pending hand-over retry and the
   * (unused since the process engine went, 30 Oct 2026) process continuations are v3 turns now.
   */
  async ineligible(
    ctx: BrainV3TurnContext,
    mode: 'shadow' | 'live',
  ): Promise<string | null> {
    const { event, lead } = ctx;
    if (!lead?.id) return 'no_lead';
    if (mode === 'live' && ctx.suppressOutboundToCustomer)
      return 'passive_number';
    // Owner 2026-11-25: the new AI answers Instagram and Messenger too (sends go through the
    // inbox, which already handles each channel); only channels it cannot reply on stay out.
    if (
      event.channel &&
      !['whatsapp', 'instagram', 'messenger'].includes(event.channel) &&
      !ctx.isPlayground
    )
      return 'channel';
    return null;
  }

  /**
   * F7: how v3 answers this turn: vendor (label, vendor or collect type), support (type or org
   * purpose), ignore (no reply), or sell, with export pricing for an export buyer.
   */
  async turnMode(ctx: BrainV3TurnContext): Promise<BrainTurnMode> {
    const { event, lead } = ctx;
    const typeMode = await customerTypeModeForLeadRow(
      this.database,
      event.organizationId,
      lead as any,
    );
    let seg:
      | { label: string | null; slug: string | null; mode: string | null }
      | undefined;
    if (lead.segmentId) {
      [seg] = await this.database.db
        .select({
          label: nurtureSegments.label,
          slug: nurtureSegments.slug,
          mode: segmentPlaybooks.mode,
        })
        .from(nurtureSegments)
        .leftJoin(
          segmentPlaybooks,
          and(
            eq(segmentPlaybooks.segmentId, nurtureSegments.id),
            eq(segmentPlaybooks.organizationId, event.organizationId),
          ),
        )
        .where(
          and(
            eq(nurtureSegments.id, lead.segmentId),
            eq(nurtureSegments.organizationId, event.organizationId),
          ),
        )
        .limit(1)
        .catch(() => [] as any);
    }
    const kind = decideTurnKind({
      typeMode,
      vendorLabel: Boolean(
        firstVendorLabel(lead.tags) ||
        firstVendorLabel(ctx.conversation?.labels),
      ),
      vendorType: !!seg && isVendorCustomerType(seg),
    });
    let exportPricing: BrainTurnMode['exportPricing'] = null;
    if (kind === 'sell') {
      const s = await this.products
        .getExportPricing(event.organizationId)
        .catch(() => null);
      if (
        s?.enabled &&
        isExportPhone(
          ctx.conversation?.customerPhone || lead.phone,
          s.homeCountryCode,
        )
      )
        exportPricing = s;
    }
    return { kind, exportPricing, typeLabel: seg?.label ?? null };
  }

  /** F7: the per-chat mode blocks (uncached: the cached prefix stays one per org). */
  private modeBlocks(turnMode: BrainTurnMode, companyName: string): string[] {
    if (turnMode.kind === 'vendor')
      return [vendorModeBlock({ companyName, typeLabel: turnMode.typeLabel })];
    if (turnMode.kind === 'support') return [supportModeBlock({ companyName })];
    if (turnMode.exportPricing)
      return [exportBuyerBlock(turnMode.exportPricing)];
    return [];
  }

  /**
   * F7 vendor turns, as the old path did: the vendor profile exists, and the supplier's own
   * photos / files / links of this burst go into the vendor library (deduped there). Never throws.
   */
  private async vendorIntake(
    orgId: string,
    convId: string,
    leadId: string,
    rowsNewestFirst: Array<{
      id: string;
      senderType: string;
      content: string | null;
      metadata: unknown;
      isInternal: boolean | null;
      createdAt: Date;
    }>,
  ): Promise<void> {
    if (!this.vendors) return;
    await this.vendors
      .ensureProfileForLead(orgId, leadId, {})
      .catch((err: any) =>
        this.logger.warn(
          `[BrainV3] vendor profile failed for ${leadId}: ${err?.message || err}`,
        ),
      );
    if (!this.vendorMedia) return;
    for (const m of rowsNewestFirst) {
      if (m.senderType !== 'customer') break;
      if (m.isInternal) continue;
      const meta = (m.metadata || {}) as Record<string, unknown>;
      const str = (k: string) =>
        typeof meta[k] === 'string' ? meta[k] : null;
      await this.vendorMedia
        .ingestInboundMessage(orgId, {
          leadId,
          conversationId: convId,
          messageId: m.id,
          mediaType: str('mediaType'),
          mimeType: str('mimeType'),
          storageKey: str('storageKey'),
          url: str('mediaUrl'),
          fileName: str('fileName'),
          text: m.content || null,
          at: m.createdAt ?? undefined,
        })
        .catch((err: any) =>
          this.logger.warn(
            `[BrainV3] vendor media ingest failed for ${m.id}: ${err?.message || err}`,
          ),
        );
    }
  }

  /** One v3 turn, recorded in brain_v3_turns. Live: sends (or hands over). */
  async runTurn(
    mode: 'shadow' | 'live',
    ctx: BrainV3TurnContext,
    config: BrainConfig,
    flag: BrainV3FlagSettings,
    turnModeIn?: BrainTurnMode,
  ): Promise<{ handled: boolean; status: string; rowId?: string }> {
    const started = Date.now();
    const { event, lead } = ctx;
    const orgId = event.organizationId;
    const convId = event.conversationId;
    const db = this.database.db;
    const turnId = currentAiCallContext()?.turnId ?? null;
    const shadow = mode === 'shadow';
    const trace: Record<string, any> = {
      versionId: config.versionId,
      configSource: config.configSource ?? null,
      playground: ctx.isPlayground || undefined,
      model: config.model,
      effort: config.effort,
      rolloutPercent: flag.rolloutPercent,
    };

    try {
      const turnMode = turnModeIn ?? (await this.turnMode(ctx));
      const selling = turnMode.kind === 'sell';
      trace.turnMode = {
        kind: turnMode.kind,
        exportBuyer: !!turnMode.exportPricing,
        ...(turnMode.typeLabel ? { typeLabel: turnMode.typeLabel } : {}),
      };
      const [
        rows,
        internalRows,
        customerFile,
        playbookItems,
        timeZone,
        [profile],
        orgSettings,
      ] = await Promise.all([
        db
          .select({
            id: messages.id,
            senderType: messages.senderType,
            createdAt: messages.createdAt,
            content: messages.content,
            metadata: messages.metadata,
            isInternal: messages.isInternal,
          })
          .from(messages)
          .where(
            and(
              eq(messages.organizationId, orgId),
              eq(messages.conversationId, convId),
              eq(messages.isInternal, false),
              isNull(messages.deletedAt),
              ...(ctx.historyUntil
                ? [lte(messages.createdAt, ctx.historyUntil)]
                : []),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(MAX_ROWS),
        db
          .select({ content: messages.content })
          .from(messages)
          .where(
            and(
              eq(messages.organizationId, orgId),
              eq(messages.conversationId, convId),
              eq(messages.isInternal, true),
              isNull(messages.deletedAt),
              ...(ctx.historyUntil
                ? [lte(messages.createdAt, ctx.historyUntil)]
                : []),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(40),
        this.customerFiles.build({
          organizationId: orgId,
          leadId: lead.id,
          conversationId: convId,
        }),
        this.playbookSituation(orgId, lead).then((sit) =>
          this.playbook.pick({
            organizationId: orgId,
            leadId: lead.id,
            conversationId: convId,
            turnId,
            agentVersionId: agentVersionIdOf(config.versionId),
            stageName: sit.stageName,
            customerType: sit.customerType,
            productFamily: null,
          }),
        ),
        loadOrgTimezone(db, orgId).catch(() => 'Asia/Kolkata'),
        db
          .select({
            companyName: businessProfiles.companyName,
            agentName: businessProfiles.agentIdentityName,
          })
          .from(businessProfiles)
          .where(eq(businessProfiles.organizationId, orgId))
          .limit(1),
        orgSettingsCached(db, orgId),
      ]);
      const companyName = profile?.companyName?.trim() || 'our company';
      const agentName = profile?.agentName?.trim() || companyName;
      const aiSettings = ((orgSettings as Record<string, any>)?.aiSettings ||
        {}) as Record<string, any>;
      // F4: rate on request without a hand-over; units of bare product lengths.
      const rates = resolveRateSettings(
        (orgSettings as Record<string, any>)?.chatBrainV3Rates,
      );
      const units = resolveUnitSettings(
        (orgSettings as Record<string, any>)?.productFields?.units,
      );

      const conversation = buildConversation([...rows].reverse(), {
        maxTokens: config.maxConversationTokens,
        timeZone,
        olderSummary: (lead.aiMemory as Record<string, unknown> | null)
          ?.summary as string | undefined,
        resumeNote: event.isSystemResume
          ? 'The chat was handed back to you; reply only if the customer is waiting for an answer.'
          : null,
      });

      // Lead fields still needed (update_lead_info), as the old path computes them.
      const leadFieldIndex = await this.leadFields
        ?.index(orgId)
        .catch(() => undefined);
      const [stageRow] = lead.stageId
        ? await db
            .select({
              exitCriteria: leadStages.exitCriteria,
              name: leadStages.name,
            })
            .from(leadStages)
            .where(
              and(
                eq(leadStages.id, lead.stageId),
                eq(leadStages.organizationId, orgId),
              ),
            )
            .limit(1)
        : [];
      const [segRow] = lead.segmentId
        ? await db
            .select({ requiredFields: segmentPlaybooks.requiredFields })
            .from(segmentPlaybooks)
            .where(
              and(
                eq(segmentPlaybooks.segmentId, lead.segmentId),
                eq(segmentPlaybooks.organizationId, orgId),
                eq(segmentPlaybooks.isActive, true),
              ),
            )
            .limit(1)
        : [];
      const requiredFields = resolveRequiredFields(
        stageRow?.exitCriteria,
        segRow?.requiredFields,
        leadFieldIndex,
      );
      const leadFieldProperties =
        resolvedFieldsToJsonSchema(requiredFields).properties;
      const [factsRow] = await db
        .select({ facts: leadStates.facts })
        .from(leadStates)
        .where(eq(leadStates.leadId, lead.id))
        .limit(1);
      const leadProfile = buildLeadProfile({
        facts: (factsRow?.facts ?? null) as Record<string, unknown> | null,
        extractedData: ctx.leadState?.extractedData,
        customerData: lead.customerData,
        record: lead as any,
        index: leadFieldIndex,
      });

      const draftProforma = selling && aiSettings.aiDraftProforma === true;
      const catalogAvailable =
        selling &&
        aiSettings.aiSendCatalogProducts !== false &&
        event.channel === 'whatsapp' &&
        (await this.commerce
          .availability(orgId, convId)
          .then((a) => a.available)
          .catch(() => false));
      const marketingCandidates: MarketingMaterialCandidate[] =
        this.marketing && selling
          ? await this.products
              .recentlySentMediaUrls(convId, 365)
              .then((sent) =>
                this.marketing!.findCandidates(orgId, {
                  queryText:
                    conversation.customerBurst || String(event.content || ''),
                  sentMediaKeys: sent,
                  limit: 8,
                }),
              )
              .catch(() => [])
          : [];

      const tools = buildBrainTools({
        config,
        draftProforma,
        catalogCards:
          selling &&
          aiSettings.aiSendCatalogProducts !== false &&
          event.channel === 'whatsapp',
        marketing: !!this.marketing && selling,
        categories: [],
        colors: [],
        negotiation: !!this.ports?.policy && selling,
        rateRequests: rates.enabled && selling,
        turnKind: turnMode.kind === 'ignore' ? 'sell' : turnMode.kind,
      });
      // Per lead / per turn lists go in the uncached block, so the tools stay one prefix per org.
      const extraBlocks: string[] = this.modeBlocks(turnMode, companyName);
      const notStocked = !selling
        ? []
        : await lookupNotStocked(
            this.ports?.catalogKnowledge,
            orgId,
            conversation.customerBurst || String(event.content || ''),
          );
      if (notStocked.length) {
        extraBlocks.push(notStockedBlock(notStocked));
        trace.notStockedInBurst = notStocked.map((n) => n.name);
      }
      const fieldsText = leadFieldsBlock(leadFieldProperties);
      extraBlocks.push(
        fieldsText
          ? `[LEAD FIELDS: what update_lead_info may save for this customer]\n${fieldsText}`
          : '[LEAD FIELDS]\nNone needed now: do not call update_lead_info.',
      );
      if (this.marketing && selling)
        extraBlocks.push(buildMarketingAliasBlock(marketingCandidates));
      // F4: a rate the team wrote on this customer's rate request is a source for this turn.
      const teamRates =
        rates.enabled && selling
          ? await this.rateRequests?.teamRates(orgId, lead.id).catch(() => '')
          : '';
      if (teamRates) extraBlocks.push(teamRates);
      const turnNotes: string[] = [];
      if (ctx.inboundCustomerImages.length) {
        turnNotes.push(
          turnMode.kind === 'vendor'
            ? `The supplier sent ${ctx.inboundCustomerImages.length} photo(s) of what they sell: they are saved with record_vendor_offering; ask what the product is if they did not say.`
            : turnMode.kind === 'support'
              ? `The person sent ${ctx.inboundCustomerImages.length} photo(s): it shows their problem or question, not a product to look up.`
              : `The customer sent ${ctx.inboundCustomerImages.length} photo(s): call search_products (empty query is fine) to match them to our stock.`,
        );
      }
      // F7: a hand-over from the last turn did not land (the chat could not be paused). Answer
      // this message yourself; no promise that a person will call or reply.
      if (ctx.handoffUnconfirmed)
        turnNotes.push(
          'Our last hand-over to the team did not go through yet. Answer this message yourself; do not promise that a person will call or reply. Hand over again only if a person is really needed now.',
        );
      if (event.isSystemResume)
        turnNotes.push(
          'This is a resume after a pause, not a new customer message.',
        );
      const prompt = buildBrainPrompt({
        config,
        agentName,
        companyName,
        customerFile,
        playbook: playbookItems,
        nowText: nowText(timeZone),
        turnNotes,
        extraBlocks,
        hasHandbook: config.handbook.length > 0,
        rateRequests: rates.enabled && selling,
      });

      trace.prompt = {
        staticTokensEst: estimateTokens(prompt.staticText),
        dynamicTokensEst: estimateTokens(prompt.dynamicText),
        toolsTokensEst: estimateTokens(JSON.stringify(tools)),
        conversation: conversation.stats,
        customerFileSource: customerFile.source,
        // F3: what the AI knew about the customer, for the bot review picture (short).
        customerFile: String(customerFile.text || '').slice(0, 700),
        playbookItems: playbookItems.map((p) => p.id),
        moveChoices: playbookItems
          .filter((p) => p.moveChoice)
          .map((p) => ({ itemId: p.id, ...p.moveChoice })),
        tools: tools.map((t) => t.name),
      };

      const runner = new BrainV3ToolRunner(
        {
          db: this.database,
          products: this.products,
          stageProgression: this.stageProgression,
          proformas: this.proformas,
          tasks: this.tasks,
          commerce: this.commerce,
          followups: this.followups,
          logger: this.logger,
          catalogKnowledge: this.ports?.catalogKnowledge,
          policy: this.ports?.policy,
          vendors: this.vendors,
        },
        {
          organizationId: orgId,
          conversationId: convId,
          leadId: lead.id,
          turnId,
          exportPricing: turnMode.exportPricing,
          leadName: lead.name ?? null,
          assignedUserId: lead.assignedUserId ?? null,
          shadow,
          handbook: config.handbook,
          requiredFields,
          leadFieldProperties,
          catalogAvailable,
          leadFieldIndex,
          profile: leadProfile,
          preferredProductIds: [],
          inboundCustomerImages: ctx.inboundCustomerImages,
          marketingCandidates,
          leadState: structuredClone(ctx.leadState ?? {}),
          rates,
          units,
        },
      );

      const operation = shadow ? 'brain_v3_shadow' : 'brain_v3_reply';
      const result = await runBrainLoop({
        client: {
          call: (body) =>
            this.aiCore.callClaudeMessages(orgId, operation, body, {
              metadata: { brainV3Mode: mode, versionId: config.versionId },
            }),
        },
        model: config.model,
        effort: config.effort,
        system: prompt.system,
        tools,
        messages: conversation.messages,
        maxRounds: config.maxRounds,
        tools_runner: runner,
        gate: this.gate,
        gateInput: {
          organizationId: orgId,
          conversationId: convId,
          leadId: lead.id,
          turnId,
          customerText: conversation.customerBurst,
          promptText: `${prompt.staticText}\n${prompt.dynamicText}`,
          conversationText: conversation.conversationText,
          previousOutbound: conversation.previousOutbound,
          agentName,
          companyName,
          internalTexts: internalRows.map((r) => r.content).filter(Boolean),
          teamPhones: await this.teamPhonesFor(orgId, config, orgSettings),
          customerFileText: customerFile.text,
          exportBuyer: exportBuyerOf(turnMode),
        },
        signal: ctx.signal,
      });

      Object.assign(trace, loopTrace(result), {
        handbookTopics: runner.effects.handbookTopics,
        // F3: names only, so the bot review card can say what the AI found.
        productsFound: [...runner.effects.productsById.values()]
          .slice(0, 8)
          .map((p) => String(p.name || '').slice(0, 80)),
        notStocked: runner.effects.notStocked,
        offers: runner.effects.offers,
        vendorOfferings: runner.effects.vendorOfferings,
        wouldRun: runner.effects.wouldRun,
        escalation: runner.effects.escalation,
        marketing: runner.effects.marketing
          ? {
              id: runner.effects.marketing.id,
              name: runner.effects.marketing.name,
            }
          : null,
      });
      const costUsd = result.rounds.reduce(
        (n, r) =>
          n +
          textCallCostUsd('claude', config.model, {
            promptTokens: r.promptTokens,
            completionTokens: r.outputTokens,
            totalTokens: r.promptTokens + r.outputTokens,
            cachedTokens: r.cachedTokens,
            cacheCreatedTokens: r.cacheCreatedTokens,
          } as any),
        0,
      );
      const draft = { ...result.draft, outcome: result.outcome };
      // F4: a price on request raises a rate request; only a real reason hands the chat over.
      const handDecision = decideTurnHandover(result, runner.effects, rates);
      trace.handoverDecision = handDecision;
      const handoverReason =
        !handDecision.handover && result.outcome === 'reply'
          ? null
          : result.outcome === 'blocked'
            ? `AI reply held by the checks: ${result.gateAttempts
                .at(-1)
                ?.checks.filter((c) => c.outcome === 'block')
                .map((c) => c.reason)
                .join('; ')}`
            : runner.effects.escalation?.reason ||
              (result.draft.handover
                ? result.draft.handoverReason || 'The AI handed over'
                : null);

      if (shadow) {
        const realMessageId = await this.findRealReply(
          orgId,
          convId,
          conversation.lastCustomerMessageId,
        );
        const rowId = await this.record({
          organizationId: orgId,
          conversationId: convId,
          leadId: lead.id,
          turnId,
          mode,
          status:
            result.outcome === 'blocked'
              ? 'blocked'
              : handoverReason
                ? 'handover'
                : 'drafted',
          customerMessageId: conversation.lastCustomerMessageId,
          realMessageId,
          draft,
          trace,
          versionId: config.versionId,
          model: config.model,
          costUsd,
          latencyMs: Date.now() - started,
        });
        void this.ledger?.append({
          organizationId: orgId,
          type: 'shadow_comparison',
          leadId: lead.id,
          conversationId: convId,
          actorKind: 'ai',
          sourceRef: rowId ? `brain_v3_turns:${rowId}` : null,
          turnId,
          payload: {
            mode,
            outcome: result.outcome,
            versionId: config.versionId,
            rounds: result.rounds.length,
            gateOk: result.gateAttempts.at(-1)?.ok ?? null,
            moveChoices: trace.prompt?.moveChoices ?? [],
          },
        });
        return { handled: false, status: 'drafted', rowId: rowId ?? undefined };
      }

      // ── live ──
      if (turnMode.kind === 'vendor')
        await this.vendorIntake(orgId, convId, lead.id, rows);
      let sentId: string | null = null;
      if (result.outcome === 'reply' && result.draft.messages.length) {
        sentId = await this.send(ctx, result, runner, trace, config, agentName);
      }
      if (sentId) {
        // P5 used_count and P9 playbook use: only for a reply that really went out.
        void this.customerFiles.markUsed?.(orgId, lead.id, customerFile);
        void this.playbook.markUsed?.(orgId, playbookItems);
      }
      for (const g of result.gateAttempts) {
        void this.ledger?.append({
          organizationId: orgId,
          type: 'gate_decision',
          leadId: lead.id,
          conversationId: convId,
          actorKind: 'system',
          turnId,
          payload: {
            gate: g.gate,
            ok: g.ok,
            checks: g.checks.map((c) => `${c.check}:${c.outcome}`),
            brainV3: true,
          },
        });
        for (const c of g.checks.filter((x) => x.outcome === 'block')) {
          void this.ledger?.append({
            organizationId: orgId,
            type: 'guard_hit',
            leadId: lead.id,
            conversationId: convId,
            actorKind: 'system',
            turnId,
            payload: {
              check: c.check,
              brainV3: true,
              corrective: g !== result.gateAttempts[0],
            },
          });
        }
      }
      if (sentId && handDecision.rateRequest && this.rateRequests) {
        const raised = await this.rateRequests
          .raise(this.tasks, {
            organizationId: orgId,
            leadId: lead.id,
            conversationId: convId,
            leadName: lead.name ?? null,
            assignedUserId: lead.assignedUserId ?? null,
            turnId,
            settings: rates,
            requests: rateRequestsOf(runner.effects),
          })
          .catch((err: any) => {
            this.logger.warn(
              `[BrainV3] rate request failed on ${convId}: ${err?.message || err}`,
            );
            return null;
          });
        if (raised) trace.rateRequests = raised;
      }
      if (handoverReason) {
        await this.inbox.pauseAi(
          orgId,
          null,
          convId,
          handoverReason.slice(0, 500),
          'paused_by_system',
          {
            escalationCategory: 'handoff',
            createHumanTask: true,
          } as any,
        );
        void this.ledger?.append({
          organizationId: orgId,
          type: 'handoff',
          leadId: lead.id,
          conversationId: convId,
          actorKind: 'ai',
          turnId,
          payload: { brainV3: true, blocked: result.outcome === 'blocked' },
        });
      }
      const status =
        result.outcome === 'blocked'
          ? 'blocked'
          : handoverReason
            ? 'handover'
            : 'sent';
      const rowId = await this.record({
        organizationId: orgId,
        conversationId: convId,
        leadId: lead.id,
        turnId,
        mode,
        status,
        customerMessageId: conversation.lastCustomerMessageId,
        replyMessageId: sentId,
        draft,
        trace,
        versionId: config.versionId,
        model: config.model,
        costUsd,
        latencyMs: Date.now() - started,
      });
      return { handled: true, status, rowId: rowId ?? undefined };
    } catch (err: any) {
      const aborted =
        ctx.signal?.aborted ||
        (err instanceof BrainLoopError && err.kind === 'aborted');
      if (err instanceof BrainLoopError) trace.rounds = err.rounds;
      trace.errorKind = err instanceof BrainLoopError ? err.kind : 'exception';
      await this.record({
        organizationId: orgId,
        conversationId: convId,
        leadId: lead?.id ?? null,
        turnId,
        mode,
        status: aborted ? 'aborted' : 'error',
        draft: {},
        trace,
        versionId: config.versionId,
        model: config.model,
        latencyMs: Date.now() - started,
        error: String(err?.message || err).slice(0, 1000),
      });
      if (mode === 'live')
        this.logger.warn(
          `[BrainV3] live turn failed on ${convId}, old path answers: ${err?.message || err}`,
        );
      return { handled: false, status: aborted ? 'aborted' : 'error' };
    }
  }

  /**
   * AI sandbox (P6): one shadow v3 draft for the newest customer message of a chat, reading the chat
   * only up to that message (the reply the old path already sent is not shown to v3). Nothing is
   * sent and no write tool runs; one brain_v3_turns row is saved. Works with the v3 switch off.
   */
  async draftForConversation(
    organizationId: string,
    conversationId: string,
  ): Promise<{ rowId: string | null; status: string; reason?: string }> {
    const db = this.database.db;
    const [conv] = await db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!conv) return { rowId: null, status: 'skipped', reason: 'no_chat' };
    const [lead] = await db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          eq(leads.conversationId, conversationId),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(leads.updatedAt))
      .limit(1);
    if (!lead) return { rowId: null, status: 'skipped', reason: 'no_lead' };
    const [lastCustomer] = await db
      .select({ createdAt: messages.createdAt, content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (!lastCustomer)
      return { rowId: null, status: 'skipped', reason: 'no_customer_message' };
    const [state] = await db
      .select({ extractedData: leadStates.extractedData })
      .from(leadStates)
      .where(eq(leadStates.leadId, lead.id))
      .limit(1);
    const settings = await orgSettingsCached(db, organizationId);
    const flag = {
      ...resolveBrainV3Flag((settings as Record<string, any>)?.chatBrainV3),
      mode: 'shadow' as const,
      rolloutPercent: 100,
    };
    const config = await this.configProvider.load(organizationId, {
      conversationId,
    });
    if (!config.briefing.trim())
      return { rowId: null, status: 'skipped', reason: 'no_briefing' };
    const turnId = randomUUID();
    const out = await aiCallContext.run(
      { organizationId, conversationId, turnId },
      () =>
        this.runTurn(
          'shadow',
          {
            event: {
              organizationId,
              conversationId,
              content: lastCustomer.content,
              channel: 'whatsapp',
            },
            lead: lead as any,
            leadState: { extractedData: state?.extractedData ?? {} },
            conversation: { customerPhone: conv.customerPhone },
            isPlayground: true,
            suppressOutboundToCustomer: true,
            handoffUnconfirmed: false,
            inboundCustomerImages: [],
            historyUntil: lastCustomer.createdAt,
          },
          { ...config, model: flag.model, effort: flag.effort },
          flag,
        ),
    );
    return { rowId: out.rowId ?? null, status: out.status };
  }

  /**
   * F2: the organization's own numbers a reply may give out: connected WhatsApp numbers, team
   * members' numbers, the extra Organization Phone Numbers, and the handbook's team contacts
   * (this config's, else the saved v3 settings'). A failed read gives only the handbook contacts.
   */
  private async teamPhonesFor(
    orgId: string,
    config: BrainConfig,
    orgSettings: unknown,
  ): Promise<string[]> {
    const internal = await loadOrgInternalPhones(this.database.db, orgId).catch(
      () => [] as string[],
    );
    const fromSettings = brainConfigFromSettings(
      (orgSettings ?? {}) as Record<string, unknown>,
    ).teamContacts;
    return [
      ...internal,
      ...(config.teamContacts ?? []).map((c) => c.phone),
      ...(fromSettings ?? []).map((c) => c.phone),
    ];
  }

  /**
   * Golden-set eval (P0 reply path "brain_v3"): one v3 draft for a scenario that is not a stored
   * chat. Same prompt, tools, loop and gate as a shadow turn; the chat comes from the scenario,
   * the customer file from its known facts. Catalogue and handbook reads are real (this org's
   * data); write tools are recorded, never run; nothing is saved but ai_usage_logs rows
   * (operation ai_eval_draft). A blocked draft returns '' (live would send nothing and hand over).
   */
  async draftEval(input: {
    organizationId: string;
    history: Array<{ role: string; text: string; minutesBefore: number }>;
    customerTurn: string[];
    facts: string[];
    mode: 'reply' | 'followup';
    config: BrainConfig;
    operation?: string;
    /** Replay (P6): real chat rows up to the customer turn, used instead of history / customerTurn. */
    rows?: Array<{
      id: string;
      senderType: string;
      content: string;
      metadata?: Record<string, any> | null;
      isInternal?: boolean;
      createdAt: Date;
    }>;
    /** Replay: the lead's customer file text (instead of `facts`). */
    customerFileText?: string;
    /** F7: run the scenario as a vendor / support / export-buyer turn (default: sell). */
    turnMode?: BrainTurnMode;
  }): Promise<{
    reply: string;
    messages: string[];
    outcome: string;
    costUsd: number;
    latencyMs: number;
    trace: Record<string, any>;
  }> {
    const started = Date.now();
    const orgId = input.organizationId;
    const { config } = input;
    const db = this.database.db;
    const now = Date.now();
    const teamId = '00000000-0000-4000-8000-000000000001';
    const rows = input.rows ?? [
      ...input.history
        .filter((h) => h.role !== 'system')
        .map((h, i) => ({
          id: `00000000-0000-4000-8000-${String(i + 10).padStart(12, '0')}`,
          senderType:
            h.role === 'customer'
              ? 'customer'
              : h.role === 'staff'
                ? 'user'
                : 'ai',
          metadata: h.role === 'staff' ? { sentBy: teamId } : {},
          content: h.text,
          isInternal: false,
          createdAt: new Date(
            now -
              Math.max(0, h.minutesBefore) * 60_000 -
              (input.history.length - i),
          ),
        })),
      ...(input.mode === 'reply' ? input.customerTurn : []).map((t, i) => ({
        id: `00000000-0000-4000-9000-${String(i + 10).padStart(12, '0')}`,
        senderType: 'customer',
        metadata: {},
        content: t,
        isInternal: false,
        createdAt: new Date(now + i),
      })),
    ];
    const [timeZone, [profile], orgSettings] = await Promise.all([
      loadOrgTimezone(db, orgId).catch(() => 'Asia/Kolkata'),
      db
        .select({
          companyName: businessProfiles.companyName,
          agentName: businessProfiles.agentIdentityName,
        })
        .from(businessProfiles)
        .where(eq(businessProfiles.organizationId, orgId))
        .limit(1),
      orgSettingsCached(db, orgId),
    ]);
    const companyName = profile?.companyName?.trim() || 'our company';
    const agentName = profile?.agentName?.trim() || companyName;
    const aiSettings = ((orgSettings as Record<string, any>)?.aiSettings ||
      {}) as Record<string, any>;
    const rates = resolveRateSettings(
      (orgSettings as Record<string, any>)?.chatBrainV3Rates,
    );
    const units = resolveUnitSettings(
      (orgSettings as Record<string, any>)?.productFields?.units,
    );
    const conversation = buildConversation(rows, {
      maxTokens: config.maxConversationTokens,
      timeZone,
      resumeNote:
        input.mode === 'followup'
          ? 'The customer has not replied. Write the follow-up message to send now, built on what this chat already says.'
          : null,
    });
    const turnMode = input.turnMode ?? SELL_MODE;
    const selling = turnMode.kind === 'sell';
    const tools = buildBrainTools({
      config,
      draftProforma: selling && aiSettings.aiDraftProforma === true,
      catalogCards: false,
      marketing: false,
      categories: [],
      colors: [],
      negotiation: !!this.ports?.policy && selling,
      rateRequests: rates.enabled && selling,
      turnKind: turnMode.kind === 'ignore' ? 'sell' : turnMode.kind,
    });
    const evalBlocks = [
      ...this.modeBlocks(turnMode, companyName),
      '[LEAD FIELDS]\nNone needed now: do not call update_lead_info.',
    ];
    const notStocked = !selling
      ? []
      : await lookupNotStocked(
          this.ports?.catalogKnowledge,
          orgId,
          conversation.customerBurst,
        );
    if (notStocked.length) evalBlocks.push(notStockedBlock(notStocked));
    // Playbook items belong to a served agent version; a seed / settings config has none.
    const playbookItems =
      config.configSource !== 'agent_version'
        ? []
        : await this.playbook
            .pick({
              organizationId: orgId,
              leadId: '00000000-0000-4000-8000-0000000000ef',
              conversationId: null,
              stageName: null,
              customerType: null,
            })
            .catch(() => []);
    const prompt = buildBrainPrompt({
      config,
      agentName,
      companyName,
      customerFile: {
        text:
          input.customerFileText ?? input.facts.map((f) => `- ${f}`).join('\n'),
        source: input.customerFileText != null ? 'lead_profile' : 'eval_facts',
      },
      playbook: playbookItems,
      nowText: nowText(timeZone),
      turnNotes: [],
      extraBlocks: evalBlocks,
      hasHandbook: config.handbook.length > 0,
      rateRequests: rates.enabled && selling,
    });
    const runner = new BrainV3ToolRunner(
      {
        db: this.database,
        products: this.products,
        stageProgression: this.stageProgression,
        proformas: this.proformas,
        tasks: this.tasks,
        commerce: this.commerce,
        followups: this.followups,
        logger: this.logger,
        catalogKnowledge: this.ports?.catalogKnowledge,
        policy: this.ports?.policy,
      },
      {
        organizationId: orgId,
        conversationId: '00000000-0000-4000-8000-0000000000ee',
        evalOnly: true,
        leadId: '00000000-0000-4000-8000-0000000000ef',
        leadName: null,
        assignedUserId: null,
        shadow: true,
        handbook: config.handbook,
        requiredFields: [],
        leadFieldProperties: {},
        catalogAvailable: false,
        preferredProductIds: [],
        inboundCustomerImages: [],
        marketingCandidates: [],
        leadState: {},
        rates,
        units,
        exportPricing: turnMode.exportPricing,
      },
    );
    const result = await runBrainLoop({
      client: {
        call: (body) =>
          this.aiCore.callClaudeMessages(
            orgId,
            input.operation ?? 'ai_eval_draft',
            body,
            {
              metadata: { brainV3Mode: 'eval', versionId: config.versionId },
            },
          ),
      },
      model: config.model,
      effort: config.effort,
      system: prompt.system,
      tools,
      messages: conversation.messages,
      maxRounds: config.maxRounds,
      tools_runner: runner,
      gate: this.gate,
      gateInput: {
        organizationId: orgId,
        conversationId: 'eval',
        customerText: conversation.customerBurst,
        promptText: `${prompt.staticText}\n${prompt.dynamicText}`,
        conversationText: conversation.conversationText,
        previousOutbound: conversation.previousOutbound,
        agentName,
        companyName,
        internalTexts: [],
        teamPhones: await this.teamPhonesFor(orgId, config, orgSettings),
        customerFileText:
          input.customerFileText ?? input.facts.map((f) => `- ${f}`).join('\n'),
        exportBuyer: exportBuyerOf(turnMode),
      },
    });
    const costUsd = result.rounds.reduce(
      (n, r) =>
        n +
        textCallCostUsd('claude', config.model, {
          promptTokens: r.promptTokens,
          completionTokens: r.outputTokens,
          totalTokens: r.promptTokens + r.outputTokens,
          cachedTokens: r.cachedTokens,
          cacheCreatedTokens: r.cacheCreatedTokens,
        } as any),
      0,
    );
    const trace = {
      ...loopTrace(result),
      versionId: config.versionId,
      model: config.model,
      effort: config.effort,
      stage: result.draft.stage,
      move: result.draft.move,
      // F4: a price on request is a rate request, not a hand-over.
      handover:
        result.outcome === 'reply'
          ? decideTurnHandover(result, runner.effects, rates).handover
          : result.draft.handover || !!runner.effects.escalation,
      rateRequested:
        rateRequestsOf(runner.effects).length > 0 &&
        decideTurnHandover(result, runner.effects, rates).rateRequest,
      wouldRun: runner.effects.wouldRun.map((w) => w.name),
      handbookTopics: runner.effects.handbookTopics,
      configSource: config.configSource ?? null,
      notStocked: [
        ...notStocked.map((n) => n.name),
        ...runner.effects.notStocked,
      ],
      offers: runner.effects.offers,
      turnMode: turnMode.kind,
      exportBuyer: !!turnMode.exportPricing,
      toolsOffered: tools.map((t) => t.name),
      playbookItems: playbookItems.map((p) => p.id),
      // Rates the catalogue returned this turn (eval: tells a real quote from an invented one).
      catalogPrices: [...runner.effects.productsById.values()]
        .map((p: any) => ({
          name: p.name,
          basePrice: p.basePrice,
          unit: p.unit,
        }))
        .slice(0, 40),
    };
    return {
      reply:
        result.outcome === 'blocked' ? '' : result.draft.messages.join('\n'),
      messages: result.outcome === 'blocked' ? [] : result.draft.messages,
      outcome: result.outcome,
      costUsd,
      latencyMs: Date.now() - started,
      trace,
    };
  }

  /** Live send: the messages in order, product photos (and a marketing file) with the first one. */
  private async send(
    ctx: BrainV3TurnContext,
    result: BrainLoopResult,
    runner: BrainV3ToolRunner,
    trace: Record<string, any>,
    config: BrainConfig,
    agentName: string,
  ): Promise<string | null> {
    const orgId = ctx.event.organizationId;
    const convId = ctx.event.conversationId;
    const sharing = await this.products.getProductSharingSettings(orgId);
    const sent = sharing.skipAlreadySent
      ? await this.products
          .recentlySentMediaUrls(convId, sharing.resendAfterDays)
          .catch(() => new Set<string>())
      : new Set<string>();
    const chosen = result.draft.photoProductIds
      .map((id) => runner.effects.productsById.get(id))
      .filter(Boolean) as Array<{
      id: string;
      name: string;
      images?: unknown[];
      videos?: unknown[];
    }>;
    // Photos the model chose this turn. When every one of them was sent before, send them again:
    // the model picked them on purpose (the customer asked again, or never got them), and its text
    // says the photo is attached (2026-11-25: "Here is the photo again" went out with no photo).
    const fresh = buildProductMedia(chosen as any, sharing, sent).filter(
      (m) => !wasSent(sent, m.url),
    );
    const media: Array<{ url: string; caption?: string; key?: string }> =
      capOutboundProductMedia(
        fresh.length || !chosen.length
          ? fresh
          : buildProductMedia(chosen as any, sharing, new Set<string>()),
        sharing,
      );
    const mk = runner.effects.marketing;
    if (mk)
      media.push({
        url: mk.url,
        ...(mk.storageKey ? { key: mk.storageKey } : {}),
        caption: marketingCaption(mk),
      });

    const decided = trace.handoverDecision as
      { handover: boolean } | undefined;
    const handingOver = decided
      ? decided.handover
      : !!(result.draft.handover || runner.effects.escalation);
    let firstId: string | null = null;
    const msgs = result.draft.messages;
    for (let i = 0; i < msgs.length; i++) {
      const images = i === 0 ? media : [];
      const res: any = await this.inbox.sendMessage(
        orgId,
        'system_agent',
        convId,
        JSON.stringify({ message: msgs[i], images, documents: [] }),
        {
          decisionTrace: {
            brainV3: true,
            versionId: config.versionId,
            stage: result.draft.stage,
            move: result.draft.move,
            toolsCalled: result.toolCalls.map((t) => t.name),
            pipeline: 'brain_v3',
            agentName,
          },
          sentProductNames: sentPhotoNames(images),
          // A hand-over pauses the chat right after this send, while these messages and photos
          // are still in the outbound queue; without this the queue drops them as "AI is paused"
          // (2026-11-25: the photo and the second message of a hand-over turn never went out).
          ...(handingOver ? { isEscalationHolding: true } : {}),
        },
        ctx.sendProviderInstanceId,
      );
      const id = Array.isArray(res) ? res[0]?.id : res?.id;
      if (!firstId && typeof id === 'string') firstId = id;
    }
    if (mk)
      void this.marketing?.recordSent(orgId, [mk.id]).catch(() => undefined);
    trace.sent = { messages: msgs.length, media: media.length };
    return firstId;
  }

  /** Shadow: the old path's reply to the same customer message, if it is already in the chat. */
  private async findRealReply(
    orgId: string,
    convId: string,
    customerMessageId: string | null,
  ): Promise<string | null> {
    if (!customerMessageId) return null;
    try {
      const [cust] = await this.database.db
        .select({ createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.id, customerMessageId),
            eq(messages.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!cust) return null;
      const [reply] = await this.database.db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, orgId),
            eq(messages.conversationId, convId),
            inArray(messages.senderType, ['user', 'ai']),
            ne(messages.isInternal, true),
            gt(messages.createdAt, cust.createdAt),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(asc(messages.createdAt))
        .limit(1);
      return reply?.id ?? null;
    } catch {
      return null;
    }
  }

  private async record(row: {
    organizationId: string;
    conversationId: string;
    leadId: string | null;
    turnId: string | null;
    mode: 'shadow' | 'live';
    status: 'drafted' | 'sent' | 'handover' | 'blocked' | 'error' | 'aborted';
    customerMessageId?: string | null;
    replyMessageId?: string | null;
    realMessageId?: string | null;
    draft: Record<string, any>;
    trace: Record<string, any>;
    versionId: string;
    model: string;
    costUsd?: number;
    latencyMs: number;
    error?: string;
  }): Promise<string | null> {
    try {
      const [r] = await this.database.db
        .insert(brainV3Turns)
        .values({
          organizationId: row.organizationId,
          conversationId: row.conversationId,
          leadId: row.leadId,
          turnId: row.turnId,
          mode: row.mode,
          status: row.status,
          customerMessageId: row.customerMessageId ?? null,
          replyMessageId: row.replyMessageId ?? null,
          realMessageId: row.realMessageId ?? null,
          draft: row.draft,
          trace: row.trace,
          versionId: row.versionId,
          model: row.model,
          costUsd: row.costUsd !== undefined ? row.costUsd.toFixed(6) : null,
          latencyMs: row.latencyMs,
          error: row.error ?? null,
        })
        .returning({ id: brainV3Turns.id });
      return r?.id ?? null;
    } catch (err: any) {
      this.logger.warn(`[BrainV3] turn row not saved: ${err?.message || err}`);
      return null;
    }
  }
}

/** The loop result → the trace fields (sizes, cache hits, tools, guards, rounds). */
export function loopTrace(r: BrainLoopResult): Record<string, any> {
  const sum = (
    k: 'promptTokens' | 'cachedTokens' | 'cacheCreatedTokens' | 'outputTokens',
  ) => r.rounds.reduce((n, x) => n + (x[k] || 0), 0);
  return {
    outcome: r.outcome,
    rounds: r.rounds,
    roundCount: r.rounds.length,
    tokens: {
      prompt: sum('promptTokens'),
      cached: sum('cachedTokens'),
      cacheCreated: sum('cacheCreatedTokens'),
      output: sum('outputTokens'),
    },
    cacheHitRounds: r.rounds.filter((x) => x.cachedTokens > 0).length,
    toolCalls: r.toolCalls,
    correctiveRetry: r.correctiveRetry,
    ...(r.safeFallback ? { safeFallback: r.safeFallback } : {}),
    gate: r.gateAttempts.map((g) => ({
      gate: g.gate,
      ok: g.ok,
      checks: g.checks,
    })),
  };
}

function nowText(timeZone: string): string {
  try {
    return `${new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date())} (${timeZone})`;
  } catch {
    return new Date().toISOString();
  }
}

/** F7: the gate's export-buyer settings, or null for a home customer. */
export function exportBuyerOf(
  m: BrainTurnMode,
): { currency: string; unit: string; term: string } | null {
  const e = m.exportPricing;
  return e ? { currency: e.currency, unit: e.unit, term: e.term } : null;
}
