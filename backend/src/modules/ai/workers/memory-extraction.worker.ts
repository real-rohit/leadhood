import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger, Inject, Optional, forwardRef } from '@nestjs/common';
import { LeadFieldsService } from '../../leads/lead-fields/lead-fields.service.js';
import { buildLeadProfile } from '../../leads/utils/lead-profile.util.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leads,
  leadStates,
  leadActivities,
  leadNotes,
} from '../../../core/database/schema/leads.js';
import { conversations, messages } from '../../../core/database/schema/conversations.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import {
  boundMemoryInput,
  buildMemoryInput,
  classifyMessage,
  messageText,
  type TaskRemark,
} from '../utils/memory-input.util.js';
import { customIntents } from '../../../core/database/schema/business_rules.js';
import { intentForStageRules, pausedChatIntentText } from '../utils/paused-chat-intent.util.js';
import { FORCED_CLASSIFY_REASONS } from '../constants/lead-context-events.js';
import { AiOperationsService } from '../services/ai-operations.service.js';
import { eq, and, gt, sql, or, desc, isNull } from 'drizzle-orm';
import { DeterministicExtractionService } from '../services/deterministic-extraction.service.js';
import { SalesMemoryExtractorService } from '../services/sales-memory-extractor.service.js';
import {
  buildLeadColumnUpdatesFromExtractedData,
  EXTRACTED_FIELD_LEAD_COLUMNS,
  promoteCustomerPhoneToLead,
} from '../../leads/utils/lead-column-sync.util.js';
import { RuleAutoHealService } from '../services/rule-auto-heal.service.js';
import { shouldReplaceLeadName } from '../../leads/utils/lead-name.util.js';
import { preserveSocialIdentityMemory } from '../../leads/utils/phone.util.js';
import { SocialWhatsAppMergeService } from '../../leads/services/social-whatsapp-merge.service.js';
import { StageProgressionService } from '../../leads/stage-progression.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { shouldTriggerHighValueHandoff } from '../../leads/utils/high-value-deal.util.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { resolveFollowupPolicy } from '../../followups/utils/resolve-followup-policy.util.js';
import { MEMORY_EXTRACT_JOB, type MemoryExtractJobData } from '../utils/memory-extraction-job.util.js';
import { NurtureClassifierService } from '../../nurture/services/nurture-classifier.service.js';

/** metadata.remarksUpdatedAt as timestamptz, NULL unless it looks like an ISO date (the cast would throw otherwise). */
const REMARKS_UPDATED_AT_TS = sql`CASE WHEN (${tasks.metadata}->>'remarksUpdatedAt') ~ '^\\d{4}-\\d{2}-\\d{2}' THEN (${tasks.metadata}->>'remarksUpdatedAt')::timestamptz END`;

@Processor('memory-extraction')
export class MemoryExtractionWorker extends WorkerHost {
  private readonly logger = new Logger(MemoryExtractionWorker.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly memoryExtractor: DeterministicExtractionService,
    private readonly salesMemoryExtractor: SalesMemoryExtractorService,
    @Inject(forwardRef(() => RuleAutoHealService))
    private readonly ruleAutoHeal: RuleAutoHealService,
    @Inject(forwardRef(() => SocialWhatsAppMergeService))
    private readonly socialWhatsAppMerge: SocialWhatsAppMergeService,
    @Inject(forwardRef(() => StageProgressionService))
    private readonly stageProgression: StageProgressionService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional()
    @Inject(forwardRef(() => NurtureClassifierService))
    private readonly nurtureClassifier?: NurtureClassifierService,
    @Optional()
    @Inject(forwardRef(() => AiOperationsService))
    private readonly aiOperations?: AiOperationsService,
  ) {
    super();
  }

  async process(job: Job) {
    // 'extract' is the name the resolver / listener used before 2 Nov 2026 — jobs queued under it
    // before this deploy still run.
    if (job.name === MEMORY_EXTRACT_JOB || job.name === 'extract') {
      await this.processMemoryExtraction(job.data);
    } else if (job.name === 'rule-auto-heal-cron') {
      this.logger.debug('Executing rule auto-heal cron job...');
      await this.ruleAutoHeal.autoHealRules();
    }
  }

  private async processMemoryExtraction(
    data: Partial<MemoryExtractJobData> & { conversationId: string; organizationId: string },
  ) {
    const { conversationId, organizationId } = data;
    this.logger.debug(
      `Processing memory extraction for conversation ${conversationId}`,
    );

    // The lead of this conversation — the same one the reply engine reads (newest, not deleted).
    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(leads.updatedAt))
      .limit(1);

