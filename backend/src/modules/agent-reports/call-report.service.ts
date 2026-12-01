import { isVisitFormSql } from '../operations/forms/form-lead-link.util.js';
import { physicalCallSql } from './agent-reports-advanced.metrics.js';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  LEAD_CONTEXT_CHANGED,
  type LeadContextChangedEvent,
} from '../ai/constants/lead-context-events.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { agentPhoneCallEvents } from '../../core/database/schema/agent_phone_call_events.js';
import { emitCallTranscribed } from './call-transcribed.util.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import {
  opsFormSubmissions,
  opsForms,
} from '../../core/database/schema/operations.js';

export type CallReportLeadRow = {
  leadId: string | null;
  conversationId: string | null;
  name: string | null;
  phone: string | null;
  totalCalls: number;
  crmIn: number;
  crmOut: number;
  nonCrmIn: number;
  nonCrmOut: number;
  visitCount: number;
  lastCalledAt: string | null;
};

@Injectable()
export class CallReportService {
  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * Leads/conversations that have phone-call ledger rows and/or call-recording notes.
   */
  async listLeads(
    organizationId: string,
    query: { search?: string; limit?: number; offset?: number } = {},
  ): Promise<{ items: CallReportLeadRow[]; total: number; limit: number; offset: number }> {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const search = (query.search || '').trim();

    const phoneExpr = sql`COALESCE(${leads.phone}, ${conversations.customerPhone})`;
    const phoneDigits = sql`regexp_replace(COALESCE(${phoneExpr}, ''), '[^0-9]', '', 'g')`;

    const digitSearch = search.replace(/\D/g, '');
    const searchCond = !search
      ? sql`TRUE`
      : digitSearch.length >= 3
        ? sql`(
            COALESCE(${leads.name}, '') ILIKE ${'%' + search + '%'}
            OR COALESCE(${leads.phone}, '') ILIKE ${'%' + search + '%'}
            OR COALESCE(${conversations.customerPhone}, '') ILIKE ${'%' + search + '%'}
            OR ${phoneDigits} LIKE ${'%' + digitSearch + '%'}
          )`
        : sql`(
            COALESCE(${leads.name}, '') ILIKE ${'%' + search + '%'}
            OR COALESCE(${leads.phone}, '') ILIKE ${'%' + search + '%'}
            OR COALESCE(${conversations.customerPhone}, '') ILIKE ${'%' + search + '%'}
          )`;

    const hasCallSignal = sql`(
      EXISTS (
        SELECT 1 FROM ${agentPhoneCallEvents} e
        WHERE e.organization_id = ${organizationId}
          AND (
            (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
            OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
          )
      )
      OR EXISTS (
        SELECT 1 FROM ${messages} m
        WHERE m.organization_id = ${organizationId}
          AND m.deleted_at IS NULL
          AND m.is_internal = true
          AND m.conversation_id = ${conversations.id}
          AND COALESCE(m.metadata->>'isCallRecording', 'false') = 'true'
      )
    )`;

    const baseWhere = and(
      eq(conversations.organizationId, organizationId),
      isNull(conversations.deletedAt),
      // The hidden non-CRM recording store is not a lead.
      sql`COALESCE(${conversations.customerPhone}, '') NOT LIKE 'unmatched:%'`,
      or(isNull(leads.deletedAt), isNull(leads.id)),
      hasCallSignal,
      searchCond,
    );

    const [totalRow] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(conversations)
      .leftJoin(
        leads,
        and(
          eq(leads.id, conversations.activeLeadId),
          eq(leads.organizationId, organizationId),
        ),
      )
      .where(baseWhere);

    const rows = await this.db.db
      .select({
        leadId: leads.id,
        conversationId: conversations.id,
        name: sql<string | null>`${leads.name}`,
        phone: sql<string | null>`${phoneExpr}`,
        totalCalls: sql<number>`COALESCE((
          SELECT COUNT(*)::int FROM ${agentPhoneCallEvents} e
          WHERE e.organization_id = ${organizationId}
            AND (
              (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
              OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
            )
        ), 0)`,
        crmIn: sql<number>`COALESCE((
          SELECT COUNT(*)::int FROM ${agentPhoneCallEvents} e
          WHERE e.organization_id = ${organizationId}
            AND e.is_crm = true AND e.direction = 'incoming'
            AND (
              (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
              OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
            )
        ), 0)`,
        crmOut: sql<number>`COALESCE((
          SELECT COUNT(*)::int FROM ${agentPhoneCallEvents} e
          WHERE e.organization_id = ${organizationId}
            AND e.is_crm = true AND e.direction <> 'incoming'
            AND (
              (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
              OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
            )
        ), 0)`,
        nonCrmIn: sql<number>`COALESCE((
          SELECT COUNT(*)::int FROM ${agentPhoneCallEvents} e
          WHERE e.organization_id = ${organizationId}
            AND e.is_crm = false AND e.direction = 'incoming'
            AND (
              (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
              OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
            )
        ), 0)`,
        nonCrmOut: sql<number>`COALESCE((
          SELECT COUNT(*)::int FROM ${agentPhoneCallEvents} e
          WHERE e.organization_id = ${organizationId}
            AND e.is_crm = false AND e.direction <> 'incoming'
            AND (
              (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
              OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
            )
        ), 0)`,
        visitCount: sql<number>`COALESCE((
          SELECT COUNT(DISTINCT s.id)::int
          FROM ${opsFormSubmissions} s
          JOIN ${opsForms} f ON f.id = s.form_id
          JOIN ${leads} sl ON sl.id = s.lead_id
          WHERE s.organization_id = ${organizationId}
            AND s.deleted_at IS NULL
            AND f.deleted_at IS NULL
            AND sl.deleted_at IS NULL
            AND (sl.conversation_id = ${conversations.id} OR sl.id = ${conversations.activeLeadId})
            AND ${isVisitFormSql}
        ), 0)`,
        lastCalledAt: sql<string | null>`(
          SELECT MAX(e.called_at)::text FROM ${agentPhoneCallEvents} e
          WHERE e.organization_id = ${organizationId}
            AND (
              (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
              OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
            )
        )`,
      })
      .from(conversations)
      .leftJoin(
        leads,
        and(
          eq(leads.id, conversations.activeLeadId),
          eq(leads.organizationId, organizationId),
        ),
      )
      .where(baseWhere)
      .orderBy(
        sql`COALESCE((
          SELECT MAX(e.called_at) FROM ${agentPhoneCallEvents} e
          WHERE e.organization_id = ${organizationId}
            AND (
              (e.lead_id IS NOT NULL AND e.lead_id = ${leads.id})
              OR (e.conversation_id IS NOT NULL AND e.conversation_id = ${conversations.id})
            )
        ), ${conversations.updatedAt}) DESC`,
      )
      .limit(limit)
      .offset(offset);

    return {
      items: rows.map((r) => ({
        leadId: r.leadId ?? null,
        conversationId: r.conversationId ?? null,
        name: r.name ?? null,
        phone: r.phone ?? null,
        totalCalls: Number(r.totalCalls) || 0,
        crmIn: Number(r.crmIn) || 0,
        crmOut: Number(r.crmOut) || 0,
        nonCrmIn: Number(r.nonCrmIn) || 0,
        nonCrmOut: Number(r.nonCrmOut) || 0,
        visitCount: Number(r.visitCount) || 0,
        lastCalledAt: r.lastCalledAt ?? null,
      })),
      total: Number(totalRow?.count) || 0,
      limit,
      offset,
    };
  }

