import { Injectable, Logger, Inject, Optional, forwardRef } from '@nestjs/common';
import { aiCallContext } from '../../ai/services/ai-call-context.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  VENDOR_DETECTED_EVENT,
  isVendorSegment,
  type VendorDetectedEvent,
} from '../../vendors/vendor-guard.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  leads,
  leadStates,
  leadEnquiries,
  nurtureSegments,
  nurtureIntents,
  nurtureEngagementStatuses,
} from '../../../core/database/schema/index.js';
import { conversations, messages } from '../../../core/database/schema/conversations.js';
import { conversationEvents } from '../../../core/database/schema/orchestration_events.js';
import { aiMistakes } from '../../../core/database/schema/ai_training.js';
import { segmentPlaybooks } from '../../../core/database/schema/business_rules.js';
import type { LeadNurtureMeta, LeadSegmentSource } from '../../../core/database/schema/leads.js';
import { eq, and, desc, isNull, lte, ne, count, sql } from 'drizzle-orm';
import {
  formatMessageForClassifier,
  normalizeClassificationSlug,
  normalizeConfidence,
  normalizeIntentEntries,
  normalizeNurtureSummary,
  shouldRunNurtureClassify,
  rotateIntentIds,
  expireIntents,
  type ClassifyReason,
} from '../utils/classification-result.util.js';
import { applyEvidenceGate } from '../utils/classification-evidence.util.js';
import { diffSegmentMeta, nurtureMetaMergeSql } from '../utils/nurture-meta-merge.util.js';
import { buildSegmentCorrection, type SegmentCorrectionInput } from '../utils/segment-correction.util.js';
import { recordAiMistake } from '../../ai/utils/ai-mistakes.util.js';
import {
  decideSegmentSwitch,
  humanLabelToSegmentSlug,
  isHumanLocked,
  isRejected,
  resolveSegmentPrecedence,
} from '../utils/segment-decision.util.js';
import {
  buildClassifierContextBlock,
  buildClassifierSystemPrompt,
  buildClassifierUserPrompt,
  type CurrentTypeBy,
} from '../utils/nurture-classifier-prompt.util.js';
import {
  CLASSIFIER_OPERATION,
  effectiveThresholds,
  resolveSegmentClassificationSettings,
} from '../../ai/utils/segment-classification-settings.util.js';
import { StageProgressionService } from '../../leads/stage-progression.service.js';
import { buildSegmentsClassificationPrompt } from '../../ai/services/orchestration-v2/build-segment-classification-prompt.util.js';
import { resolveSegmentClassificationAction } from '../../ai/services/orchestration-v2/resolve-segment-classification-action.util.js';
import {
  isRealPhoneNumber,
  isSegmentAllowedForPhone,
  resolvePhoneBasedSegment,
} from '../../ai/services/orchestration-v2/resolve-phone-based-segment.util.js';
import { buildLeadProfile, displayProfileValue, type ProfileSource } from '../../leads/utils/lead-profile.util.js';

export type ClassificationAction =
  | 'skipped'
  | 'auto_apply'
  | 'provisional'
  | 'candidate'
  | 'conflict'
  | 'locked'
  | 'no_change'
  | 'cleared'
  | 'label_applied';

export interface ClassificationDecision {
  action: ClassificationAction;
  switched: boolean;
  reason: string;
  humanLocked: boolean;
  thresholds: { autoApply: number; provisional: number; mode: 'auto' | 'review' };
  provider: string | null;
  model: string | null;
}

export interface ClassificationResult {
  /** The type on the lead after this run. */
  segmentSlug: string | null;
  /** What the model said. */
  predictedSlug: string | null;
  segmentConfidence: number;
  segmentEvidence: string | null;
  evidenceFound: boolean;
  intents: Array<{ slug: string; confidence: number }>;
  intentSlugsToAdd: string[];
  engagementStatusSlug: string | null;
  nurtureSummary: {
    who: string;
    wants: string;
    stuck: string;
    last_topic: string;
  };
  /** = segmentConfidence (back-compat). */
  confidence: number;
  decision: ClassificationDecision;
}

export interface ClassifyOptions {
  force?: boolean;
  reason?: ClassifyReason;
  /**
   * No writes, no events, no stage moves — the replay uses it. The prompt then also hides the
   * current type, candidate, type labels / tags and the AI summary (the answer being graded).
   */
  dryRun?: boolean;
  /** ai_usage_logs operation (default lead_nurture_classification). */
  operationType?: string;
  /** Replay as-of: only messages up to this time. */
  messagesBefore?: Date;
}

const NURTURE_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    who: { type: 'string' },
    wants: { type: 'string' },
    stuck: { type: 'string' },
    last_topic: { type: 'string' },
  },
  required: ['who', 'wants', 'stuck', 'last_topic'],
} as const;

const INTENTS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: { slug: { type: 'string' }, confidence: { type: 'number' } },
    required: ['slug', 'confidence'],
  },
} as const;

