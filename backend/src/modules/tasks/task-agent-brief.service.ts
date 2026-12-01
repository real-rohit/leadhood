import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { TASK_BRIEF_READY_EVENT, type TaskBriefReadyEvent } from '../assistant/assistant-events.js';
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import { leadActivities, leadNotes, leads, leadStates } from '../../core/database/schema/leads.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { buildAgentShouldAction } from '../ai/utils/phase3-collab-task.util.js';
import { historyLineText } from '../ai/utils/history-line.util.js';
import { collectInternalItems } from '../ai/services/orchestration-v2/lead-context-blocks.util.js';
import { loadOpenCommitments } from '../ai/services/orchestration-v2/open-commitments.loader.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { buildBriefSections } from './utils/brief-context.util.js';
import { LeadFieldsService } from '../leads/lead-fields/lead-fields.service.js';
import { resolvedLeadFields } from '../leads/utils/lead-profile.util.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  type LeadFieldIndex,
} from '../leads/utils/lead-fields.util.js';
import {
  IMAGE_CHECK_META_KEY,
  IMAGE_NOTE_META_KEY,
  resolveMediaType,
} from './utils/paused-reply-gate.util.js';
import {
  isAppLanguage,
  languagePromptName,
  translateEnglish,
  type AppLanguage,
} from '../../shared/i18n/app-languages.js';

/** Lead-field lines the brief prompt carries at most. */
const MAX_FACT_LINES = 15;

/**
 * Calls, notes and internal messages younger than this always reach the brief, even when the AI
 * memory was summarised after them (the query still caps them at 8 internal rows + 6 calls + 5 notes).
 */
export const BRIEF_KEEP_INTERNAL_MS = 45 * 24 * 3600_000;

/**
 * "What we know" lines for the brief: the AI summary / intent from ai_memory, then the merged
 * lead profile (facts > extracted_data > customer_data > ai_memory) in the org's Lead Fields.
 * Name / phone / email are left out — the brief is about what to do, not who to call.
 */
export function briefFactLines(input: {
  facts?: Record<string, unknown> | null;
  extractedData?: Record<string, unknown> | null;
  customerData?: Record<string, unknown> | null;
  aiMemory?: Record<string, unknown> | null;
  company?: string | null;
  index?: LeadFieldIndex;
}): string[] {
  const mem = input.aiMemory || {};
  const index = input.index ?? DEFAULT_LEAD_FIELD_INDEX;
  const lines: string[] = [];
  const fields = resolvedLeadFields({
    facts: input.facts,
    extractedData: input.extractedData,
    customerData: input.customerData,
    aiMemory: mem,
    record: { company: input.company },
    index,
  });
  for (const f of fields) {
    const storage = index.field(f.key)?.storage;
    if (storage === 'name' || storage === 'phone' || storage === 'email') continue;
    if (typeof f.value === 'object' && f.value !== null && !Array.isArray(f.value)) continue;
    if (lines.length >= MAX_FACT_LINES) break;
    lines.push(`${f.label}: ${f.display}`);
  }
  for (const [label, value] of [
    ['summary', mem.summary],
    ['intent', mem.intent],
  ] as const) {
    if (value != null && String(value).trim())
      lines.push(`${label}: ${String(value).trim()}`);
  }
  return lines;
}

const MEDIA_LABEL: Record<string, string> = {
  image: 'Photo',
  video: 'Video',
  gif: 'GIF',
  audio: 'Voice note',
  ptt: 'Voice note',
  voice: 'Voice note',
  document: 'Document',
  sticker: 'Sticker',
};

/**
 * One chat message as the brief model reads it. The brief model never sees photos, so a
 * caption-less "[Image]" used to come out as "customer sent marble photos" even for a good
 * morning card (27 Oct 2026). Media now carries what the paused-reply image check saw, or
 * says plainly that nobody has looked at it.
 */
