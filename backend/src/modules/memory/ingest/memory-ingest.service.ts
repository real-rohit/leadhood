import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  assistantMessages,
  conversations,
  memoryIngestCursors,
  messages,
} from '../../../core/database/schema/index.js';
import {
  INGEST_MAX_PENDING,
  INGEST_QUIET_MS,
  type MemoryIngestSource,
  type MemoryScope,
  type MemorySurface,
} from '../contracts.js';
import { MemorySettingsService } from '../memory-settings.service.js';
import { MemoryBudgetStop, MemoryWriteService, type IngestOptions, type WriteSummary } from './memory-write.service.js';
import type { Episode } from './extract.js';

type CursorRow = typeof memoryIngestCursors.$inferSelect;

const BATCH = 60;

/** Which surface's switch governs a source. */
const SOURCE_SURFACE: Record<MemoryIngestSource, MemorySurface> = {
  assistant_messages: 'assistant',
  messages: 'reply',
  calls: 'reply',
  onboarding: 'onboarding',
};

export type IngestRun = { status: 'done' | 'empty' | 'off' | 'budget' | 'error'; read: number; summary?: WriteSummary };

/**
 * Debounced ingest (WS2). Adapters call `markDirty` after a turn (cheap upsert, no AI). The
 * scheduler runs a scope once it has been quiet for INGEST_QUIET_MS or has INGEST_MAX_PENDING new
 * rows: read new rows by cursor, extract + consolidate, move the cursor. A spend-cap stop leaves
 * the cursor where it was, so nothing is lost.
 */