/** Gemini-safe schema (nullable:true, never type:['string','null']); closeObjectSchemas handles Claude. */
export const NURTURE_CLASSIFICATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    segmentSlug: { type: 'string', nullable: true },
    segmentConfidence: { type: 'number' },
    segmentEvidence: { type: 'string' },
    intents: INTENTS_SCHEMA,
    engagementStatusSlug: { type: 'string', nullable: true },
    engagementConfidence: { type: 'number' },
    nurtureSummary: NURTURE_SUMMARY_SCHEMA,
  },
  // Do not list nullable fields as required — Gemini is picky; we normalize nulls in code.
  required: ['segmentConfidence', 'segmentEvidence', 'intents', 'engagementConfidence', 'nurtureSummary'],
} as const;

/** Staff fixed the type: the model classifies intents / status / summary only. */
export const NURTURE_CLASSIFICATION_SUBSET_JSON_SCHEMA = {
  type: 'object',
  properties: {
    intents: INTENTS_SCHEMA,
    engagementStatusSlug: { type: 'string', nullable: true },
    engagementConfidence: { type: 'number' },
    nurtureSummary: NURTURE_SUMMARY_SCHEMA,
  },
  required: ['intents', 'engagementConfidence', 'nurtureSummary'],
} as const;

const MESSAGE_WINDOW = 12;
/** Canonical fact keys shown to the classifier (and to the criteria suggester). */
export const FACT_KEYS = new Set([
  'city',
  'location',
  'product',
  'material',
  'property_type',
  'quantity',
  'qty_sqft',
  'area',
  'role',
  'lead_type',
  'leadType',
  'company',
  'budget',
]);

type SegmentMeta = NonNullable<LeadNurtureMeta['segment']>;
/** Facts a person entered (lead fields, import, the lead record) — the AI may quote these. */
const STAFF_FACT_SOURCES: ReadonlySet<ProfileSource> = new Set<ProfileSource>(['human', 'import', 'record']);

