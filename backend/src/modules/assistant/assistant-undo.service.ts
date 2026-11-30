import { Injectable, Logger, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  assistantMemoryItems,
  leadActivities,
  leadFollowups,
  leadNotes,
  leads,
} from '../../core/database/schema/index.js';
import { FollowupsService } from '../followups/followups.service.js';
import type { UpdateLeadDto } from '../leads/dto/update-lead.dto.js';
import { LeadsService } from '../leads/leads.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';

/** Who presses Undo (the viewer: owner / manager may undo a member's action, owner decision 6). */
export type UndoActor = {
  organizationId: string;
  userId: string;
  role: string;
};

/**
 * One undo write. `reason` is a server i18n key (`assistant.brain.undo.*`) the History row shows
 * when the undo is refused; `already` marks a repeat press that found the work done.
 */
export type UndoResult =
  | { ok: true; already?: boolean; before?: unknown; after?: unknown }
  | { ok: false; reason: UndoRefusal };

export type UndoRefusal =
  | 'assistant.brain.undo.notFound'
  | 'assistant.brain.undo.noPrevious'
  | 'assistant.brain.undo.stageMovedSince'
  | 'assistant.brain.undo.alreadySent'
  | 'assistant.brain.undo.alreadyUndone';

export type MemoryUndoKind =
  'memory_added' | 'memory_edited' | 'memory_deleted';

/**
 * Undo-safe writes for the AI Brain History (addendum WS-M). Every method is idempotent — a second
 * press finds the state already reverted and answers `{ ok: true, already: true }` — and none of them
 * runs the listeners a normal write would: no `stage_changed` routing re-run, no won/lost side
 * effects, no task completion hooks, no AI bridge for notes. The History endpoint (WS-L) owns the
 * 24 h window, the `assistant_brain_events kind='undo'` row and the `assistant:undone:<id>` key;
 * this service only performs the write and reports what it did.
 *
 * Services from other modules come through `ModuleRef` so the assistant module needs no new
 * imports (LeadsModule already sits behind a forwardRef).
 */