@Injectable()
export class MemoryIngestService {
  private readonly logger = new Logger(MemoryIngestService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: MemorySettingsService,
    private readonly writer: MemoryWriteService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** A new row exists for this scope + source. Never throws; does nothing while memory v2 is off. */
  async markDirty(organizationId: string, scope: MemoryScope, source: MemoryIngestSource, count = 1): Promise<void> {
    try {
      if (!(await this.settings.writes(organizationId, SOURCE_SURFACE[source]))) return;
      await this.db
        .insert(memoryIngestCursors)
        .values({
          organizationId,
          scopeKind: scope.kind,
          scopeId: scope.id,
          source,
          pendingCount: count,
          dirtyAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [memoryIngestCursors.organizationId, memoryIngestCursors.scopeKind, memoryIngestCursors.scopeId, memoryIngestCursors.source],
          set: {
            pendingCount: sql`${memoryIngestCursors.pendingCount} + ${count}`,
            dirtyAt: new Date(),
            updatedAt: new Date(),
          },
        });
    } catch (e) {
      this.logger.debug(`markDirty skipped: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Cursors ready to run: quiet long enough, or many rows waiting. */
  async due(now = new Date(), limit = 20): Promise<CursorRow[]> {
    const quietBefore = new Date(now.getTime() - INGEST_QUIET_MS);
    return this.db
      .select()
      .from(memoryIngestCursors)
      .where(
        and(
          isNotNull(memoryIngestCursors.dirtyAt),
          or(lte(memoryIngestCursors.dirtyAt, quietBefore), sql`${memoryIngestCursors.pendingCount} >= ${INGEST_MAX_PENDING}`),
        ),
      )
      .orderBy(asc(memoryIngestCursors.dirtyAt))
      .limit(limit);
  }

  /** Run one cursor now. */
  async run(cursor: CursorRow): Promise<IngestRun> {
    const scope: MemoryScope = { kind: cursor.scopeKind as MemoryScope['kind'], id: cursor.scopeId };
    const source = cursor.source as MemoryIngestSource;
    const org = cursor.organizationId;
    if (!(await this.settings.writes(org, SOURCE_SURFACE[source]))) {
      await this.finish(cursor.id, { clearDirty: true });
      return { status: 'off', read: 0 };
    }
    const { episodes, lastAt, lastId, opts } = await this.read(org, scope, source, cursor.lastAt);
    if (!episodes.length) {
      await this.finish(cursor.id, { clearDirty: true });
      return { status: 'empty', read: 0 };
    }
    try {
      const summary = await this.writer.ingest(org, scope, episodes, opts);
      await this.writer.fillEmbeddings(org, scope, 10);
      const more = episodes.length >= BATCH;
      await this.finish(cursor.id, { lastAt, lastId, clearDirty: !more, error: null });
      return { status: 'done', read: episodes.length, summary };
    } catch (e) {
      if (e instanceof MemoryBudgetStop) {
        await this.finish(cursor.id, { error: 'budget' });
        return { status: 'budget', read: 0 };
      }
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`memory ingest failed for ${scope.kind}:${scope.id} (${source}): ${msg}`);
      // Move on past a batch that keeps failing only after the error is recorded once.
      await this.finish(cursor.id, cursor.lastError === msg.slice(0, 300) ? { lastAt, lastId, clearDirty: true, error: msg } : { error: msg });
      return { status: 'error', read: 0 };
    }
  }

  private async finish(
    id: string,
    p: { lastAt?: Date | null; lastId?: string | null; clearDirty?: boolean; error?: string | null },
  ) {
    await this.db
      .update(memoryIngestCursors)
      .set({
        ...(p.lastAt !== undefined ? { lastAt: p.lastAt } : {}),
        ...(p.lastId !== undefined ? { lastId: p.lastId } : {}),
        ...(p.clearDirty ? { dirtyAt: null, pendingCount: 0 } : {}),
        ...(p.error !== undefined ? { lastError: p.error ? p.error.slice(0, 300) : null } : {}),
        lastRunAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(memoryIngestCursors.id, id));
  }

  /** New rows of a source for a scope, oldest first, strictly after the cursor. */
  async read(
    organizationId: string,
    scope: MemoryScope,
    source: MemoryIngestSource,
    after: Date | null,
  ): Promise<{ episodes: Episode[]; lastAt: Date | null; lastId: string | null; opts: IngestOptions }> {
    const empty = (opts: IngestOptions) => ({ episodes: [], lastAt: after, lastId: null, opts });
    if (source === 'assistant_messages' && scope.kind === 'member') {
      const rows = await this.db
        .select({ id: assistantMessages.id, role: assistantMessages.role, text: assistantMessages.text, at: assistantMessages.createdAt })
        .from(assistantMessages)
        .where(
          and(
            eq(assistantMessages.organizationId, organizationId),
            eq(assistantMessages.userId, scope.id),
            after ? gt(assistantMessages.createdAt, after) : undefined,
          ),
        )
        .orderBy(asc(assistantMessages.createdAt))
        .limit(BATCH);
      const opts: IngestOptions = { statedAs: 'staff', sourceKind: 'assistant_message' };
      if (!rows.length) return empty(opts);
      return {
        episodes: rows
          .filter((r) => r.text?.trim())
          .map((r) => ({ id: r.id, at: r.at.toISOString(), who: r.role === 'user' ? 'member' : 'assistant', text: r.text })),
        lastAt: rows[rows.length - 1].at,
        lastId: rows[rows.length - 1].id,
        opts,
      };
    }
    if (source === 'messages' && scope.kind === 'lead') {
      const convs = await this.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.organizationId, organizationId), eq(conversations.activeLeadId, scope.id)))
        .limit(10);
      const opts: IngestOptions = {
        // Everything read from a customer chat is untrusted, whoever typed the line.
        statedAs: 'customer',
        sourceKind: 'message',
        links: [{ entityKind: 'lead', entityId: scope.id }],
      };
      if (!convs.length) return empty(opts);
      const rows = await this.db
        .select({ id: messages.id, sender: messages.senderType, text: messages.content, at: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, organizationId),
            inArray(messages.conversationId, convs.map((c) => c.id)),
            after ? gt(messages.createdAt, after) : undefined,
          ),
        )
        .orderBy(asc(messages.createdAt))
        .limit(BATCH);
      if (!rows.length) return empty(opts);
      const who = (s: string): Episode['who'] => (s === 'customer' ? 'customer' : s === 'system' ? 'system' : 'agent');
      return {
        episodes: rows.filter((r) => r.text?.trim()).map((r) => ({ id: r.id, at: r.at.toISOString(), who: who(String(r.sender)), text: r.text })),
        lastAt: rows[rows.length - 1].at,
        lastId: rows[rows.length - 1].id,
        opts,
      };
    }
    // onboarding: answers are written straight to org facts by the onboarding agent (slot keys,
    // no LLM); calls: reserved until call transcripts have a table of their own.
    return empty({ statedAs: 'customer', sourceKind: 'call' });
  }
}