  /**
   * Call events + recording notes for a lead (or conversationId override).
   */
  async listCallsForLead(
    organizationId: string,
    leadId: string,
    conversationId?: string,
  ) {
    let resolvedConversationId = (conversationId || '').trim() || null;
    let resolvedLeadId = (leadId || '').trim() || null;

    if (resolvedLeadId && resolvedLeadId !== 'by-conversation') {
      const [lead] = await this.db.db
        .select({
          id: leads.id,
          conversationId: leads.conversationId,
          name: leads.name,
          phone: leads.phone,
        })
        .from(leads)
        .where(
          and(
            eq(leads.id, resolvedLeadId),
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      if (!lead) {
        throw new NotFoundException('Lead not found');
      }
      if (!resolvedConversationId) {
        resolvedConversationId = lead.conversationId;
      }
    } else if (resolvedConversationId) {
      const [conv] = await this.db.db
        .select({
          id: conversations.id,
          activeLeadId: conversations.activeLeadId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, resolvedConversationId),
            eq(conversations.organizationId, organizationId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      if (!conv) {
        throw new NotFoundException('Conversation not found');
      }
      resolvedLeadId = conv.activeLeadId;
    } else {
      throw new BadRequestException('leadId or conversationId is required');
    }

    const eventConds = [
      eq(agentPhoneCallEvents.organizationId, organizationId),
      physicalCallSql(),
    ];
    if (resolvedLeadId && resolvedConversationId) {
      eventConds.push(
        or(
          eq(agentPhoneCallEvents.leadId, resolvedLeadId),
          eq(agentPhoneCallEvents.conversationId, resolvedConversationId),
        )!,
      );
    } else if (resolvedLeadId) {
      eventConds.push(eq(agentPhoneCallEvents.leadId, resolvedLeadId));
    } else if (resolvedConversationId) {
      eventConds.push(
        eq(agentPhoneCallEvents.conversationId, resolvedConversationId),
      );
    }

    const events = await this.db.db
      .select({
        id: agentPhoneCallEvents.id,
        phone: agentPhoneCallEvents.phone,
        direction: agentPhoneCallEvents.direction,
        isCrm: agentPhoneCallEvents.isCrm,
        calledAt: agentPhoneCallEvents.calledAt,
        startedAt: agentPhoneCallEvents.startedAt,
        endedAt: agentPhoneCallEvents.endedAt,
        durationSeconds: agentPhoneCallEvents.durationSeconds,
        hasRecording: agentPhoneCallEvents.hasRecording,
        recordingStatus: agentPhoneCallEvents.recordingStatus,
        sourceFingerprint: agentPhoneCallEvents.sourceFingerprint,
        fileName: agentPhoneCallEvents.fileName,
        noteId: agentPhoneCallEvents.noteId,
        leadId: agentPhoneCallEvents.leadId,
        conversationId: agentPhoneCallEvents.conversationId,
        userId: agentPhoneCallEvents.userId,
      })
      .from(agentPhoneCallEvents)
      .where(and(...eventConds))
      .orderBy(desc(agentPhoneCallEvents.calledAt));

    const recordingConds = [
      eq(messages.organizationId, organizationId),
      eq(messages.isInternal, true),
      isNull(messages.deletedAt),
      sql`COALESCE(${messages.metadata}->>'isCallRecording', 'false') = 'true'`,
    ];
    if (resolvedConversationId) {
      recordingConds.push(eq(messages.conversationId, resolvedConversationId));
    } else {
      // No conversation — no recording notes to attach.
      recordingConds.push(sql`FALSE`);
    }

    const recordings = await this.db.db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        content: messages.content,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(and(...recordingConds))
      .orderBy(desc(messages.createdAt));

    return {
      leadId: resolvedLeadId,
      conversationId: resolvedConversationId,
      events: events.map((e) => ({
        ...e,
        calledAt: e.calledAt?.toISOString?.() ?? e.calledAt,
        startedAt: e.startedAt?.toISOString?.() ?? e.startedAt,
        endedAt: e.endedAt?.toISOString?.() ?? e.endedAt,
      })),
      recordings: recordings.map((r) => {
        const meta =
          r.metadata && typeof r.metadata === 'object'
            ? (r.metadata as Record<string, unknown>)
            : {};
        return {
          noteId: r.id,
          conversationId: r.conversationId,
          mediaUrl:
            typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null,
          storageKey:
            typeof meta.storageKey === 'string' ? meta.storageKey : null,
          fileName:
            typeof meta.fileName === 'string' ? meta.fileName : null,
          transcript:
            typeof meta.transcript === 'string' ? meta.transcript : null,
          callDirection:
            typeof meta.callDirection === 'string'
              ? meta.callDirection
              : null,
          calledAt:
            typeof meta.calledAt === 'string' ? meta.calledAt : null,
          createdAt: r.createdAt?.toISOString?.() ?? r.createdAt,
        };
      }),
    };
  }

  /**
   * Persist transcript text onto a call-recording note's metadata. `source: 'human'` (a person on
   * the web or the MCP save_call_transcript tool) marks the transcript as a human correction — the
   * gold set the Tune-up's call_transcripts_check counts; the STT worker keeps 'server'.
   */
  async saveRecordingTranscript(
    organizationId: string,
    noteId: string,
    transcript: string,
    opts: { source?: 'human' | 'server' } = {},
  ) {
    const text = (transcript ?? '').trim();
    if (!text) {
      throw new BadRequestException('transcript is required');
    }

    const [note] = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, noteId),
          eq(messages.organizationId, organizationId),
          eq(messages.isInternal, true),
          isNull(messages.deletedAt),
        ),
      )
      .limit(1);

    if (!note) {
      throw new NotFoundException('Recording note not found');
    }

    const meta =
      note.metadata && typeof note.metadata === 'object'
        ? ({ ...note.metadata } as Record<string, any>)
        : ({} as Record<string, any>);

    if (meta.isCallRecording !== true) {
      throw new BadRequestException('Message is not a call recording');
    }

    meta.transcript = text;
    if (opts.source === 'human') {
      meta.transcriptionSource = 'human';
      meta.correctedAt = new Date().toISOString();
    } else {
      meta.transcriptionSource = meta.transcriptionSource || 'server';
    }
    meta.transcribedAt = new Date().toISOString();

    // Keep note body in sync when it already has / lacks a Transcript section.
    let content = note.content || '';
    if (/Transcript:\s*\n/i.test(content)) {
      content = content.replace(
        /Transcript:\s*\n[\s\S]*$/i,
        `Transcript:\n${text}`,
      );
    } else {
      content = `${content.trim()}\n\nTranscript:\n${text}`.trim();
    }

    const [updated] = await this.db.db
      .update(messages)
      .set({
        metadata: meta,
        content,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, noteId))
      .returning();

    // The rolling summary (and so the next AI reply, brief and follow-up) picks the call up.
    const ctx: LeadContextChangedEvent = {
      organizationId,
      conversationId: updated.conversationId,
      reason: 'call_recording',
    };
    this.events?.emit(LEAD_CONTEXT_CHANGED, ctx);
    // AI Agent call summary (WS-D): who made the call + which lead, from the call ledger.
    void this.emitCallTranscribed(organizationId, updated.id, updated.conversationId, meta).catch(() => undefined);

    return {
      noteId: updated.id,
      transcript: text,
      mediaUrl: typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null,
    };
  }

  /** `assistant.call_transcribed` (AssistantCallSummaryService listens; nothing runs when the member's AI Agent is off). */
  private async emitCallTranscribed(
    organizationId: string,
    noteId: string,
    conversationId: string | null,
    meta: Record<string, any>,
  ): Promise<void> {
    await emitCallTranscribed(this.db.db, this.events, { organizationId, noteId, conversationId, meta });
  }
}