@Injectable()
export class AssistantUndoService {
  private readonly logger = new Logger(AssistantUndoService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  private svc<T>(type: Type<T>): T {
    return this.moduleRef.get(type, { strict: false });
  }

  /**
   * `lead_updated` (stage) → put the lead back on `fromStageId` through `LeadsService.update` with
   * `source:'undo'`. Refused when the lead has moved again since (`toStageId` no longer current).
   */
  async revertStage(
    actor: UndoActor,
    params: {
      leadId: string;
      fromStageId: string | null;
      toStageId?: string | null;
      activityId?: string | null;
    },
  ): Promise<UndoResult> {
    if (!params.fromStageId)
      return { ok: false, reason: 'assistant.brain.undo.noPrevious' };
    const [lead] = await this.db
      .select({ stageId: leads.stageId, isOpen: leads.isOpen, conversationId: leads.conversationId })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, actor.organizationId),
          eq(leads.id, params.leadId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    if (!lead) return { ok: false, reason: 'assistant.brain.undo.notFound' };
    if (lead.stageId === params.fromStageId) return { ok: true, already: true };
    if (params.toStageId && lead.stageId !== params.toStageId) {
      return { ok: false, reason: 'assistant.brain.undo.stageMovedSince' };
    }
    // Back to an open stage reopens the row: refused when the chat already has another open lead
    // (leads_one_open_per_conversation_uidx would fail the write).
    if (!lead.isOpen && lead.conversationId) {
      const clash = (await this.db.execute(sql`
        SELECT EXISTS (
          SELECT 1 FROM lead_stages s WHERE s.id = ${params.fromStageId}::uuid AND s.kind::text NOT IN ('won', 'lost', 'future')
        ) AND EXISTS (
          SELECT 1 FROM leads o WHERE o.organization_id = ${actor.organizationId} AND o.conversation_id = ${lead.conversationId}::uuid
            AND o.id <> ${params.leadId}::uuid AND o.is_open = true AND o.deleted_at IS NULL
        ) AS clash`)) as unknown as Array<{ clash: boolean }>;
      if (clash[0]?.clash) return { ok: false, reason: 'assistant.brain.undo.stageMovedSince' };
    }
    await this.svc(LeadsService).update(
      actor.organizationId,
      actor.userId,
      params.leadId,
      { stageId: params.fromStageId } as UpdateLeadDto,
      { userId: actor.userId, role: actor.role },
      {
        source: 'undo',
        stageChangeMetadata: {
          via: 'assistant_undo',
          ...(params.activityId ? { undoOfActivityId: params.activityId } : {}),
        },
      },
    );
    return {
      ok: true,
      before: { stageId: lead.stageId },
      after: { stageId: params.fromStageId },
    };
  }

  /** `task_done` → reopen through `EscalationTaskService.reopenTaskById({ source: 'undo' })`. */
  async reopenTask(actor: UndoActor, taskId: string): Promise<UndoResult> {
    try {
      const res = await this.svc(EscalationTaskService).reopenTaskById(
        actor.organizationId,
        actor.userId,
        taskId,
        {
          source: 'undo',
        },
      );
      if (res.alreadyOpen) return { ok: true, already: true };
      return {
        ok: true,
        before: { status: 'done', ...res.previous },
        after: { status: 'todo' },
      };
    } catch (err: any) {
      if (/not found/i.test(String(err?.message || '')))
        return { ok: false, reason: 'assistant.brain.undo.notFound' };
      throw err;
    }
  }

  /** `followup_created` → cancel while still scheduled; a sent / completed follow-up stays. */
  async cancelFollowup(
    actor: UndoActor,
    followupId: string,
  ): Promise<UndoResult> {
    const [row] = await this.db
      .select({
        status: leadFollowups.status,
        leadId: leadFollowups.leadId,
        dueAt: leadFollowups.dueAt,
      })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, actor.organizationId),
          eq(leadFollowups.id, followupId),
        ),
      )
      .limit(1);
    if (!row) return { ok: false, reason: 'assistant.brain.undo.notFound' };
    if (row.status === 'cancelled') return { ok: true, already: true };
    if (row.status !== 'scheduled')
      return { ok: false, reason: 'assistant.brain.undo.alreadySent' };
    await this.svc(FollowupsService).deleteFollowup(
      actor.organizationId,
      followupId,
      {
        userId: actor.userId,
        role: actor.role,
      },
    );
    return {
      ok: true,
      before: {
        status: row.status,
        dueAt: row.dueAt ? row.dueAt.toISOString() : null,
      },
      after: { status: 'cancelled' },
    };
  }

  /**
   * `note_added` → delete the `lead_notes` row (no soft-delete column). The content comes back in
   * `before` so the History event keeps it; the timeline gets an `undo` row instead of the note.
   */
  async deleteNote(actor: UndoActor, noteId: string): Promise<UndoResult> {
    const [note] = await this.db
      .select({
        id: leadNotes.id,
        leadId: leadNotes.leadId,
        content: leadNotes.content,
        createdById: leadNotes.createdById,
      })
      .from(leadNotes)
      .where(
        and(
          eq(leadNotes.organizationId, actor.organizationId),
          eq(leadNotes.id, noteId),
        ),
      )
      .limit(1);
    if (!note) return { ok: true, already: true };
    await this.db.transaction(async (tx) => {
      await tx
        .delete(leadNotes)
        .where(
          and(
            eq(leadNotes.id, note.id),
            eq(leadNotes.organizationId, actor.organizationId),
          ),
        );
      await tx.insert(leadActivities).values({
        organizationId: actor.organizationId,
        leadId: note.leadId,
        type: 'undo',
        description: 'Note removed — adding it was undone',
        metadata: {
          undo: 'note_added',
          noteId: note.id,
          createdById: note.createdById,
        },
        performedById: actor.userId,
      });
    });
    return {
      ok: true,
      before: { leadId: note.leadId, content: note.content },
      after: null,
    };
  }

  /**
   * Memory rows: an added item is soft-deleted, a deleted item restored, an edit put back to
   * `before` ({ text?, kind?, pinned? } from the brain event).
   */
  async undoMemoryChange(
    actor: UndoActor,
    params: {
      kind: MemoryUndoKind;
      memoryId: string;
      before?: { text?: string; kind?: string; pinned?: boolean } | null;
    },
  ): Promise<UndoResult> {
    const [item] = await this.db
      .select({
        id: assistantMemoryItems.id,
        text: assistantMemoryItems.text,
        kind: assistantMemoryItems.kind,
        pinned: assistantMemoryItems.pinned,
        deletedAt: assistantMemoryItems.deletedAt,
      })
      .from(assistantMemoryItems)
      .where(
        and(
          eq(assistantMemoryItems.organizationId, actor.organizationId),
          eq(assistantMemoryItems.id, params.memoryId),
        ),
      )
      .limit(1);
    if (!item) return { ok: false, reason: 'assistant.brain.undo.notFound' };
    const now = new Date();
    const where = and(
      eq(assistantMemoryItems.id, item.id),
      eq(assistantMemoryItems.organizationId, actor.organizationId),
    );

    if (params.kind === 'memory_added') {
      if (item.deletedAt) return { ok: true, already: true };
      await this.db
        .update(assistantMemoryItems)
        .set({ deletedAt: now, deletedBy: actor.userId, updatedAt: now })
        .where(where);
      return {
        ok: true,
        before: { text: item.text, kind: item.kind },
        after: null,
      };
    }
    if (params.kind === 'memory_deleted') {
      if (!item.deletedAt) return { ok: true, already: true };
      await this.db
        .update(assistantMemoryItems)
        .set({ deletedAt: null, deletedBy: null, updatedAt: now })
        .where(where);
      return {
        ok: true,
        before: null,
        after: { text: item.text, kind: item.kind },
      };
    }
    // memory_edited
    const before = params.before;
    if (
      !before ||
      (before.text === undefined &&
        before.kind === undefined &&
        before.pinned === undefined)
    ) {
      return { ok: false, reason: 'assistant.brain.undo.noPrevious' };
    }
    const patch: Partial<typeof assistantMemoryItems.$inferInsert> = {};
    if (before.text !== undefined && before.text !== item.text)
      patch.text = before.text.slice(0, 240);
    if (before.kind !== undefined && before.kind !== item.kind)
      patch.kind = before.kind;
    if (before.pinned !== undefined && before.pinned !== item.pinned)
      patch.pinned = before.pinned;
    if (!Object.keys(patch).length) return { ok: true, already: true };
    await this.db
      .update(assistantMemoryItems)
      .set({ ...patch, updatedAt: now })
      .where(where);
    return {
      ok: true,
      before: { text: item.text, kind: item.kind, pinned: item.pinned },
      after: {
        text: patch.text ?? item.text,
        kind: patch.kind ?? item.kind,
        pinned: patch.pinned ?? item.pinned,
      },
    };
  }
}