    if (!lead) {
      this.logger.warn(`No lead found for conversation ${conversationId}`);
      return;
    }

    // Kill switch (AI Orchestration → Lead memory & task briefs): off = only an automated follow-up
    // send refreshes the summary (the behaviour prod had until 2 Nov 2026). A job queued without a
    // trigger (old queue entries) counts as a follow-up refresh.
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const policy = resolveFollowupPolicy(org?.settings as Record<string, unknown> | undefined);
    const trigger = data.trigger ?? 'followup';
    if (trigger !== 'followup' && !policy.memoryRefreshOnMessages) {
      this.logger.debug(
        `memoryRefreshOnMessages off — skipping ${trigger} extraction for ${conversationId}`,
      );
      return;
    }

    const currentMemory = (lead.aiMemory || {}) as Record<string, any>;
    const lastUpdatedStr = currentMemory.last_updated;
    // A lead without a summary yet starts FIRST_RUN_LOOKBACK_MS back, not at the epoch: its first
    // run must not read years of chat (and boundMemoryInput caps what it does read).
    const lastUpdated = lastUpdatedStr
      ? new Date(lastUpdatedStr)
      : new Date(Date.now() - MemoryExtractionWorker.FIRST_RUN_LOOKBACK_MS);

    // Messages new since the last summary, or changed since (a voice note / call recording whose
    // transcript was saved later is an update to an older row).
    const recentMessages = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          or(gt(messages.createdAt, lastUpdated), gt(messages.updatedAt, lastUpdated)),
        ),
      )
      .orderBy(messages.createdAt);

    // Fetch corresponding leadState
    const [leadState] = await this.db.db
      .select({
        extractedData: leadStates.extractedData,
        facts: leadStates.facts,
      })
      .from(leadStates)
      .where(eq(leadStates.leadId, lead.id));

    // Calls logged on the lead since the last summary (§10ba) — summarised with the chat.
    // Also calls of the last 14 days whose transcript arrived after they were summarised: a call
    // row gets its transcript later and has no updated_at, so summarised ids are kept in memory.
    const summarisedCallIds = new Set<string>(
      Array.isArray(currentMemory.summarized_call_ids) ? currentMemory.summarized_call_ids : [],
    );
    const callLogs = (
      await this.db.db
        .select({
          id: leadActivities.id,
          description: leadActivities.description,
          metadata: leadActivities.metadata,
          createdAt: leadActivities.createdAt,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.leadId, lead.id),
            eq(leadActivities.type, 'call'),
            or(
              gt(leadActivities.createdAt, lastUpdated),
              and(
                gt(leadActivities.createdAt, new Date(Date.now() - 14 * 24 * 3600_000)),
                sql`${leadActivities.metadata} ? 'transcript'`,
              ),
            ),
          ),
        )
    ).filter((c) => c.createdAt > lastUpdated || !summarisedCallIds.has(c.id));
    const newLeadNotes = await this.db.db
      .select({ content: leadNotes.content, createdAt: leadNotes.createdAt })
      .from(leadNotes)
      .where(and(eq(leadNotes.leadId, lead.id), gt(leadNotes.createdAt, lastUpdated)));

    // Remarks our team wrote on the lead's tasks since the last summary (metadata.remarks /
    // completionRemark) — team context like a note.
    const remarkRows = await this.db.db
      .select({
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        completedAt: tasks.completedAt,
        metadata: tasks.metadata,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.leadId, lead.id),
          isNull(tasks.deletedAt),
          sql`COALESCE(${tasks.taskType}, '') NOT IN ('fms', 'help_slip')`,
          or(
            // Guarded cast: a remarksUpdatedAt that is not an ISO date (hand-edited / legacy) must
            // not make the whole query throw.
            // A Date inside raw sql`` breaks postgres-js; pass an ISO string and cast.
            sql`${REMARKS_UPDATED_AT_TS} > ${lastUpdated.toISOString()}::timestamptz`,
            and(gt(tasks.completedAt, lastUpdated), sql`${tasks.metadata} ? 'completionRemark'`),
          ),
        ),
      )
      .orderBy(sql`COALESCE(${REMARKS_UPDATED_AT_TS}, ${tasks.completedAt}) DESC`)
      .limit(10);
    const taskRemarks: TaskRemark[] = [];
    for (const t of remarkRows) {
      const meta = (t.metadata || {}) as Record<string, unknown>;
      const remarksAt = typeof meta.remarksUpdatedAt === 'string' ? new Date(meta.remarksUpdatedAt) : null;
      if (remarksAt && remarksAt > lastUpdated && typeof meta.remarks === 'string' && meta.remarks.trim()) {
        taskRemarks.push({ title: t.title, remark: meta.remarks, kind: 'remark', at: remarksAt });
      }
      if (
        t.completedAt &&
        t.completedAt > lastUpdated &&
        typeof meta.completionRemark === 'string' &&
        meta.completionRemark.trim()
      ) {
        taskRemarks.push({ title: t.title, remark: meta.completionRemark, kind: 'completion', at: t.completedAt });
      }
    }

    // Staff saved lead fields / a label / intents: the customer type classifier re-reads the lead
    // now, whether or not anything new was said (the summary itself needs new lines).
    const forcedReason = FORCED_CLASSIFY_REASONS.has(String(data.reason))
      ? (data.reason as 'facts' | 'staff_edit' | 'labels')
      : null;

    // A call, note or task remark on its own (no new chat) still updates the summary.
    if (
      recentMessages.length === 0 &&
      callLogs.length === 0 &&
      newLeadNotes.length === 0 &&
      taskRemarks.length === 0
    ) {
      if (forcedReason && this.nurtureClassifier) {
        try {
          await this.nurtureClassifier.classifyInbound(organizationId, lead.id, { reason: forcedReason });
        } catch (clsErr: any) {
          this.logger.warn(`Nurture classify after ${forcedReason} failed: ${clsErr?.message || clsErr}`);
        }
      } else {
        this.logger.debug(`Nothing new to summarize for conversation ${conversationId}`);
      }
      return;
    }
    // Each line labelled by who/what it is (customer / ai / agent / internal_note / call_recording /
    // call_log / system_event) — see memory-input.util.ts.
    const bounded = boundMemoryInput(
      buildMemoryInput(recentMessages as any, callLogs as any, newLeadNotes as any, taskRemarks),
    );
    if (bounded.dropped) {
      this.logger.warn(
        `Memory input for ${conversationId} bounded: ${bounded.dropped} oldest line(s) left out of this run`,
      );
    }
    const formattedMessages = bounded.lines.map((l) => ({
      role: l.role,
      content: l.content,
    }));
    // Coverage watermark: last_updated becomes the newest timestamp this run actually read, not
    // "now" — a message that arrives while the run is in flight is picked up by the next run.
    const coverageUntil = MemoryExtractionWorker.coverageUntil([
      ...recentMessages.flatMap((m) => [m.createdAt, m.updatedAt]),
      ...callLogs.map((c) => c.createdAt),
      ...newLeadNotes.map((n) => n.createdAt),
      ...taskRemarks.map((r) => r.at),
    ]);

    try {
      // JIT Fallback & Initialization: Load facts from lead_states, fallback to lead.aiMemory if empty
      const currentFacts = leadState?.extractedData || {};
      const factKeys = [
        'budget',
        'location',
        'timeline',
        'property_type',
        'contact_name',
      ];
      for (const key of factKeys) {
        if (
          (currentFacts[key] === undefined || currentFacts[key] === null) &&
          currentMemory[key] !== undefined &&
          currentMemory[key] !== null
        ) {
          currentFacts[key] = currentMemory[key];
          if (currentMemory[`${key}_confidence`] !== undefined) {
            currentFacts[`${key}_confidence`] =
              currentMemory[`${key}_confidence`];
          }
        }
      }

      // 1. Extract and merge Operational Facts (SOT: leadStates.extractedData)
      const newFacts = await this.memoryExtractor.extractData(
        organizationId,
        currentFacts,
        formattedMessages,
      );

      // 2. Extract and merge Qualitative Memory (SOT: leads.aiMemory)
      let newMemory = currentMemory;
      try {
        newMemory = await this.salesMemoryExtractor.extractSalesMemory(
          organizationId,
          lead.id,
          conversationId,
          currentMemory,
          formattedMessages,
          { coverageUntil, trigger },
        );
      } catch (salesErr: any) {
        this.logger.warn(
          `Sales memory extraction failed, continuing with deterministic memory: ${salesErr.message}`,
        );
      }

      // Stage progression is deterministic via StageProgressionService (no name ilike / auto-create).
      // The message intent (sales_intent rules) comes from message analysis: on the live turn for
      // chats the AI answers, here for chats the team handles (paused) — one small call per batch.
      // Voice notes count by their transcript ("[Audio]" is not what the customer said).
      const recentCustomerText = recentMessages
        .filter((m) => m.senderType === 'customer')
        .map((m) => messageText(m.content, m.metadata as Record<string, any> | null))
        .join('\n');
      const pausedIntent = await this.analyzePausedChatIntent(organizationId, conversationId, lead, recentMessages, leadState);
      if (pausedIntent) {
        newFacts.intent = pausedIntent.intent;
        newFacts.intent_confidence = pausedIntent.confidence;
      }

      // Sync Shield Checks: Protect human agent manual name and value changes from AI overwrites
      // Buying-signal fields are written by the reply engine while this extraction runs (§10az) —
      // take them from the row as it is NOW, so this whole-object write never rolls them back.
      const [freshSignals] = await this.db.db
        .select({
          score: sql<unknown>`${leads.aiMemory}->'buying_signals'`,
          hits: sql<unknown>`${leads.aiMemory}->'buying_signal_hits'`,
        })
        .from(leads)
        .where(eq(leads.id, lead.id))
        .limit(1);
      const mergedMemory: Record<string, any> = { ...newMemory };
      const transcribedNow = callLogs
        .filter((c) => (c.metadata as Record<string, unknown> | null)?.transcript)
        .map((c) => c.id);
      mergedMemory.summarized_call_ids = [...new Set([...summarisedCallIds, ...transcribedNow])].slice(-300);
      if (freshSignals?.hits != null) {
        mergedMemory.buying_signals = freshSignals.score;
        mergedMemory.buying_signal_hits = freshSignals.hits;
      } else {
        // No configured-signal evidence yet: drop any legacy LLM-guessed number.
        delete mergedMemory.buying_signals;
      }
      const leadUpdateData: any = {
        aiMemory: preserveSocialIdentityMemory(mergedMemory as any, currentMemory),
      };

      // Sync name when current display name is unreliable (placeholder/mojibake/business)
      if (
        newFacts.contact_name &&
        newFacts.contact_name.toLowerCase() !== 'null' &&
        shouldReplaceLeadName(lead.name, newFacts.contact_name)
      ) {
        leadUpdateData.name = newFacts.contact_name;
      }

      // Sync value if currently 0 (Human shield check)
      const rawBudget = newFacts.budget || newMemory?.budget;
      const parseBudgetText = (budgetStr: string): number => {
        if (!budgetStr) return 0;
        let clean = budgetStr.toLowerCase();
        clean = clean.replace(/[₹$,]/g, '').trim();

        // Handle ranges like "25000-30000" or "25000 to 30000"
        const rangeMatch = clean.match(
          /(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)/,
        );
        if (rangeMatch) {
          const low = parseFloat(rangeMatch[1]);
          const high = parseFloat(rangeMatch[2]);
          return (low + high) / 2;
        }

        // Handle suffixes like "k" or "lakh" or "l"
        let multiplier = 1;
        if (clean.includes('k') || clean.includes('thousand')) {
          multiplier = 1000;
          clean = clean.replace(/(?:k|thousand)/g, '');
        } else if (
          clean.includes('lakh') ||
          clean.includes('l') ||
          clean.includes('lacs')
        ) {
          multiplier = 100000;
          clean = clean.replace(/(?:lakh|l|lacs)/g, '');
        } else if (clean.includes('cr') || clean.includes('crore')) {
          multiplier = 10000000;
          clean = clean.replace(/(?:cr|crore)/g, '');
        }

        // Extract first number
        const numMatch = clean.match(/(\d+(?:\.\d+)?)/);
        if (numMatch) {
          const num = parseFloat(numMatch[1]);
          return num * multiplier;
        }

        return 0;
      };

      const extractedBudgetNum = rawBudget
        ? parseBudgetText(String(rawBudget))
        : 0;
      if (extractedBudgetNum > 0) {
        const currentVal = parseFloat(lead.value);
        if (currentVal === 0) {
          leadUpdateData.value = extractedBudgetNum.toFixed(2);
        }
      }

      Object.assign(
        leadUpdateData,
        buildLeadColumnUpdatesFromExtractedData(
          newFacts,
          EXTRACTED_FIELD_LEAD_COLUMNS,
          lead,
        ),
      );

      if (!leadUpdateData.phone) {
        const promoted = promoteCustomerPhoneToLead(newFacts, lead.phone);
        if (promoted) leadUpdateData.phone = promoted;
      }

      const previousPhone = lead.phone;

      // Execute database updates inside a single safe transaction
      await this.db.db.transaction(async (tx) => {
        // 1. Update primary lead row
        await tx.update(leads).set(leadUpdateData).where(eq(leads.id, lead.id));

        // 2. Upsert corresponding leadState row
        if (!leadState) {
          await tx.insert(leadStates).values({
            leadId: lead.id,
            extractedData: newFacts,
          });
        } else {
          await tx
            .update(leadStates)
            .set({ extractedData: newFacts })
            .where(eq(leadStates.leadId, lead.id));
        }
      });

      // Customer type / intents re-check on what was just summarised. Facts, labels and staff edits
      // always run the classifier; a plain summary refresh obeys its message-count gate, so this
      // adds no model call an inbound message would not.
      if (this.nurtureClassifier) {
        try {
          await this.nurtureClassifier.classifyInbound(organizationId, lead.id, { reason: forcedReason ?? 'summary' });
        } catch (clsErr: any) {
          this.logger.warn(`Nurture classify after memory extract failed: ${clsErr?.message || clsErr}`);
        }
      }

      if (leadUpdateData.phone) {
        await this.socialWhatsAppMerge.maybeMergeAfterPhoneSet({
          organizationId,
          leadId: lead.id,
          previousPhone,
          newPhone: String(leadUpdateData.phone),
          conversationId,
        });
      }

      // AI orchestration redesign — high-value deal handoff trigger (see
      // ai-orchestration-redesign/04-market-research-and-best-practices.md §8). leadUpdateData.value
      // is only ever set here when currentVal was 0 (see above), so the "previous value" is always 0
      // in this branch — shouldTriggerHighValueHandoff still runs the real check (threshold
      // configured? does the extracted number clear it?) rather than assuming it does.
      if (leadUpdateData.value) {
        try {
          const aiSettings = (org?.settings as Record<string, unknown> | undefined)
            ?.aiSettings as Record<string, unknown> | undefined;
          const threshold = Number(aiSettings?.highValueDealThreshold);
          const newValue = parseFloat(String(leadUpdateData.value));
          if (
            shouldTriggerHighValueHandoff(
              0,
              newValue,
              Number.isFinite(threshold) ? threshold : null,
            )
          ) {
            await this.escalationTasks.onHighValueDealDetected({
              organizationId,
              leadId: lead.id,
              conversationId,
              assignedUserId: lead.assignedUserId,
              leadName: lead.name,
              dealValue: newValue,
              threshold,
            });
          }
        } catch (err: any) {
          this.logger.warn(
            `High-value handoff check failed for lead ${lead.id}: ${err?.message || err}`,
          );
        }
      }

      // Deterministic auto-move (forward-only). Order: reply → qualify → keywords → intent.
      try {
        const hasCustomerInbound = recentMessages.some(
          (m) => m.senderType === 'customer',
        );
        if (hasCustomerInbound) {
          await this.stageProgression.evaluate(organizationId, lead.id, {
            trigger: 'first_customer_reply',
          });
        }

        if (
          StageProgressionService.isMemoryQualified(
            newMemory,
            newFacts,
            0.75,
            buildLeadProfile({
              facts: leadState?.facts as Record<string, unknown>,
              extractedData: newFacts as Record<string, unknown>,
              customerData: lead.customerData as Record<string, unknown>,
              index: await this.leadFields?.index(organizationId),
            }),
          )
        ) {
          await this.stageProgression.evaluate(organizationId, lead.id, {
            trigger: 'memory_qualified',
            confidence: 0.75,
          });
        }

        if (recentCustomerText.trim()) {
          await this.stageProgression.evaluate(organizationId, lead.id, {
            trigger: 'keyword_any',
            messageText: recentCustomerText,
          });
        }

        if (pausedIntent) {
          await this.stageProgression.evaluate(organizationId, lead.id, {
            trigger: 'sales_intent',
            intent: pausedIntent.intent,
            confidence: pausedIntent.confidence,
          });
        }

        // §10bb: after the rules — retry a remembered blocked move, or auto-advance once the current
        // stage's exit criteria are met (checked on the merged lead profile).
        await this.stageProgression.reevaluateAfterLeadInfoChanged(organizationId, lead.id);
      } catch (progErr: any) {
        this.logger.warn(
          `Stage progression after memory extract failed: ${progErr?.message}`,
        );
      }

      // Open task briefs are rewritten only when this run consumed human-added context (a call, a
      // note, a task remark, an internal message a person wrote) — never on a plain customer turn
      // and never for a note the system wrote (takeover / auto-park / IndiaMART markers).
      const consumedHumanContext =
        callLogs.length > 0 ||
        newLeadNotes.length > 0 ||
        taskRemarks.length > 0 ||
        recentMessages.some((m) => MemoryExtractionWorker.isHumanInternalRow(m));
      if (policy.taskBriefAutoRefresh !== false && consumedHumanContext) {
        try {
          const n = await this.escalationTasks.refreshOpenBriefsForLead({
            organizationId,
            leadId: lead.id,
            conversationId,
            reason: trigger,
            // The watermark BEFORE this run: the call / note that triggered the refresh is newer
            // than it, so the brief's team context still carries it (last_updated already moved).
            internalSince: lastUpdated,
          });
          if (n) this.logger.log(`Rewrote ${n} open task brief(s) for lead ${lead.id} after ${trigger}`);
        } catch (err: any) {
          this.logger.warn(`Task brief refresh failed for lead ${lead.id}: ${err?.message || err}`);
        }
      }

      this.logger.log(
        `Successfully extracted and saved memory for conversation ${conversationId}`,
      );
    } catch (error: any) {
      this.logger.error(
        `Failed memory extraction job for ${conversationId}: ${error.message}`,
      );
      throw error; // Let BullMQ retry
    }
  }

  /** How far back the first-ever run of a lead reads (no last_updated yet). */
  static readonly FIRST_RUN_LOOKBACK_MS = 30 * 24 * 3600_000;

  /** A call recording, or an internal note a person wrote — not a system-written marker note. */
  static isHumanInternalRow(m: {
    senderType: string;
    isInternal?: boolean | null;
    metadata?: Record<string, unknown> | null;
  }): boolean {
    const role = classifyMessage(m as any);
    if (role === 'call_recording') return true;
    return role === 'internal_note' && m.senderType !== 'system';
  }

  /**
   * Newest of the given timestamps rounded UP to the next millisecond; now when none. Postgres
   * keeps microseconds (…25.269662) while a JS Date keeps …25.269 — stored as is, the next run's
   * `created_at > last_updated` would re-read that row every time (and "nothing new" never fired).
   * No row newer than max + 1 ms was read, since Dates never carry µs.
   */
  static coverageUntil(stamps: Array<Date | string | null | undefined>): Date {
    let max = 0;
    for (const s of stamps) {
      const t = s instanceof Date ? s.getTime() : s ? Date.parse(String(s)) : NaN;
      if (Number.isFinite(t) && t > max) max = t;
    }
    return max > 0 ? new Date(max + 1) : new Date();
  }

  /**
   * Chats the AI is not answering (paused_by_human / paused_by_system) never run the live turn's
   * message analysis, so their sales_intent stage rules would never fire. One intent-only analysis
   * on the newest customer lines keeps them moving; null when the chat is active or has no new
   * customer text. Never throws.
   */
  private async analyzePausedChatIntent(
    organizationId: string,
    conversationId: string,
    lead: { id: string; aiMemory: unknown },
    recentMessages: Array<{ senderType: string; content: string | null }>,
    leadState: { extractedData: unknown } | undefined,
  ): Promise<{ intent: string; confidence: number } | null> {
    if (!this.aiOperations) return null;
    try {
      const [conv] = await this.db.db
        .select({ aiStatus: conversations.aiStatus })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
      const text = pausedChatIntentText({ aiStatus: conv?.aiStatus, recentMessages });
      if (!text) return null;
      const activeCustomIntents = await this.db.db.query.customIntents
        .findMany({
          where: and(eq(customIntents.organizationId, organizationId), eq(customIntents.isActive, true)),
        })
        .catch(() => []);
      const analysis = await this.aiOperations.analyzeMessageContext(
        organizationId,
        text,
        [],
        [],
        [],
        '',
        leadState ?? undefined,
        {
          customIntents: activeCustomIntents as any[],
          leadSummary: (lead.aiMemory as Record<string, unknown> | null)?.summary as string | null ?? null,
        },
      );
      return intentForStageRules(analysis?.intent, analysis?.intentConfidence);
    } catch (err: any) {
      this.logger.warn(`Paused-chat intent analysis failed for ${conversationId}: ${err?.message || err}`);
      return null;
    }
  }
}
