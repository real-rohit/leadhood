import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import { videoWorkerMode } from '../../common/video-worker.js';
import {
  RECORD_CHANGE_EVENT,
  RECORD_CHANGED_EVENT,
  RECORD_NOTIFY_CHANNEL,
  coalesceChanges,
  recordChangeFromNotify,
  splitBursts,
  type RecordChange,
} from './record-change.js';

/** Changes inside this window go out together, one event per record. */
export const RECORD_CHANGE_DEBOUNCE_MS = 250;

/**
 * The one place record changes meet (docs/dashboards/bridge-sdk.md §2):
 * - Postgres triggers (migration 0393) NOTIFY on every committed write to the followed tables,
 *   whoever wrote it: app, MCP, inbound WhatsApp / Instagram / email, task engine, follow-up runs,
 *   AI employees, IndiaMART / Meta pulls, broadcasts;
 * - the HTTP interceptor and the MCP executor add who did it (`by`) and dashboard store writes.
 * Changes are coalesced per record for ~250 ms, assignees filled in (who may hear about a chat),
 * bursts folded into one "many changed" event, then sent on as `record.changed` (the gateway).
 */
@Injectable()
export class RecordChangeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecordChangeService.name);
  private buffer: RecordChange[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopListening: (() => Promise<void>) | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly events: EventEmitter2,
  ) {}

  async onModuleInit() {
    // The video worker process never sends sockets itself; the API process listens.
    if (videoWorkerMode() === 'only' || process.env.JEST_WORKER_ID || process.env.RECORD_CHANGE_LISTEN === 'false') return;
    try {
      this.stopListening = await this.database.listen(RECORD_NOTIFY_CHANNEL, (raw) => {
        const change = recordChangeFromNotify(raw);
        if (change) this.push(change);
      });
      this.logger.log(`Listening on ${RECORD_NOTIFY_CHANNEL} for live dashboards`);
    } catch (e) {
      this.logger.warn(`LISTEN ${RECORD_NOTIFY_CHANNEL} failed: ${(e as Error).message}`);
    }
  }

  async onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
    await this.stopListening?.().catch(() => undefined);
  }

  /** Changes reported in code (HTTP interceptor, MCP executor, anything else). */
  @OnEvent(RECORD_CHANGE_EVENT)
  push(change: RecordChange) {
    if (!change?.organizationId || !change.entity) return;
    this.buffer.push(change);
    // A new chat message also means "this chat changed" for pages that follow chats.
    if (change.entity === 'message' && typeof change.data?.conversationId === 'string') {
      this.buffer.push({
        ...change,
        entity: 'conversation',
        id: change.data.conversationId,
        action: 'updated',
      });
    }
    if (!this.timer) this.timer = setTimeout(() => void this.flush(), RECORD_CHANGE_DEBOUNCE_MS);
  }

  /** Sends what piled up. Public for tests. */
  async flush() {
    this.timer = null;
    const pending = this.buffer;
    this.buffer = [];
    if (!pending.length) return;
    try {
      const merged = coalesceChanges(pending);
      await this.fillAssignees(merged);
      for (const change of splitBursts(merged)) this.events.emit(RECORD_CHANGED_EVENT, change);
    } catch (e) {
      this.logger.warn(`record changes dropped: ${(e as Error).message}`);
    }
  }

  /**
   * Chats, messages, notes and proformas carry no assignee in their row: look up who owns the chat
   * or the lead (one query each per flush), so an agent hears about their own chats only.
   */
  private async fillAssignees(changes: RecordChange[]) {
    const convIds = new Set<string>();
    const leadIds = new Set<string>();
    for (const c of changes) {
      if ((c.entity === 'conversation' || c.entity === 'message') && typeof c.data?.conversationId === 'string') {
        convIds.add(c.data.conversationId);
      } else if ((c.entity === 'note' || c.entity === 'proforma' || c.entity === 'enquiry') && typeof c.data?.leadId === 'string') {
        leadIds.add(c.data.leadId);
      }
    }
    const byConv = new Map<string, string[]>();
    const byLead = new Map<string, string[]>();
    const db = this.database.db;
    if (convIds.size) {
      const rows = await db
        .select({ id: conversations.id, a: conversations.assignedUserId, la: leads.assignedUserId })
        .from(conversations)
        .leftJoin(leads, eq(leads.id, conversations.activeLeadId))
        .where(inArray(conversations.id, [...convIds]));
      for (const r of rows) byConv.set(r.id, [r.a, r.la].filter((x): x is string => !!x));
    }
    if (leadIds.size) {
      const rows = await db
        .select({ id: leads.id, a: leads.assignedUserId })
        .from(leads)
        .where(inArray(leads.id, [...leadIds]));
      for (const r of rows) byLead.set(r.id, r.a ? [r.a] : []);
    }
    for (const c of changes) {
      const extra =
        (typeof c.data?.conversationId === 'string' ? byConv.get(c.data.conversationId) : undefined) ??
        (typeof c.data?.leadId === 'string' ? byLead.get(c.data.leadId) : undefined) ??
        [];
      if (extra.length) c.audience.userIds = [...new Set([...c.audience.userIds, ...extra])];
    }
  }
}