export function briefMessageText(content: string | null | undefined, metadata?: unknown): string {
  const text = (content || '').trim();
  // Already rendered by historyLineText (our side of the chat): keep as is.
  if (/^\[(?:Photo|Video|GIF|Sticker)\](?::| )|^\[(?:Voice note|Document): |^\[sent (?:photos: |\d)/i.test(text)) return text;
  const meta = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>) : {};
  const mediaType = resolveMediaType(text, {
    mediaType: typeof meta.mediaType === 'string' ? meta.mediaType : null,
  });
  if (!mediaType) return text;
  const caption = /^\[[a-z_ ]+\]$/i.test(text) ? '' : text;
  const label = MEDIA_LABEL[mediaType] || 'Media';
  // A transcribed voice note (not a call recording) is shown as what was said.
  const transcript = typeof meta.transcript === 'string' ? meta.transcript.trim() : '';
  if (label === 'Voice note' && transcript && meta.isCallRecording !== true) {
    const spoken = transcript.length > 300 ? `${transcript.slice(0, 299)}…` : transcript;
    return `[Voice note: "${spoken}"]${caption ? ` ${caption}` : ''}`;
  }
  const verdict = meta[IMAGE_CHECK_META_KEY];
  const note = typeof meta[IMAGE_NOTE_META_KEY] === 'string' ? String(meta[IMAGE_NOTE_META_KEY]).trim() : '';
  let tag: string;
  if (verdict === 'greeting_or_forward') {
    tag = `[${label}: a forwarded greeting / wish, not a product or site photo${note ? ` — ${note}` : ''}]`;
  } else if (verdict === 'work_related' || verdict === 'stone_or_work' /* saved before the rename */) {
    tag = `[${label}: ${note || 'shows a product, a site or work'}]`;
  } else if (verdict === 'other') {
    tag = `[${label}: ${note || 'not a product or site photo'}]`;
  } else if (mediaType === 'image' || mediaType === 'video' || mediaType === 'gif') {
    tag = `[${label}: not seen — what it shows is unknown]`;
  } else {
    tag = `[${label}]`;
  }
  return caption ? `${tag} ${caption}` : tag;
}

export type TaskAgentBrief = {
  customerSaid: string;
  agentShould: string;
  suggestedReply: string | null;
  source: 'ai' | 'fallback';
  generatedAt: string;
};

type GenerateBriefInput = {
  organizationId: string;
  leadId: string;
  conversationId: string;
  /** The task the brief is for — left out of its own "open work" list. */
  taskId?: string;
  /**
   * Team notes / calls newer than this reach the brief (default: ai_memory.last_updated). The
   * memory worker passes the watermark from BEFORE its run, so the call / note that triggered a
   * brief refresh is still "new" for the brief even though the summary already moved past it.
   */
  internalSince?: Date | string | null;
  leadName?: string | null;
  reason?: string | null;
  escalationCategory?: string | null;
  taskKind?:
    | 'escalation'
    | 'stale'
    | 'scheduled'
    | 'human_owned'
    | 'backfill';
};

const BRIEF_SCHEMA = {
  type: 'object',
  properties: {
    customerSaid: {
      type: 'string',
      description:
        '1-2 short sentences: what the customer asked for or said that needs a human reply. Prefer quoting or closely paraphrasing their last ask.',
    },
    agentShould: {
      type: 'string',
      description:
        '1-2 short imperative sentences telling a junior sales agent exactly what to do next. Concrete, not vague.',
    },
    suggestedReply: {
      type: 'string',
      description:
        'Optional short WhatsApp-style reply the agent can send. Empty string if a call/note is better than a chat reply.',
    },
  },
  required: ['customerSaid', 'agentShould', 'suggestedReply'],
  additionalProperties: false,
};

/** Settings → AI Settings → Task brief language. */
export type TaskBriefLanguage = AppLanguage;

const BRIEF_LANGUAGE_RULE: Partial<Record<TaskBriefLanguage, string>> = {
  english: 'Write customerSaid and agentShould in simple English.',
  hinglish:
    'Write customerSaid and agentShould in Hinglish: Hindi written in Roman (English) letters, short and simple, the way Indian sales agents talk — e.g. "Customer ko 2000 sqft ke liye Italian marble ka rate chahiye. Call karke budget aur site visit confirm karo." Keep product names, numbers and units as they are. suggestedReply stays in the language the customer uses in the chat.',
  hindi:
    'Write customerSaid and agentShould in simple Hindi using ONLY Devanagari script (देवनागरी) — never Roman/English letters for Hindi words, e.g. "ग्राहक को 2000 sqft के लिए Italian marble का रेट चाहिए। कॉल करके बजट और साइट विज़िट कन्फर्म करें।" Keep product names, numbers and units as they are. suggestedReply stays in the language the customer uses in the chat.',
};

const NO_MESSAGE_TEXT: Partial<Record<TaskBriefLanguage, string>> = {
  english: 'Customer needs a human reply (no recent message found).',
  hinglish: 'Customer ko kisi insaan ka reply chahiye (koi recent message nahi mila).',
  hindi: 'ग्राहक को किसी व्यक्ति का जवाब चाहिए (कोई हाल का संदेश नहीं मिला)।',
};

/** The writing rule for a brief language (hand-written for English / Hinglish / Hindi). */
function briefLanguageRule(language: TaskBriefLanguage): string {
  return (
    BRIEF_LANGUAGE_RULE[language] ??
    `Write customerSaid and agentShould in simple ${languagePromptName(language)}, short and clear, the way a sales agent talks. Keep product names, numbers and units as they are. suggestedReply stays in the language the customer uses in the chat.`
  );
}

type RegenRun = {
  status: 'running' | 'done';
  language: TaskBriefLanguage;
  total: number;
  done: number;
  failed: number;
  startedAt: string;
  finishedAt: string | null;
};

@Injectable()
export class TaskAgentBriefService {
  private readonly logger = new Logger(TaskAgentBriefService.name);
  private readonly languageCache = new Map<string, { language: TaskBriefLanguage; at: number }>();
  private readonly regenRuns = new Map<string, RegenRun>();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly aiCore: AiCoreService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async generateBrief(input: GenerateBriefInput): Promise<TaskAgentBrief> {
    const generatedAt = new Date().toISOString();
    const language = await this.briefLanguage(input.organizationId).catch(
      () => 'english' as const,
    );
    try {
      const context = await this.loadBriefContext(input);
      const result = await this.aiCore.generateStructured<{
        customerSaid: string;
        agentShould: string;
        suggestedReply: string;
      }>(
        input.organizationId,
        'task_agent_brief',
        this.buildUserPrompt(input, context),
        BRIEF_SCHEMA,
        this.buildSystemPrompt(language),
        'low',
      );

      const customerSaid = String(result?.customerSaid || '').trim();
      const agentShould = String(result?.agentShould || '').trim();
      const suggestedReply = String(result?.suggestedReply || '').trim();

      if (!customerSaid || !agentShould) {
        return this.fallbackBrief(
          input,
          context.lastCustomerMessage,
          generatedAt,
          language,
        );
      }

      return {
        customerSaid: this.clip(customerSaid, 400),
        agentShould: this.clip(agentShould, 280),
        suggestedReply: suggestedReply
          ? this.clip(suggestedReply, 500)
          : null,
        source: 'ai',
        generatedAt,
      };
    } catch (err: any) {
      this.logger.warn(
        `AI task brief failed for lead ${input.leadId}: ${err?.message || err}`,
      );
      const lastCustomerMessage = await this.loadLastCustomerMessage(
        input.conversationId,
      );
      return this.fallbackBrief(input, lastCustomerMessage, generatedAt, language);
    }
  }

  /**
   * Server-side jsonb merge: only `agentBrief` (plus `extraKeys`) change; remarks, completion
   * remarks and whatever else was written while the brief model call ran are kept. Never a
   * whole-object write from a snapshot read before the call. `onlyWhileOpen` skips a task that was
   * completed / cancelled meanwhile (the background refresh).
   */
  async attachBriefToTask(
    taskId: string,
    extraKeys: Record<string, unknown> | null | undefined,
    brief: TaskAgentBrief,
    opts: { onlyWhileOpen?: boolean } = {},
  ): Promise<void> {
    const patch = JSON.stringify({ ...(extraKeys || {}), agentBrief: brief });
    const rows = await this.db
      .update(tasks)
      .set({
        metadata: sql`COALESCE(${tasks.metadata}, '{}'::jsonb) || ${patch}::jsonb`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tasks.id, taskId),
          ...(opts.onlyWhileOpen ? [inArray(tasks.status, ['todo', 'in_progress', 'blocked'])] : []),
        ),
      )
      .returning({ organizationId: tasks.organizationId, leadId: tasks.leadId, conversationId: tasks.conversationId });
    // AI Agent (spec §3.9): the handoff card upgrades from rule to brief on this — no polling.
    const row = rows[0];
    if (row && this.events && this.isBrief(brief)) {
      const evt: TaskBriefReadyEvent = {
        organizationId: row.organizationId,
        taskId,
        leadId: row.leadId ?? null,
        conversationId: row.conversationId ?? null,
      };
      this.events.emit(TASK_BRIEF_READY_EVENT, evt);
    }
  }

  private buildSystemPrompt(language: TaskBriefLanguage = 'english'): string {
    return `You write short task briefs for junior sales agents at a business that sells on WhatsApp/Instagram.
The task exists because AI paused / handed off and a human must act.

Rules:
- Be specific to THIS conversation. No generic "follow up with the lead".
- Team notes, calls and earlier task remarks are background: use them to make the brief precise; if a price, quantity or date was agreed on a call or in a note, say so and never tell the agent to ask it again.
- Never tell the agent to send or do something that "Open work" says is already sent, scheduled or owned by someone; point to it instead.
- customerSaid = what the customer wants / asked / complained about.
- agentShould = exact next action (reply, call, confirm price, collect X, de-escalate, etc.).
- suggestedReply = a short natural reply the agent can send, or "" if a call is better.
- You cannot see photos, videos or voice notes. Say what one shows ONLY from its [Photo: …] note.
  When the note says "not seen", write that the customer sent a photo and the agent should open it.
  Never call it a product photo on your own. A forwarded greeting is not an enquiry.
- A customer line starting "[tapped a button on our template …]" is the customer picking an option
  we offered (an answer), never a question from them. Use it as their choice and do not ask it again.
- Keep language simple. No jargon. No markdown.
- ${briefLanguageRule(language)}`;
  }

  /** Org setting `taskBriefLanguage` (Settings → AI Settings), cached for a minute. */
  async briefLanguage(organizationId: string): Promise<TaskBriefLanguage> {
    const hit = this.languageCache.get(organizationId);
    if (hit && Date.now() - hit.at < 60_000) return hit.language;
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const raw = (org?.settings as Record<string, unknown> | null)?.taskBriefLanguage;
    const language: TaskBriefLanguage = isAppLanguage(raw) ? raw : 'english';
    this.languageCache.set(organizationId, { language, at: Date.now() });
    return language;
  }

  /** Call after the setting changes so new briefs use it right away. */
  clearLanguageCache(organizationId: string) {
    this.languageCache.delete(organizationId);
  }

  /** Rewrite progress per org (one run at a time per org; single API container). */
  regenerateStatus(organizationId: string) {
    return this.regenRuns.get(organizationId) ?? { status: 'idle' as const };
  }

  /**
   * Rewrite the briefs of every open task with a chat, in the org's current brief language.
   * Runs in the background (4 at a time); poll regenerateStatus for progress.
   */
  async startRegenerateOpenBriefs(organizationId: string) {
    const running = this.regenRuns.get(organizationId);
    if (running?.status === 'running') return running;
    this.clearLanguageCache(organizationId);
    const language = await this.briefLanguage(organizationId);
    const rows = await this.db
      .select({
        id: tasks.id,
        organizationId: tasks.organizationId,
        leadId: tasks.leadId,
        conversationId: tasks.conversationId,
        leadName: leads.name,
        description: tasks.description,
        escalationCategory: tasks.escalationCategory,
        metadata: tasks.metadata,
      })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
          isNull(leads.deletedAt),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          isNotNull(tasks.conversationId),
        ),
      );
    const run: RegenRun = {
      status: 'running',
      language,
      total: rows.length,
      done: 0,
      failed: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.regenRuns.set(organizationId, run);
    void (async () => {
      let next = 0;
      const worker = async () => {
        while (next < rows.length) {
          const task = rows[next++];
          try {
            const brief = await this.generateBrief({
              organizationId,
              leadId: task.leadId!,
              conversationId: task.conversationId!,
              taskId: task.id,
              leadName: task.leadName,
              reason: task.description,
              escalationCategory: task.escalationCategory,
              taskKind: 'backfill',
            });
            await this.attachBriefToTask(task.id, null, brief);
            run.done += 1;
          } catch (err: any) {
            run.failed += 1;
            this.logger.warn(`Brief rewrite failed for task ${task.id}: ${err?.message || err}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker));
      run.status = 'done';
      run.finishedAt = new Date().toISOString();
      this.logger.log(
        `Rewrote ${run.done}/${run.total} task briefs in ${language} for org ${organizationId} (${run.failed} failed)`,
      );
    })();
    return run;
  }

  private buildUserPrompt(
    input: GenerateBriefInput,
    context: {
      lastCustomerMessage: string | null;
      chatTranscript: string;
      leadFacts: string;
      pauseReason: string | null;
      openWork?: string;
      teamContext?: string;
    },
  ): string {
    return `Lead: ${input.leadName || 'Unknown'}
Task kind: ${input.taskKind || 'escalation'}
Escalation category: ${input.escalationCategory || 'unknown'}
Pause / task reason: ${context.pauseReason || input.reason || 'n/a'}

Lead facts:
${context.leadFacts || 'none'}

Open work on this lead (already promised / in progress — do not tell the agent to do it again):
${context.openWork || 'none'}

Team notes, calls and earlier task remarks (internal — background only; the customer never saw these):
${context.teamContext || 'none'}

Last customer message:
${context.lastCustomerMessage || '(none found)'}

Recent chat (oldest → newest):
${context.chatTranscript || '(no messages)'}

Write the agent brief now.`;
  }

  private fallbackBrief(
    input: GenerateBriefInput,
    lastCustomerMessage: string | null,
    generatedAt: string,
    language: TaskBriefLanguage = 'english',
  ): TaskAgentBrief {
    return {
      customerSaid: lastCustomerMessage
        ? this.clip(lastCustomerMessage, 400)
        : (NO_MESSAGE_TEXT[language] ?? translateEnglish(language, NO_MESSAGE_TEXT.english!)),
      agentShould: buildAgentShouldAction({
        category: input.escalationCategory,
      }),
      suggestedReply: null,
      source: 'fallback',
      generatedAt,
    };
  }

  private async loadBriefContext(input: GenerateBriefInput) {
    const [leadRow] = await this.db
      .select({
        name: leads.name,
        aiMemory: leads.aiMemory,
        customerData: leads.customerData,
        company: leads.company,
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
        aiPauseReason: conversations.aiPauseReason,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(conversations.id, input.conversationId))
      .where(
        and(
          eq(leads.id, input.leadId),
          eq(leads.organizationId, input.organizationId),
        ),
      )
      .limit(1);

    const aiMemory = (leadRow?.aiMemory || {}) as Record<string, any>;
    const messageRow = {
      senderType: messages.senderType,
      content: messages.content,
      metadata: messages.metadata,
      isInternal: messages.isInternal,
      createdAt: messages.createdAt,
    };
    // Internal rows no longer use chat slots: they are loaded separately as team context.
    const [recent, internalRows, callLogs, noteRows, earlierTasks, commitments, timeZone] = await Promise.all([
      this.db
        .select(messageRow)
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, input.conversationId),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(12),
      this.db
        .select(messageRow)
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, input.conversationId),
            eq(messages.isInternal, true),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(8),
      this.db
        .select({
          description: leadActivities.description,
          metadata: leadActivities.metadata,
          createdAt: leadActivities.createdAt,
        })
        .from(leadActivities)
        .where(and(eq(leadActivities.leadId, input.leadId), eq(leadActivities.type, 'call')))
        .orderBy(desc(leadActivities.createdAt))
        .limit(6),
      this.db
        .select({ content: leadNotes.content, createdAt: leadNotes.createdAt })
        .from(leadNotes)
        .where(eq(leadNotes.leadId, input.leadId))
        .orderBy(desc(leadNotes.createdAt))
        .limit(5),
      this.db
        .select({
          title: tasks.title,
          status: tasks.status,
          dueAt: tasks.dueAt,
          completedAt: tasks.completedAt,
          metadata: tasks.metadata,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.leadId, input.leadId),
            isNull(tasks.deletedAt),
            // History only: open tasks are the "Open work" section (loadOpenCommitments) — the same
            // task under two headings read as two items.
            inArray(tasks.status, ['done', 'skipped']),
            ...(input.taskId ? [ne(tasks.id, input.taskId)] : []),
          ),
        )
        .orderBy(desc(tasks.updatedAt))
        .limit(5),
      loadOpenCommitments(this.db, input.organizationId, input.leadId, {
        excludeTaskId: input.taskId,
        memory: aiMemory,
      }).catch(() => ({ openTasks: [], followups: [], memory: {} })),
      loadOrgTimezone(this.db, input.organizationId).catch(() => undefined),
    ]);

    const chronological = [...recent].reverse();
    // Customer rows keep the brief's own media wording (vision verdicts, "not seen"); our side goes
    // through historyLineText so AI replies read as text + "[sent photos: …]", never JSON / URLs.
    // A quick-reply tap ("Kitchen ya Stairs") arrives as a customer reply to our template; the
    // brief read it as the customer's own question (Lavanya Kanwar, 2026-11-09). Mark it.
    const templateByMessageId = new Map<string, string>();
    for (const m of recent) {
      const meta = (m.metadata || {}) as Record<string, unknown>;
      if (m.senderType !== 'customer' && meta.whatsappTemplateId && typeof meta.messageId === 'string') {
        templateByMessageId.set(meta.messageId, String(meta.templateName || 'template'));
      }
    }
    const lineText = (m: (typeof recent)[number]) => {
      if (m.senderType !== 'customer') return briefMessageText(historyLineText(m), m.metadata);
      const text = briefMessageText(this.formatMessageContent(m.content), m.metadata);
      const parent = ((m.metadata || {}) as Record<string, unknown>).parentMessageId;
      const template = typeof parent === 'string' ? templateByMessageId.get(parent) : undefined;
      return template && text ? `[tapped a button on our template ${template}] ${text}` : text;
    };
    const chatTranscript = chronological
      .map((m) => {
        const who =
          m.senderType === 'customer'
            ? 'Customer'
            : m.senderType === 'ai'
              ? 'AI'
              : 'Agent';
        return `${who}: ${lineText(m)}`;
      })
      .filter((line) => !line.endsWith(': '))
      .join('\n');

    const lastCustomerMessage =
      chronological
        .filter((m) => m.senderType === 'customer')
        .map((m) => lineText(m))
        .filter(Boolean)
        .at(-1) || null;

    const { openWork, teamContext } = buildBriefSections({
      internalItems: collectInternalItems({
        internalMessages: internalRows,
        callLogs,
        leadNotes: noteRows,
        summarizedUntil: input.internalSince !== undefined ? input.internalSince : aiMemory.last_updated,
        // The AI memory summary often drops what was said on calls, so a brief written after it
        // read "customer only said hello" while two recorded calls had the shortlist and the
        // visit plan (prod 2026-11-10). Keep the latest calls and notes in reach of the brief.
        keepRecentMs: input.internalSince !== undefined ? undefined : BRIEF_KEEP_INTERNAL_MS,
      }),
      commitments,
      earlierTasks,
      timeZone,
    });

    const factBits = briefFactLines({
      facts: leadRow?.facts as Record<string, unknown> | null,
      extractedData: leadRow?.extractedData as Record<string, unknown> | null,
      customerData: leadRow?.customerData as Record<string, unknown> | null,
      aiMemory: leadRow?.aiMemory as Record<string, unknown> | null,
      company: leadRow?.company,
      index: this.leadFields
        ? await this.leadFields.index(input.organizationId)
        : undefined,
    });

    return {
      lastCustomerMessage,
      chatTranscript,
      leadFacts: factBits.join('\n'),
      pauseReason: leadRow?.aiPauseReason || input.reason || null,
      openWork,
      teamContext,
    };
  }

  private async loadLastCustomerMessage(
    conversationId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ content: messages.content, metadata: messages.metadata })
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
    return row
      ? briefMessageText(this.formatMessageContent(row.content), row.metadata) || null
      : null;
  }

  private formatMessageContent(content: string): string {
    if (!content) return '';
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed.message === 'string') {
        return parsed.message.trim();
      }
    } catch {
      // plain text
    }
    return content.trim();
  }

  private clip(value: string, max: number): string {
    const trimmed = value.trim();
    if (trimmed.length <= max) return trimmed;
    return `${trimmed.slice(0, max - 1)}…`;
  }

  isBrief(value: unknown): value is TaskAgentBrief {
    if (!value || typeof value !== 'object') return false;
    const v = value as Record<string, unknown>;
    return (
      typeof v.customerSaid === 'string' &&
      typeof v.agentShould === 'string' &&
      (v.source === 'ai' || v.source === 'fallback')
    );
  }

  /** Background fill for open tasks missing metadata.agentBrief (all of them). */
  async fillMissingBriefs(
    tasksToFill: Array<{
      id: string;
      organizationId: string;
      leadId: string | null;
      conversationId: string | null;
      leadName?: string | null;
      description?: string | null;
      escalationCategory?: string | null;
      metadata?: Record<string, unknown> | null;
    }>,
  ): Promise<{ filled: number; failed: number }> {
    const eligible = tasksToFill.filter(
      (t) =>
        t.leadId &&
        t.conversationId &&
        !this.isBrief(t.metadata?.agentBrief),
    );
    let filled = 0;
    let failed = 0;
    for (const task of eligible) {
      try {
        const brief = await this.generateBrief({
          organizationId: task.organizationId,
          leadId: task.leadId!,
          conversationId: task.conversationId!,
          taskId: task.id,
          leadName: task.leadName,
          reason: task.description,
          escalationCategory: task.escalationCategory,
          taskKind: 'backfill',
        });
        await this.attachBriefToTask(task.id, null, brief);
        filled += 1;
      } catch (err: any) {
        failed += 1;
        this.logger.warn(
          `Failed filling brief for task ${task.id}: ${err?.message || err}`,
        );
      }
    }
    return { filled, failed };
  }
}