@Injectable()
export class NurtureClassifierService {
  private readonly logger = new Logger(NurtureClassifierService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => StageProgressionService))
    private readonly stageProgression: StageProgressionService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  async classifyInbound(
    organizationId: string,
    leadId: string,
    options?: ClassifyOptions,
  ): Promise<ClassificationResult | null> {
    const reason: ClassifyReason = options?.reason ?? 'inbound';
    const dryRun = options?.dryRun === true;
    // A replay grades the model against the staff type: the prompt must never carry that answer
    // (current type, candidate, type labels / tags, the AI summary written after the decision).
    const hideCurrentType = dryRun;
    const operationType = options?.operationType ?? CLASSIFIER_OPERATION;
    try {
      // 1. Lead — scoped to org so an event orgId mismatch cannot write the wrong tenant.
      const [lead] = await this.db.db
        .select({
          id: leads.id,
          organizationId: leads.organizationId,
          conversationId: leads.conversationId,
          segmentId: leads.segmentId,
          segmentSource: leads.segmentSource,
          nurtureMeta: leads.nurtureMeta,
          intentIds: leads.intentIds,
          engagementStatusId: leads.engagementStatusId,
          nurtureSummary: leads.nurtureSummary,
          segmentClassificationStatus: leads.segmentClassificationStatus,
          phone: leads.phone,
          tags: leads.tags,
          source: leads.source,
          customerData: leads.customerData,
          aiMemory: leads.aiMemory,
          name: leads.name,
          company: leads.company,
        })
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
        .limit(1);

      if (!lead || !lead.conversationId) {
        this.logger.warn(
          `Lead ${leadId} not found for org ${organizationId} (or no conversation) — skip classify.`,
        );
        return null;
      }

      const ai = (await this.aiCore.getSettings(organizationId)) as Record<string, any>;
      const settings = resolveSegmentClassificationSettings(ai);
      const thresholds = effectiveThresholds(ai);
      const meta: LeadNurtureMeta =
        lead.nurtureMeta && typeof lead.nurtureMeta === 'object' ? lead.nurtureMeta : {};
      const segMeta: SegmentMeta = meta.segment ?? {};
      const now = new Date();
      const nowIso = now.toISOString();
      const humanLocked = isHumanLocked(lead.segmentSource);
      const decisionBase = {
        humanLocked,
        thresholds: { autoApply: thresholds.autoApply, provisional: thresholds.provisional, mode: settings.mode },
        provider: thresholds.provider,
        model: thresholds.model,
      };

      // Customer messages so far — the K counter.
      const msgScope = [
        eq(messages.conversationId, lead.conversationId),
        eq(messages.senderType, 'customer'),
        isNull(messages.deletedAt),
        ...(options?.messagesBefore ? [lte(messages.createdAt, options.messagesBefore)] : []),
      ];
      const [countRow] = await this.db.db
        .select({ n: count() })
        .from(messages)
        .where(and(...msgScope));
      const customerMsgCount = Number(countRow?.n ?? 0);
      if (!customerMsgCount) {
        this.logger.warn(`No customer messages for lead ${leadId} — skip classify.`);
        return null;
      }

      // A lead stuck in a type its phone contradicts (e.g. +91 number in International Buyer) is
      // re-classified whatever the cadence says — unless staff set that type: then the AI records
      // the mismatch once (lead page shows it) and does not spend a model call per message on it.
      let currentTypeBlockedByPhone = false;
      if (lead.segmentId && isRealPhoneNumber(lead.phone)) {
        const [currentSeg] = await this.db.db
          .select({ classificationCriteria: nurtureSegments.classificationCriteria })
          .from(nurtureSegments)
          .where(and(eq(nurtureSegments.id, lead.segmentId), eq(nurtureSegments.organizationId, organizationId)))
          .limit(1);
        currentTypeBlockedByPhone = !isSegmentAllowedForPhone(
          lead.phone,
          currentSeg?.classificationCriteria?.phoneRule,
        );
      }
      if (currentTypeBlockedByPhone && humanLocked && !segMeta.phoneMismatchAt && !dryRun) {
        await this.db.db
          .update(leads)
          .set({ nurtureMeta: nurtureMetaMergeSql({ segment: { phoneMismatchAt: nowIso } }) })
          .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
        this.logger.log(`Lead ${leadId}: staff-set type contradicts the phone rule — recorded, not re-classified.`);
      }

      const gate = shouldRunNurtureClassify({
        segmentId: lead.segmentId,
        segmentSource: lead.segmentSource,
        customerMsgCount,
        lastRunMsgCount: segMeta.customerMsgCount,
        reason,
        firstMessages: settings.firstMessages,
        recheckEvery: settings.recheckEveryMessages,
        force: options?.force || (currentTypeBlockedByPhone && !humanLocked),
      });
      if (!gate.run) {
        this.logger.debug(`Skip nurture classify lead=${leadId}: ${gate.why}`);
        return {
          segmentSlug: null,
          predictedSlug: null,
          segmentConfidence: 1,
          segmentEvidence: null,
          evidenceFound: false,
          intents: [],
          intentSlugsToAdd: [],
          engagementStatusSlug: null,
          nurtureSummary: normalizeNurtureSummary(lead.nurtureSummary),
          confidence: 1,
          decision: { ...decisionBase, action: 'skipped', switched: false, reason: gate.why },
        };
      }

      // 2. Vocabulary + the context a person would read before typing the lead.
      const [activeSegments, activeIntents, activeStatuses, playbookRows, convRows, stateRows, enquiryRows, correctionRows] =
        await Promise.all([
          this.db.db
            .select({
              id: nurtureSegments.id,
              slug: nurtureSegments.slug,
              label: nurtureSegments.label,
              description: nurtureSegments.description,
              classificationCriteria: nurtureSegments.classificationCriteria,
            })
            .from(nurtureSegments)
            .where(and(eq(nurtureSegments.organizationId, organizationId), eq(nurtureSegments.isActive, true))),
          this.db.db
            .select({
              id: nurtureIntents.id,
              slug: nurtureIntents.slug,
              label: nurtureIntents.label,
              description: nurtureIntents.description,
            })
            .from(nurtureIntents)
            .where(and(eq(nurtureIntents.organizationId, organizationId), eq(nurtureIntents.isActive, true))),
          this.db.db
            .select({
              id: nurtureEngagementStatuses.id,
              slug: nurtureEngagementStatuses.slug,
              label: nurtureEngagementStatuses.label,
              description: nurtureEngagementStatuses.description,
            })
            .from(nurtureEngagementStatuses)
            .where(
              and(
                eq(nurtureEngagementStatuses.organizationId, organizationId),
                eq(nurtureEngagementStatuses.isActive, true),
              ),
            ),
          this.db.db
            .select({ segmentId: segmentPlaybooks.segmentId, mode: segmentPlaybooks.mode })
            .from(segmentPlaybooks)
            .where(eq(segmentPlaybooks.organizationId, organizationId)),
          this.db.db
            .select({ labels: conversations.labels })
            .from(conversations)
            .where(eq(conversations.id, lead.conversationId))
            .limit(1),
          this.db.db
            .select({ facts: leadStates.facts, extractedData: leadStates.extractedData })
            .from(leadStates)
            .where(eq(leadStates.leadId, lead.id))
            .limit(1),
          this.db.db
            .select({
              requestedName: leadEnquiries.requestedName,
              quantity: leadEnquiries.quantity,
              unit: leadEnquiries.unit,
            })
            .from(leadEnquiries)
            .where(eq(leadEnquiries.leadId, lead.id))
            .orderBy(desc(leadEnquiries.createdAt))
            .limit(1),
          this.db.db
            .select({ metadata: aiMistakes.metadata })
            .from(aiMistakes)
            .where(
              and(
                eq(aiMistakes.organizationId, organizationId),
                eq(aiMistakes.kind, 'segment'),
                ne(aiMistakes.status, 'wont_fix'),
              ),
            )
            .orderBy(desc(aiMistakes.createdAt))
            .limit(8),
        ]);

      if (activeSegments.length === 0 && activeIntents.length === 0 && activeStatuses.length === 0) {
        this.logger.warn(`No active nurture vocabulary for org ${organizationId}, skipping classification.`);
        return null;
      }

      // Map by lowercased slug so "Home_Buyer" still matches home_buyer.
      const segmentMap = new Map(activeSegments.map((s) => [s.slug.toLowerCase(), s]));
      const intentMap = new Map(activeIntents.map((i) => [i.slug.toLowerCase(), i]));
      const statusMap = new Map(activeStatuses.map((s) => [s.slug.toLowerCase(), s]));
      const modeBySegment = new Map(
        (Array.isArray(playbookRows) ? playbookRows : []).map((p) => [p.segmentId, p.mode as string | null]),
      );
      const segmentsForLabel = activeSegments.map((s) => ({
        slug: s.slug.toLowerCase(),
        label: s.label,
        mode: modeBySegment.get(s.id) ?? null,
        labelAliases: s.classificationCriteria?.labelAliases ?? null,
      }));
      const namesAType = (label: string) => humanLabelToSegmentSlug([label], segmentsForLabel) !== null;

      const allowedForPhone = (slug: string | null): boolean =>
        !slug || isSegmentAllowedForPhone(lead.phone, segmentMap.get(slug)?.classificationCriteria?.phoneRule);

      // A phone country code is ground truth — checked BEFORE the model guesses, overrides only the
      // type decision (intents / status / summary still come from the model).
      const phoneMatchSlug = resolvePhoneBasedSegment(
        lead.phone,
        activeSegments.map((s) => ({ slug: s.slug.toLowerCase(), phoneRule: s.classificationCriteria?.phoneRule })),
      );

      const currentSegment = lead.segmentId ? activeSegments.find((s) => s.id === lead.segmentId) : undefined;
      const currentSlugKey = currentSegment ? currentSegment.slug.toLowerCase() : null;

      // 3. Messages: what changed since the last run (first run: the last 12), with 2 agent lines
      // before that for context. Newest 4 customer messages get 2000 chars, the rest 800.
      const windowRows = await this.db.db
        .select({
          senderType: messages.senderType,
          content: messages.content,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, lead.conversationId),
            isNull(messages.deletedAt),
            ...(options?.messagesBefore ? [lte(messages.createdAt, options.messagesBefore)] : []),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(MESSAGE_WINDOW);
      const classifiedAt = segMeta.classifiedAt ? Date.parse(segMeta.classifiedAt) : NaN;
      let window = windowRows;
      if (Number.isFinite(classifiedAt) && reason !== 'replay' && !options?.force) {
        const fresh = windowRows.filter((m) => new Date(m.createdAt).getTime() > classifiedAt);
        const older = windowRows
          .filter((m) => new Date(m.createdAt).getTime() <= classifiedAt && m.senderType === 'user')
          .slice(0, 2);
        if (fresh.length) window = [...fresh, ...older];
      }
      const ordered = [...window].reverse();
      let customerSeen = 0;
      const formattedMessages = [...ordered]
        .reverse()
        .map((m) => {
          const isCustomer = m.senderType === 'customer';
          const max = isCustomer && customerSeen++ < 4 ? 2000 : 800;
          return formatMessageForClassifier(m.senderType, m.content, max);
        })
        .reverse()
        .join('\n');
      const customerTexts = ordered.filter((m) => m.senderType === 'customer').map((m) => String(m.content || ''));

      // 4. Known context: labels, tags, facts (by who entered them), source, enquiry, summary.
      const chatLabels = Array.isArray(convRows?.[0]?.labels) ? convRows[0].labels.map(String) : [];
      const leadTags = Array.isArray(lead.tags) ? lead.tags.map(String) : [];
      const state = stateRows?.[0];
      const profile = buildLeadProfile({
        facts: (state?.facts as Record<string, unknown>) ?? null,
        extractedData: (state?.extractedData as Record<string, unknown>) ?? null,
        customerData: (lead.customerData as Record<string, unknown>) ?? null,
        aiMemory: (lead.aiMemory as Record<string, unknown>) ?? null,
        record: { name: lead.name, company: lead.company, phone: lead.phone },
      });
      // Staff-entered facts can be evidence; AI-extracted ones are shown as such and never are
      // (an extracted role=builder must not confirm itself run after run).
      const staffFacts: Array<[string, string]> = [];
      const aiFacts: Array<[string, string]> = [];
      for (const entry of profile.values()) {
        if (staffFacts.length + aiFacts.length >= 8) break;
        if (!FACT_KEYS.has(entry.key) && !FACT_KEYS.has(entry.sourceKey)) continue;
        const text = displayProfileValue(entry.value).slice(0, 80);
        if (!text) continue;
        (STAFF_FACT_SOURCES.has(entry.source) ? staffFacts : aiFacts).push([entry.key, text]);
      }
      const enquiry = enquiryRows?.[0];
      const enquiryText = enquiry
        ? `"${enquiry.requestedName}"${enquiry.quantity ? ` ${enquiry.quantity}${enquiry.unit ? ` ${enquiry.unit}` : ''}` : ''}`
        : null;
      const memorySummary = hideCurrentType
        ? ''
        : String((lead.aiMemory as Record<string, unknown> | null)?.summary ?? '').slice(0, 800);
      const currentTypeBy: CurrentTypeBy = !currentSegment
        ? null
        : lead.segmentSource === 'human'
          ? 'staff'
          : lead.segmentSource === 'import'
            ? 'import'
            : lead.segmentSource === 'phone'
              ? 'phone'
              : lead.segmentClassificationStatus === 'provisional'
                ? 'ai_provisional'
                : 'ai';
      // The model is told about a type only when a person / import / phone rule set it. Its own
      // earlier guess (current AI type, candidate) stays out: shown back, the model just agrees with
      // itself and the two-run check means nothing.
      const showCurrentType =
        !hideCurrentType && !!currentSegment && (currentTypeBy === 'staff' || currentTypeBy === 'import' || currentTypeBy === 'phone');
      const knownContext = buildClassifierContextBlock({
        chatLabels: hideCurrentType ? chatLabels.filter((l) => !namesAType(l)) : chatLabels,
        leadTags: hideCurrentType ? leadTags.filter((l) => !namesAType(l)) : leadTags,
        staffFacts,
        aiFacts,
        source: lead.source ?? null,
        enquiry: enquiryText,
        summary: memorySummary || null,
        currentType: showCurrentType ? (currentSegment?.label ?? null) : null,
        currentTypeBy: showCurrentType ? currentTypeBy : null,
      });
      const hasOlderSummary = !!memorySummary && Number.isFinite(classifiedAt) && windowRows.length > window.length;
      // Evidence must be a customer line or a staff-confirmed fact — never AI text.
      const haystack = [...customerTexts, ...staffFacts.map(([k, v]) => `${k}=${v}`)].join('\n');

      // 5. Few-shot corrections and rejected types (listed to the model as excluded, and refused in
      // validation even if it names one anyway).
      const corrections = (Array.isArray(correctionRows) ? correctionRows : [])
        .map((r) => (r.metadata ?? {}) as Record<string, unknown>)
        .filter((m) => typeof m.excerpt === 'string' && m.excerpt && typeof m.humanSlug === 'string')
        .map((m) => ({
          excerpt: String(m.excerpt),
          humanSlug: String(m.humanSlug),
          aiSlug: typeof m.aiSlug === 'string' ? m.aiSlug : null,
        }));
      const rejectedSlugs = activeSegments
        .map((s) => s.slug.toLowerCase())
        .filter((slug) => isRejected(segMeta.rejected, slug, now));

      // Org-level system prompt (same text for every lead → prefix-cached); lead text in the user prompt.
      const segmentsPrompt = buildSegmentsClassificationPrompt(activeSegments);
      const intentsPrompt = activeIntents
        .map((i) => `- ${i.slug} (${i.label}): ${i.description || 'No description'}`)
        .join('\n');
      const statusesPrompt = activeStatuses
        .map((s) => `- ${s.slug} (${s.label}): ${s.description || 'No description'}`)
        .join('\n');

      const useSubset = humanLocked && !dryRun;
      const systemPrompt = buildClassifierSystemPrompt({ segmentsPrompt, intentsPrompt, statusesPrompt, corrections });
      const userPrompt = buildClassifierUserPrompt({
        knownContext,
        messages: formattedMessages,
        hasOlderSummary,
        lockedLabel: useSubset ? (currentSegment?.label ?? 'set by staff') : null,
        excludedSlugs: hideCurrentType ? [] : rejectedSlugs,
      });
      const schema = useSubset ? NURTURE_CLASSIFICATION_SUBSET_JSON_SCHEMA : NURTURE_CLASSIFICATION_JSON_SCHEMA;

      // 6. Model
      // R2: the usage row carries the lead. Runs inside the reply turn's context when called
      // from there; otherwise this is the whole context.
      let raw: Record<string, unknown> | null = null;
      try {
        raw = await aiCallContext.run(
          {
            ...(aiCallContext.getStore() ?? {}),
            organizationId,
            leadId,
            conversationId: lead.conversationId ?? null,
          },
          () =>
            this.aiCore.generateStructured<Record<string, unknown>>(
              organizationId,
              operationType,
              userPrompt,
              schema as unknown as Record<string, any>,
              systemPrompt,
              'low',
            ),
        );
      } catch (llmErr: any) {
        const message = String(llmErr?.message || llmErr).slice(0, 200);
        this.logger.warn(`Nurture classifier model call failed lead=${leadId}: ${message}`);
        if (!dryRun) {
          await this.db.db
            .update(leads)
            .set({ nurtureMeta: nurtureMetaMergeSql({ segment: { lastError: { at: nowIso, message } } }) })
            .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
          await this.logEvent(organizationId, leadId, lead.conversationId, { error: message, reason });
        }
        return null;
      }

      const modelConfidence = normalizeConfidence(raw?.segmentConfidence ?? raw?.confidence);
      const nurtureSummary = normalizeNurtureSummary(raw?.nurtureSummary);
      const intentEntries = normalizeIntentEntries(raw?.intents ?? raw?.intentSlugsToAdd);
      const segmentSlugCandidate = useSubset ? null : normalizeClassificationSlug(raw?.segmentSlug);
      const statusSlugCandidate = normalizeClassificationSlug(raw?.engagementStatusSlug);
      const rawEvidence = typeof raw?.segmentEvidence === 'string' ? raw.segmentEvidence.trim().slice(0, 160) : '';

      // 7. Validate against the vocabulary; phone rule first (never gated); then the evidence gate.
      // A slug staff rejected in the last 30 days is invalid even when the model names it.
      const rejectedGuess = !!segmentSlugCandidate && !hideCurrentType && rejectedSlugs.includes(segmentSlugCandidate);
      const llmSegmentSlug =
        segmentSlugCandidate &&
        segmentMap.has(segmentSlugCandidate) &&
        allowedForPhone(segmentSlugCandidate) &&
        !rejectedGuess
          ? segmentSlugCandidate
          : null;
      let segmentConfidence: number;
      let segmentEvidence: string | null;
      let evidenceFound: boolean;
      if (phoneMatchSlug) {
        segmentConfidence = 1;
        segmentEvidence = 'phone country code';
        evidenceFound = true;
      } else {
        const gated = applyEvidenceGate({
          confidence: modelConfidence,
          evidence: rawEvidence || null,
          haystack,
          provisionalThreshold: thresholds.provisional,
          requireEvidence: settings.requireEvidence,
        });
        segmentConfidence = llmSegmentSlug ? gated.confidence : modelConfidence;
        segmentEvidence = rawEvidence || null;
        evidenceFound = gated.evidenceFound;
      }
      const validatedSegmentSlug = phoneMatchSlug ?? llmSegmentSlug;
      const validatedIntents = intentEntries.filter((i) => intentMap.has(i.slug));
      const validatedIntentSlugs = validatedIntents.map((i) => i.slug);
      const validatedStatusSlug = statusSlugCandidate && statusMap.has(statusSlugCandidate) ? statusSlugCandidate : null;

      // 8. Decision chain.
      // Review mode: the model's guesses are applied as Likely only. A phone match is deterministic
      // and still confirmed outright.
      const autoApply = settings.mode === 'review' && !phoneMatchSlug ? 1.01 : thresholds.autoApply;
      const provisional = thresholds.provisional;
      const updateData: Record<string, unknown> = {
        updatedAt: now,
        nurtureSummary: { ...nurtureSummary, updated_at: nowIso },
      };
      const nextSeg: Record<string, unknown> = { ...segMeta, classifiedAt: nowIso, customerMsgCount };
      delete nextSeg.lastError;
      let action: ClassificationAction = 'no_change';
      let switched = false;
      let confirmedNow = false;
      let decisionReason = rejectedGuess ? `model named ${segmentSlugCandidate}, rejected by staff (30 days); ` : '';
      let finalSegmentSlug: string | null = currentSlugKey;
      let correctionToLog: SegmentCorrectionInput | null = null;
      const writeSegment = (
        slug: string,
        source: LeadSegmentSource,
        status: 'provisional' | null,
        extra: Record<string, unknown>,
      ) => {
        updateData.segmentId = segmentMap.get(slug)!.id;
        updateData.segmentClassificationStatus = status;
        updateData.segmentSource = source;
        Object.assign(nextSeg, { provider: thresholds.provider, model: thresholds.model }, extra);
        delete nextSeg.candidate;
        delete nextSeg.conflict;
        delete nextSeg.labelIgnored;
        delete nextSeg.phoneMismatchAt;
        switched = true;
        finalSegmentSlug = slug;
      };

      const segmentAction = resolveSegmentClassificationAction({
        currentSlug: currentSlugKey,
        nextSlug: validatedSegmentSlug,
        confidence: segmentConfidence,
        autoApplyThreshold: autoApply,
        provisionalThreshold: provisional,
      });
      const humanLabel = hideCurrentType ? null : humanLabelToSegmentSlug([...chatLabels, ...leadTags], segmentsForLabel);
      const humanLabelSlug = humanLabel && allowedForPhone(humanLabel.slug) ? humanLabel.slug : null;
      const labelRejected = !!humanLabelSlug && isRejected(segMeta.rejected, humanLabelSlug, now);
      const precedence = resolveSegmentPrecedence({
        humanLabelSlug: labelRejected ? null : humanLabelSlug,
        segmentSource: lead.segmentSource ?? null,
        currentSlug: currentSlugKey,
        aiSlug: llmSegmentSlug,
      });

      const currentBlockedByPhone = !!currentSlugKey && !allowedForPhone(currentSlugKey);
      if (currentBlockedByPhone && !humanLocked) {
        updateData.segmentId = null;
        updateData.segmentClassificationStatus = null;
        updateData.segmentSource = null;
        nextSeg.previousSegmentId = null;
        action = 'cleared';
        decisionReason += 'current type contradicts the phone country code';
        finalSegmentSlug = null;
      }

      if (humanLabel && humanLabelSlug && labelRejected && !humanLocked) {
        // "Not this type" (30 days) beats an older label / tag that still names it — otherwise the
        // rejected type would come straight back and the vendor profile with it.
        nextSeg.labelIgnored = { slug: humanLabelSlug, signal: humanLabel.signal, at: nowIso };
        decisionReason += `label "${humanLabel.signal}" names a type staff rejected (30 days) — ignored; `;
      } else if (humanLabel && humanLabelSlug && !humanLocked && humanLabelSlug !== currentSlugKey) {
        // A chat label / lead tag IS a staff decision: human label > human type > AI (precedence
        // winner), so it replaces an AI-set type too — logged as a correction the model learns from.
        const replacedAiType = !!currentSegment && !currentBlockedByPhone;
        writeSegment(humanLabelSlug, 'human', null, {
          confidence: 1,
          evidence: `label:${humanLabel.signal}`,
          evidenceFound: true,
          humanSetAt: nowIso,
          humanSetBy: null,
          previousSegmentId: null,
        });
        action = 'label_applied';
        decisionReason += replacedAiType
          ? `label "${humanLabel.signal}" names the type (replaces the AI's ${currentSlugKey})`
          : `label "${humanLabel.signal}" names the type`;
        if (replacedAiType && currentSegment) {
          correctionToLog = {
            organizationId,
            leadId,
            conversationId: lead.conversationId,
            prevSlug: currentSlugKey,
            prevLabel: currentSegment.label,
            nextSlug: humanLabelSlug,
            nextLabel: segmentMap.get(humanLabelSlug)!.label,
            nextSegmentId: segmentMap.get(humanLabelSlug)!.id,
            aiConfidence: segMeta.confidence,
            aiEvidence: segMeta.evidence,
            provider: segMeta.provider,
            model: segMeta.model,
            customerMessages: customerTexts,
            now,
          };
        }
      }
      if (precedence.conflict && !humanLocked && llmSegmentSlug) {
        nextSeg.conflict = {
          aiSlug: llmSegmentSlug,
          aiSegmentId: segmentMap.get(llmSegmentSlug)!.id,
          aiConfidence: segmentConfidence,
          humanSignal: `label:${humanLabel!.signal}`,
          humanSlug: humanLabelSlug,
          evidence: segmentEvidence,
          at: nowIso,
        };
        if (action !== 'label_applied') {
          action = 'conflict';
          decisionReason += `AI says ${llmSegmentSlug}, staff label says ${humanLabelSlug}`;
        }
      } else if (humanLabelSlug) {
        delete nextSeg.conflict;
      }

      if (humanLocked) {
        action = 'locked';
        decisionReason = 'type set by staff: intents, status and summary only';
      } else if (action === 'label_applied' || action === 'conflict') {
        // decided above
      } else if (phoneMatchSlug && phoneMatchSlug !== currentSlugKey) {
        // Ground truth: no margin, no candidate, applied at once.
        writeSegment(phoneMatchSlug, 'phone', null, {
          confidence: 1,
          evidence: 'phone country code',
          evidenceFound: true,
          previousSegmentId: null,
        });
        action = 'auto_apply';
        decisionReason += 'phone country code matches the type rule';
      } else if (segmentAction.action === 'auto_apply' || segmentAction.action === 'provisional') {
        const sw = decideSegmentSwitch({
          currentSlug: currentBlockedByPhone ? null : currentSlugKey,
          currentConfidence: segMeta.confidence ?? 0,
          currentSource: lead.segmentSource ?? null,
          currentProvisional: lead.segmentClassificationStatus === 'provisional',
          nextSlug: validatedSegmentSlug,
          nextConfidence: segmentConfidence,
          candidate: segMeta.candidate ?? null,
          margin: settings.switchMargin,
          now,
        });
        if (sw.switch) {
          const status = segmentAction.action === 'provisional' ? 'provisional' : null;
          writeSegment(validatedSegmentSlug!, 'ai', status, {
            confidence: segmentConfidence,
            evidence: segmentEvidence,
            evidenceFound,
            previousSegmentId:
              status === 'provisional'
                ? lead.segmentClassificationStatus === 'provisional'
                  ? (segMeta.previousSegmentId ?? null)
                  : (lead.segmentId ?? null)
                : null,
          });
          action = segmentAction.action;
          decisionReason += `${segmentAction.reason} ${sw.reason}`;
        } else {
          if (sw.candidate) nextSeg.candidate = sw.candidate;
          else delete nextSeg.candidate;
          action = sw.candidate ? 'candidate' : action;
          decisionReason += sw.reason;
        }
      } else if (segmentAction.action === 'no_change') {
        if (validatedSegmentSlug === currentSlugKey) {
          delete nextSeg.candidate;
          if (lead.segmentClassificationStatus === 'provisional' && segmentConfidence >= autoApply) {
            // Re-confirmed the same type at high confidence — clear the review flag in place.
            updateData.segmentClassificationStatus = null;
            nextSeg.previousSegmentId = null;
            action = 'auto_apply';
            confirmedNow = true;
            decisionReason += 'provisional type confirmed in place';
          } else {
            decisionReason += segmentAction.reason;
          }
          if (validatedSegmentSlug) {
            nextSeg.confidence = segmentConfidence;
            nextSeg.evidence = segmentEvidence;
            nextSeg.evidenceFound = evidenceFound;
          }
        } else {
          decisionReason += segmentAction.reason;
        }
      } else if (segmentAction.action === 'ask_clarifying') {
        if (validatedSegmentSlug && validatedSegmentSlug !== currentSlugKey) {
          // A low-confidence (or evidence-less) guess is remembered as a candidate only.
          const prev = segMeta.candidate;
          nextSeg.candidate = {
            slug: validatedSegmentSlug,
            confidence: segmentConfidence,
            at: nowIso,
            runs: prev?.slug === validatedSegmentSlug ? prev.runs + 1 : 1,
          };
          action = 'candidate';
        }
        decisionReason += segmentAction.reason;
      }
      decisionReason = decisionReason.trim().replace(/;$/, '');

      // 9. Intents: newest last, re-detected ones refresh, expiry after 90 days.
      const currentIntentIds = Array.isArray(lead.intentIds)
        ? (lead.intentIds as string[]).filter((id) => typeof id === 'string')
        : [];
      const detectedIds = validatedIntentSlugs.map((slug) => intentMap.get(slug)!.id);
      const seenNow = Object.fromEntries(detectedIds.map((id) => [id, nowIso]));
      const rotated = expireIntents(
        rotateIntentIds(currentIntentIds, detectedIds, 20),
        { ...(meta.intents ?? {}), ...seenNow },
        now,
        90,
      );
      updateData.intentIds = rotated.ids;
      if (validatedStatusSlug) updateData.engagementStatusId = statusMap.get(validatedStatusSlug)!.id;
      // Only the keys this run changed are merged into nurture_meta (people write it too).
      const segDiff = diffSegmentMeta(segMeta as Record<string, unknown>, nextSeg);
      updateData.nurtureMeta = nurtureMetaMergeSql({ segment: segDiff.patch, segmentRemove: segDiff.remove, intents: rotated.seenAt });

      this.logger.log(
        `Nurture classifier ok lead=${leadId} predicted=${validatedSegmentSlug ?? 'null'}${phoneMatchSlug ? ' (phone match)' : ''} action=${action} evidenceFound=${evidenceFound} status=${validatedStatusSlug} intents=${validatedIntentSlugs.join(',')} confidence=${segmentConfidence.toFixed(2)} trigger=${reason}`,
      );

      const decision: ClassificationDecision = { ...decisionBase, action, switched, reason: decisionReason };
      const result: ClassificationResult = {
        segmentSlug: finalSegmentSlug,
        predictedSlug: validatedSegmentSlug,
        segmentConfidence,
        segmentEvidence,
        evidenceFound,
        intents: validatedIntents,
        intentSlugsToAdd: validatedIntentSlugs,
        engagementStatusSlug: validatedStatusSlug,
        nurtureSummary,
        confidence: segmentConfidence,
        decision,
      };
      if (dryRun) return result;

      // The row was read before the model call: a type staff set meanwhile wins. The segment
      // columns are written only while segment_source is still not 'human'.
      const touchesSegment =
        updateData.segmentId !== undefined ||
        updateData.segmentSource !== undefined ||
        updateData.segmentClassificationStatus !== undefined;
      let written = true;
      if (touchesSegment) {
        const rows = await this.db.db
          .update(leads)
          .set(updateData)
          .where(
            and(
              eq(leads.id, leadId),
              eq(leads.organizationId, organizationId),
              sql`${leads.segmentSource} IS DISTINCT FROM 'human'`,
            ),
          )
          .returning({ id: leads.id });
        written = Array.isArray(rows) && rows.length > 0;
      } else {
        await this.db.db
          .update(leads)
          .set(updateData)
          .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
      }
      if (!written) {
        this.logger.log(`Nurture classifier lead=${leadId}: staff set the type during the run — type write skipped.`);
        const { segmentId: _s, segmentSource: _src, segmentClassificationStatus: _st, ...rest } = updateData;
        rest.nurtureMeta = nurtureMetaMergeSql({ segment: { classifiedAt: nowIso, customerMsgCount }, intents: rotated.seenAt });
        await this.db.db
          .update(leads)
          .set(rest)
          .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
        action = 'locked';
        switched = false;
        confirmedNow = false;
        correctionToLog = null;
        decisionReason = 'type set by staff while the AI was classifying';
        result.segmentSlug = currentSlugKey;
        result.decision = { ...decisionBase, humanLocked: true, action, switched, reason: decisionReason };
      }

      await this.logEvent(organizationId, leadId, lead.conversationId, {
        predictedSlug: validatedSegmentSlug,
        confidence: segmentConfidence,
        evidenceFound,
        action,
        reason: decisionReason,
        humanLocked: humanLocked || !written,
        provider: thresholds.provider,
        model: thresholds.model,
        trigger: reason,
      });

      if (correctionToLog) {
        await recordAiMistake(this.db.db, buildSegmentCorrection(correctionToLog));
      }

      // Typed as a vendor / supplier (confirmed, not a guess): put the lead on the vendor list —
      // when the type changed this run, or a provisional vendor type was just confirmed in place.
      const effectiveSegmentId = (updateData.segmentId as string | null | undefined) ?? lead.segmentId;
      const typeChanged = updateData.segmentId !== undefined && updateData.segmentId !== lead.segmentId;
      if (
        this.events &&
        written &&
        effectiveSegmentId &&
        updateData.segmentClassificationStatus !== 'provisional' &&
        (typeChanged || confirmedNow) &&
        (await isVendorSegment(this.db, organizationId, effectiveSegmentId as string))
      ) {
        const evt: VendorDetectedEvent = { organizationId, leadId, via: 'customer_type' };
        this.events.emit(VENDOR_DETECTED_EVENT, evt);
      }

      for (const intent of validatedIntents) {
        try {
          await this.stageProgression.evaluate(organizationId, leadId, {
            trigger: 'nurture_intent',
            nurtureIntentSlug: intent.slug,
            confidence: intent.confidence,
          });
        } catch (progErr: any) {
          this.logger.warn(`Stage progression after nurture classify failed: ${progErr?.message}`);
        }
      }

      return result;
    } catch (err: any) {
      this.logger.error(
        `Failed nurture classification for lead ${leadId}: ${err?.message || err}`,
        err?.stack,
      );
      return null;
    }
  }

  /** One conversation_events row per run — the accuracy view, Agent Watch and the lead panel read it. */
  private async logEvent(
    organizationId: string,
    leadId: string,
    conversationId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.db.db.insert(conversationEvents).values({
        organizationId,
        leadId,
        conversationId,
        eventType: 'classification',
        payload,
      });
    } catch (err: any) {
      this.logger.warn(`classification event not written for lead ${leadId}: ${err?.message || err}`);
    }
  }
}
