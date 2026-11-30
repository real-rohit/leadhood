import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  memoryBlocks,
  memoryFactVersions,
  memoryFacts,
  memoryIngestCursors,
  memoryLinks,
} from '../../core/database/schema/index.js';
import {
  MEMORY_BLOCK_CHAR_CAP,
  capFactClass,
  provenanceAllowedInScope,
  trustFor,
  type FactTopic,
  type MemoryBlockLabel,
  type MemoryFact,
  type MemoryFactInput,
  type MemoryLinkRelation,
  type MemoryScope,
  type MemorySourceRef,
} from './contracts.js';
import {
  clamp01,
  dedupeKey,
  normalizeFactText,
  normalizeSlotKey,
  scrubContactText,
  scrubsContacts,
  toFact,
  vectorLiteral,
} from './memory-text.util.js';
import { topicOf } from './customer-file/customer-file.util.js';

type Db = DatabaseService['db'];

/** Section of a new fact from its slot key (customer file); null when it says nothing. */
export function topicFromSlot(slotKey: string | null): FactTopic | null {
  if (!slotKey) return null;
  const t = topicOf({ topic: null, slotKey, memType: 'semantic' });
  return t === 'other' ? null : t;
}
type FactRow = typeof memoryFacts.$inferSelect;

/** Live = still true and not deleted (archived rows are still live but left out of recall). */
const live = () => and(isNull(memoryFacts.validTo), isNull(memoryFacts.deletedAt));
const inScope = (organizationId: string, scope: MemoryScope) =>
  and(
    eq(memoryFacts.organizationId, organizationId),
    eq(memoryFacts.scopeKind, scope.kind),
    eq(memoryFacts.scopeId, scope.id),
  );

export type AddFactResult = { fact: MemoryFact; action: 'add' | 'supersede' | 'noop'; superseded?: string };

/**
 * The one place memory_facts is written (WS1). Every query carries organization_id; scopes come
 * from the caller (built server-side from the viewer). Meaning changes close the old row
 * (valid_to + superseded_by) instead of deleting it; text edits bump version and log a row in
 * memory_fact_versions.
 */
@Injectable()
export class MemoryStoreService {
  constructor(private readonly database: DatabaseService) {}

  private get db(): Db {
    return this.database.db;
  }

  /** Clean the text for its scope; empty after cleaning = rejected. */
  cleanText(scope: MemoryScope, text: string): string {
    let t = normalizeFactText(text);
    if (scrubsContacts(scope.kind)) t = scrubContactText(t);
    return t;
  }

  /**
   * Add a fact. Same live slot key in the scope → the old one is superseded (no LLM). The same text
   * already live → noop (bumps confidence). Trust comes from provenance only.
   */
  async add(organizationId: string, input: MemoryFactInput, embedding?: number[] | null): Promise<AddFactResult> {
    // Customer / vendor text never reaches business, member or employee scope (P5 safety rule).
    if (!provenanceAllowedInScope(input.scope.kind, input.provenance)) {
      throw new BadRequestException('Customer text can only be saved on that customer');
    }
    const text = this.cleanText(input.scope, input.text);
    if (!text) throw new BadRequestException('Memory text is empty');
    const slotKey = normalizeSlotKey(input.slotKey ?? null);
    const trusted = trustFor(input.scope.kind, input.provenance);
    const factClass = capFactClass(input.factClass, input.provenance);
    const topic = input.topic ?? topicFromSlot(slotKey);

    return this.db.transaction(async (tx) => {
      const sameText = await this.findLiveByText(tx, organizationId, input.scope, text);
      if (sameText && (!slotKey || sameText.slotKey === slotKey)) {
        const [row] = await tx
          .update(memoryFacts)
          .set({
            confidence: Math.min(1, Number(sameText.confidence) + 0.05),
            updatedAt: new Date(),
            ...(input.pinned ? { pinned: true } : {}),
          })
          .where(eq(memoryFacts.id, sameText.id))
          .returning();
        return { fact: toFact(row), action: 'noop' as const };
      }

      let oldSlot: FactRow | undefined;
      if (slotKey) {
        [oldSlot] = await tx
          .select()
          .from(memoryFacts)
          .where(and(inScope(organizationId, input.scope), eq(memoryFacts.slotKey, slotKey), live()))
          .limit(1);
      }
      const now = new Date();
      if (oldSlot) {
        // Close first: the unique live-slot index allows one open row.
        await tx
          .update(memoryFacts)
          .set({ validTo: input.validFrom ?? now, updatedAt: now })
          .where(eq(memoryFacts.id, oldSlot.id));
      }
      const [row] = await tx
        .insert(memoryFacts)
        .values({
          organizationId,
          scopeKind: input.scope.kind,
          scopeId: input.scope.id,
          memType: input.memType ?? 'semantic',
          slotKey,
          text,
          embedding: embedding && embedding.length ? embedding : null,
          importance: clamp01(input.importance, 0.5),
          confidence: clamp01(input.confidence, 0.7),
          provenance: input.provenance,
          trusted,
          pinned: !!input.pinned,
          validFrom: input.validFrom ?? now,
          sourceRefs: input.sourceRefs ?? [],
          createdBy: input.createdBy ?? null,
          factClass,
          reviewAt: input.reviewAt ?? null,
          topic,
        })
        .returning();
      await tx.insert(memoryFactVersions).values({
        organizationId,
        factId: row.id,
        version: 1,
        text,
        changedBy: input.createdBy ?? null,
        change: 'create',
      });
      if (oldSlot) {
        await tx.update(memoryFacts).set({ supersededBy: row.id }).where(eq(memoryFacts.id, oldSlot.id));
        await tx.insert(memoryFactVersions).values({
          organizationId,
          factId: oldSlot.id,
          version: oldSlot.version + 1,
          text: oldSlot.text,
          changedBy: input.createdBy ?? null,
          change: 'supersede',
        });
        return { fact: toFact(row), action: 'supersede' as const, superseded: oldSlot.id };
      }
      return { fact: toFact(row), action: 'add' as const };
    });
  }

  private async findLiveByText(tx: Db, organizationId: string, scope: MemoryScope, text: string) {
    const key = dedupeKey(text);
    const rows = await tx
      .select()
      .from(memoryFacts)
      .where(and(inScope(organizationId, scope), live(), sql`lower(${memoryFacts.text}) = ${text.toLowerCase()}`))
      .limit(1);
    if (rows[0]) return rows[0];
    // Cheap second look for punctuation-only differences among a handful of rows.
    const near = await tx
      .select()
      .from(memoryFacts)
      .where(and(inScope(organizationId, scope), live(), sql`length(${memoryFacts.text}) between ${text.length - 3} and ${text.length + 3}`))
      .limit(50);
    return near.find((r) => dedupeKey(r.text) === key);
  }

  /** The live fact holding a slot in a scope, if any. */
  async liveSlot(organizationId: string, scope: MemoryScope, slotKey: string): Promise<MemoryFact | null> {
    const slot = normalizeSlotKey(slotKey);
    if (!slot) return null;
    const [row] = await this.db
      .select()
      .from(memoryFacts)
      .where(and(inScope(organizationId, scope), eq(memoryFacts.slotKey, slot), live()))
      .limit(1);
    return row ? toFact(row) : null;
  }

  /** Close `oldId` and add the replacement (consolidation SUPERSEDE). */
  async supersede(organizationId: string, oldId: string, input: MemoryFactInput, embedding?: number[] | null): Promise<AddFactResult> {
    const old = await this.get(organizationId, oldId);
    if (!old || old.validTo) throw new NotFoundException('Memory not found');
    if (old.scope.kind !== input.scope.kind || old.scope.id !== input.scope.id) {
      throw new BadRequestException('A fact can only be replaced inside its own scope');
    }
    const now = input.validFrom ?? new Date();
    await this.db
      .update(memoryFacts)
      .set({ validTo: now, updatedAt: new Date() })
      .where(and(eq(memoryFacts.organizationId, organizationId), eq(memoryFacts.id, oldId)));
    const res = await this.add(organizationId, { ...input, slotKey: input.slotKey ?? old.slotKey }, embedding);
    await this.db.update(memoryFacts).set({ supersededBy: res.fact.id }).where(eq(memoryFacts.id, oldId));
    await this.db.insert(memoryFactVersions).values({
      organizationId,
      factId: oldId,
      version: old.version + 1,
      text: old.text,
      changedBy: input.createdBy ?? null,
      change: 'supersede',
    });
    return { ...res, action: 'supersede', superseded: oldId };
  }

  /** Text edit in place (same meaning, better words). Bumps version. */
  async editText(
    organizationId: string,
    id: string,
    patch: { text?: string; pinned?: boolean; importance?: number },
    byUserId: string | null,
    embedding?: number[] | null,
  ): Promise<MemoryFact> {
    const [row] = await this.db
      .select()
      .from(memoryFacts)
      .where(and(eq(memoryFacts.organizationId, organizationId), eq(memoryFacts.id, id), isNull(memoryFacts.deletedAt)))
      .limit(1);
    if (!row) throw new NotFoundException('Memory not found');
    const set: Partial<typeof memoryFacts.$inferInsert> = { updatedAt: new Date() };
    let newText: string | undefined;
    if (patch.text !== undefined) {
      newText = this.cleanText({ kind: row.scopeKind as MemoryScope['kind'], id: row.scopeId }, patch.text);
      if (!newText) throw new BadRequestException('Memory text is empty');
      if (newText !== row.text) {
        set.text = newText;
        set.version = row.version + 1;
        set.embedding = embedding && embedding.length ? embedding : null;
      }
    }
    if (patch.pinned !== undefined) set.pinned = !!patch.pinned;
    if (patch.importance !== undefined) set.importance = clamp01(patch.importance, Number(row.importance));
    const [updated] = await this.db.update(memoryFacts).set(set).where(eq(memoryFacts.id, id)).returning();
    if (set.text) {
      await this.db.insert(memoryFactVersions).values({
        organizationId,
        factId: id,
        version: updated.version,
        text: updated.text,
        changedBy: byUserId,
        change: 'edit',
      });
    }
    return toFact(updated);
  }

  /**
   * Staff judgement on a fact (customer file): confirm makes it verified and trusted (a person
   * checked it); wrong soft-deletes it with a 'wrong' version row so the reason stays on record.
   * Also sets topic / review date. Org-scoped; the caller checks the viewer may write the scope.
   */
  async classify(
    organizationId: string,
    id: string,
    patch: {
      verdict?: 'confirm' | 'wrong';
      topic?: FactTopic | null;
      reviewAt?: Date | null;
    },
    byUserId: string | null,
  ): Promise<MemoryFact> {
    const [row] = await this.db
      .select()
      .from(memoryFacts)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          eq(memoryFacts.id, id),
          isNull(memoryFacts.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Memory not found');
    const now = new Date();
    const set: Partial<typeof memoryFacts.$inferInsert> = { updatedAt: now };
    if (patch.topic !== undefined) set.topic = patch.topic;
    if (patch.reviewAt !== undefined) set.reviewAt = patch.reviewAt;
    if (patch.verdict === 'confirm') {
      set.factClass = 'verified';
      set.trusted = true;
      set.confidence = 1;
    }
    if (patch.verdict === 'wrong') {
      set.deletedAt = now;
      set.confidence = 0;
    }
    const [updated] = await this.db
      .update(memoryFacts)
      .set(set)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          eq(memoryFacts.id, id),
        ),
      )
      .returning();
    if (patch.verdict) {
      await this.db.insert(memoryFactVersions).values({
        organizationId,
        factId: id,
        version: row.version,
        text: row.text,
        changedBy: byUserId,
        change: patch.verdict === 'wrong' ? 'wrong' : 'confirm',
      });
    }
    return toFact(updated);
  }

  async get(organizationId: string, id: string): Promise<MemoryFact | null> {
    const [row] = await this.db
      .select()
      .from(memoryFacts)
      .where(and(eq(memoryFacts.organizationId, organizationId), eq(memoryFacts.id, id)))
      .limit(1);
    return row ? toFact(row) : null;
  }

  /** Live facts of the given scopes (pinned first, then most used / newest). */
  async listLive(
    organizationId: string,
    scopes: MemoryScope[],
    opts: { limit?: number; includeArchived?: boolean; trustedOnly?: boolean } = {},
  ): Promise<MemoryFact[]> {
    if (!scopes.length) return [];
    const rows = await this.db
      .select()
      .from(memoryFacts)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          or(...scopes.map((s) => and(eq(memoryFacts.scopeKind, s.kind), eq(memoryFacts.scopeId, s.id)))),
          live(),
          opts.includeArchived ? undefined : isNull(memoryFacts.archivedAt),
          opts.trustedOnly ? eq(memoryFacts.trusted, true) : undefined,
        ),
      )
      .orderBy(desc(memoryFacts.pinned), desc(memoryFacts.usedCount), desc(memoryFacts.updatedAt))
      .limit(Math.min(opts.limit ?? 200, 1000));
    return rows.map(toFact);
  }

  /** Live facts that are missing a vector (filled by the ingest job). */
  async withoutEmbedding(organizationId: string, scope: MemoryScope, limit = 25): Promise<{ id: string; text: string }[]> {
    return this.db
      .select({ id: memoryFacts.id, text: memoryFacts.text })
      .from(memoryFacts)
      .where(and(inScope(organizationId, scope), live(), isNull(memoryFacts.embedding)))
      .limit(limit);
  }

  async setEmbedding(organizationId: string, id: string, embedding: number[]): Promise<void> {
    await this.db
      .update(memoryFacts)
      .set({ embedding })
      .where(and(eq(memoryFacts.organizationId, organizationId), eq(memoryFacts.id, id)));
  }

  /** Top-k live facts by cosine distance in one scope (exact scan; scopes are small). */
  async nearest(
    organizationId: string,
    scopes: MemoryScope[],
    embedding: number[],
    k: number,
    asOf?: Date | null,
  ): Promise<(MemoryFact & { distance: number })[]> {
    if (!scopes.length || !embedding.length) return [];
    const vec = vectorLiteral(embedding);
    const distance = sql<number>`(${memoryFacts.embedding} <=> ${vec}::vector)`;
    const rows = await this.db
      .select({ row: memoryFacts, distance })
      .from(memoryFacts)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          or(...scopes.map((s) => and(eq(memoryFacts.scopeKind, s.kind), eq(memoryFacts.scopeId, s.id)))),
          sql`${memoryFacts.embedding} IS NOT NULL`,
          isNull(memoryFacts.deletedAt),
          ...this.validAt(asOf),
        ),
      )
      .orderBy(distance)
      .limit(k);
    return rows.map((r) => ({ ...toFact(r.row), distance: Number(r.distance) }));
  }

  /**
   * Meaning search across a whole org (chat brain v3 P5: business facts, "customers like you"). Orders
   * by the halfvec cast so the HNSW index from migration 0451 can serve it; iterative scan keeps the
   * org / scope filter from starving the result (pgvector 0.8). Live, non-archived facts only.
   */
  async nearestInOrg(
    organizationId: string,
    embedding: number[],
    k: number,
    opts: { scopeKind?: MemoryScope['kind']; trustedOnly?: boolean } = {},
  ): Promise<(MemoryFact & { distance: number })[]> {
    if (!embedding.length) return [];
    const vec = vectorLiteral(embedding);
    const distance = sql<number>`((${memoryFacts.embedding})::halfvec(3072) <=> ${vec}::halfvec(3072))`;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
      const rows = await tx
        .select({ row: memoryFacts, distance })
        .from(memoryFacts)
        .where(
          and(
            eq(memoryFacts.organizationId, organizationId),
            opts.scopeKind
              ? eq(memoryFacts.scopeKind, opts.scopeKind)
              : undefined,
            opts.trustedOnly ? eq(memoryFacts.trusted, true) : undefined,
            sql`${memoryFacts.embedding} IS NOT NULL`,
            live(),
            isNull(memoryFacts.archivedAt),
          ),
        )
        .orderBy(distance)
        .limit(Math.min(Math.max(1, k), 50));
      return rows.map((r) => ({
        ...toFact(r.row),
        distance: Number(r.distance),
      }));
    });
  }

  /** Full-text candidates (simple config, so Hinglish words match as typed). */
  async textSearch(
    organizationId: string,
    scopes: MemoryScope[],
    query: string,
    k: number,
    asOf?: Date | null,
  ): Promise<(MemoryFact & { rank: number })[]> {
    const q = String(query || '').trim();
    if (!scopes.length || !q) return [];
    const tsq = sql`plainto_tsquery('simple', ${q})`;
    const rank = sql<number>`ts_rank(tsv, ${tsq})`;
    const rows = await this.db
      .select({ row: memoryFacts, rank })
      .from(memoryFacts)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          or(...scopes.map((s) => and(eq(memoryFacts.scopeKind, s.kind), eq(memoryFacts.scopeId, s.id)))),
          sql`tsv @@ ${tsq}`,
          isNull(memoryFacts.deletedAt),
          ...this.validAt(asOf),
        ),
      )
      .orderBy(desc(rank))
      .limit(k);
    return rows.map((r) => ({ ...toFact(r.row), rank: Number(r.rank) }));
  }

  /** Live now, or true at `asOf` (bi-temporal read). Archived rows are left out of recall. */
  private validAt(asOf?: Date | null) {
    if (!asOf) return [isNull(memoryFacts.validTo), isNull(memoryFacts.archivedAt)];
    return [
      sql`${memoryFacts.validFrom} <= ${asOf.toISOString()}::timestamptz`,
      or(isNull(memoryFacts.validTo), sql`${memoryFacts.validTo} > ${asOf.toISOString()}::timestamptz`)!,
    ];
  }

  /** Every row of a slot or a supersede chain, oldest first: "was true until …". */
  async timeline(organizationId: string, scope: MemoryScope, opts: { slotKey?: string | null; factId?: string | null }) {
    let slot = normalizeSlotKey(opts.slotKey ?? null);
    if (!slot && opts.factId) {
      const f = await this.get(organizationId, opts.factId);
      if (!f) throw new NotFoundException('Memory not found');
      slot = f.slotKey;
      if (!slot) {
        // Walk the supersede chain both ways.
        const chain = new Map<string, MemoryFact>([[f.id, f]]);
        let back = f.id;
        for (let i = 0; i < 20; i++) {
          const [prev] = await this.db
            .select()
            .from(memoryFacts)
            .where(and(inScope(organizationId, scope), eq(memoryFacts.supersededBy, back)))
            .limit(1);
          if (!prev || chain.has(prev.id)) break;
          chain.set(prev.id, toFact(prev));
          back = prev.id;
        }
        let fwd = f.supersededBy;
        for (let i = 0; fwd && i < 20 && !chain.has(fwd); i++) {
          const next = await this.get(organizationId, fwd);
          if (!next) break;
          chain.set(next.id, next);
          fwd = next.supersededBy;
        }
        return [...chain.values()].sort((a, b) => a.validFrom.localeCompare(b.validFrom));
      }
    }
    if (!slot) return [];
    const rows = await this.db
      .select()
      .from(memoryFacts)
      .where(and(inScope(organizationId, scope), eq(memoryFacts.slotKey, slot)))
      .orderBy(memoryFacts.validFrom)
      .limit(100);
    return rows.map(toFact);
  }

  async versions(organizationId: string, factId: string) {
    return this.db
      .select()
      .from(memoryFactVersions)
      .where(and(eq(memoryFactVersions.organizationId, organizationId), eq(memoryFactVersions.factId, factId)))
      .orderBy(memoryFactVersions.version);
  }

  /** Soft delete (restorable). */
  async remove(organizationId: string, id: string, byUserId: string | null): Promise<MemoryFact> {
    const [row] = await this.db
      .update(memoryFacts)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(memoryFacts.organizationId, organizationId), eq(memoryFacts.id, id), isNull(memoryFacts.deletedAt)))
      .returning();
    if (!row) throw new NotFoundException('Memory not found');
    await this.db.insert(memoryFactVersions).values({
      organizationId,
      factId: id,
      version: row.version,
      text: row.text,
      changedBy: byUserId,
      change: 'delete',
    });
    return toFact(row);
  }

  async restore(organizationId: string, id: string, byUserId: string | null): Promise<MemoryFact> {
    const [row] = await this.db
      .select()
      .from(memoryFacts)
      .where(and(eq(memoryFacts.organizationId, organizationId), eq(memoryFacts.id, id)))
      .limit(1);
    if (!row || !row.deletedAt) throw new NotFoundException('Memory not found');
    if (row.slotKey && !row.validTo) {
      const [clash] = await this.db
        .select({ id: memoryFacts.id })
        .from(memoryFacts)
        .where(
          and(
            eq(memoryFacts.organizationId, organizationId),
            eq(memoryFacts.scopeKind, row.scopeKind),
            eq(memoryFacts.scopeId, row.scopeId),
            eq(memoryFacts.slotKey, row.slotKey),
            live(),
          ),
        )
        .limit(1);
      if (clash) throw new BadRequestException('A newer fact holds this slot; edit that one instead');
    }
    const [updated] = await this.db
      .update(memoryFacts)
      .set({ deletedAt: null, archivedAt: null, updatedAt: new Date() })
      .where(eq(memoryFacts.id, id))
      .returning();
    await this.db.insert(memoryFactVersions).values({
      organizationId,
      factId: id,
      version: updated.version,
      text: updated.text,
      changedBy: byUserId,
      change: 'restore',
    });
    return toFact(updated);
  }

  /**
   * "Forget everything about X": soft-delete the live facts of a scope whose text matches. With no
   * text, the whole scope. Returns how many were removed.
   */
  async forgetMatching(organizationId: string, scope: MemoryScope, text: string | null, byUserId: string | null): Promise<number> {
    const q = String(text || '').trim();
    const rows = await this.db
      .update(memoryFacts)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          inScope(organizationId, scope),
          isNull(memoryFacts.deletedAt),
          q ? sql`(${memoryFacts.text} ILIKE ${'%' + q.replace(/[%_\\]/g, (c) => '\\' + c) + '%'} OR tsv @@ plainto_tsquery('simple', ${q}))` : undefined,
        ),
      )
      .returning({ id: memoryFacts.id, text: memoryFacts.text, version: memoryFacts.version });
    if (rows.length) {
      await this.db.insert(memoryFactVersions).values(
        rows.map((r) => ({ organizationId, factId: r.id, version: r.version, text: r.text, changedBy: byUserId, change: 'delete' })),
      );
    }
    return rows.length;
  }

  /** Erasure: hard delete every row of a scope (facts cascade to versions and links), blocks and cursors. */
  async eraseScope(organizationId: string, scope: MemoryScope): Promise<{ facts: number }> {
    return this.db.transaction(async (tx) => {
      const facts = await tx.delete(memoryFacts).where(inScope(organizationId, scope)).returning({ id: memoryFacts.id });
      await tx
        .delete(memoryLinks)
        .where(and(eq(memoryLinks.organizationId, organizationId), eq(memoryLinks.entityKind, scope.kind), eq(memoryLinks.entityId, scope.id)));
      await tx
        .delete(memoryBlocks)
        .where(and(eq(memoryBlocks.organizationId, organizationId), eq(memoryBlocks.scopeKind, scope.kind), eq(memoryBlocks.scopeId, scope.id)));
      await tx
        .delete(memoryIngestCursors)
        .where(
          and(
            eq(memoryIngestCursors.organizationId, organizationId),
            eq(memoryIngestCursors.scopeKind, scope.kind),
            eq(memoryIngestCursors.scopeId, scope.id),
          ),
        );
      return { facts: facts.length };
    });
  }

  // ── Legacy mirror (WS4 adapters) ──

  private legacyRef(table: string, id: string) {
    return sql`${memoryFacts.sourceRefs} @> ${JSON.stringify([{ kind: 'legacy', table, id }])}::jsonb`;
  }

  /**
   * The fact mirroring a row of an old store (source ref `{kind:'legacy', table, id}`): the live one
   * first, else the newest. With `deleted`, only a soft-deleted one (for restore).
   */
  async findByLegacy(
    organizationId: string,
    table: string,
    id: string,
    opts: { deleted?: boolean } = {},
  ): Promise<MemoryFact | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [row] = await this.db
      .select()
      .from(memoryFacts)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          this.legacyRef(table, id),
          opts.deleted ? sql`${memoryFacts.deletedAt} IS NOT NULL` : isNull(memoryFacts.deletedAt),
        ),
      )
      .orderBy(sql`${memoryFacts.validTo} IS NOT NULL`, desc(memoryFacts.createdAt))
      .limit(1);
    return row ? toFact(row) : null;
  }

  /** Adds a source ref to a fact (a mirrored row that matched an existing fact by text). */
  async addSourceRef(organizationId: string, id: string, ref: MemorySourceRef): Promise<void> {
    await this.db
      .update(memoryFacts)
      .set({ sourceRefs: sql`coalesce(${memoryFacts.sourceRefs}, '[]'::jsonb) || ${JSON.stringify([ref])}::jsonb` })
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          eq(memoryFacts.id, id),
          sql`NOT (coalesce(${memoryFacts.sourceRefs}, '[]'::jsonb) @> ${JSON.stringify([ref])}::jsonb)`,
        ),
      );
  }

  /** used_count for the facts mirroring these old-store rows (shadow mode: the old ids are marked). */
  async markUsedByLegacy(organizationId: string, table: string, ids: string[]): Promise<void> {
    const clean = [...new Set(ids.filter((i) => /^[0-9a-f-]{36}$/i.test(i)))].slice(0, 50);
    if (!clean.length) return;
    await this.db
      .update(memoryFacts)
      .set({ usedCount: sql`${memoryFacts.usedCount} + 1`, lastUsedAt: new Date() })
      .where(and(eq(memoryFacts.organizationId, organizationId), live(), or(...clean.map((id) => this.legacyRef(table, id)))));
  }

  /** Lead links of the given facts: fact id → lead ids (to hide facts about leads a viewer no longer sees). */
  async leadLinks(organizationId: string, factIds: string[]): Promise<Map<string, string[]>> {
    const ids = [...new Set(factIds.filter((i) => /^[0-9a-f-]{36}$/i.test(i)))];
    const out = new Map<string, string[]>();
    if (!ids.length) return out;
    const rows = await this.db
      .select({ from: memoryLinks.fromFact, lead: memoryLinks.entityId })
      .from(memoryLinks)
      .where(and(eq(memoryLinks.organizationId, organizationId), eq(memoryLinks.entityKind, 'lead'), inArray(memoryLinks.fromFact, ids)));
    for (const r of rows) if (r.lead) out.set(r.from, [...(out.get(r.from) ?? []), r.lead]);
    return out;
  }

  /**
   * Erasure: links from any scope's facts to this entity (a member fact "about lead X" loses the
   * link; its scope is not the lead's, so eraseScope alone would leave it).
   */
  async eraseEntityLinks(organizationId: string, entityKind: 'lead' | 'product' | 'member', entityId: string): Promise<number> {
    const rows = await this.db
      .delete(memoryLinks)
      .where(and(eq(memoryLinks.organizationId, organizationId), eq(memoryLinks.entityKind, entityKind), eq(memoryLinks.entityId, entityId)))
      .returning({ id: memoryLinks.id });
    return rows.length;
  }

  async markUsed(organizationId: string, ids: string[]): Promise<void> {
    const clean = [...new Set(ids.filter((i) => /^[0-9a-f-]{36}$/i.test(i)))].slice(0, 50);
    if (!clean.length) return;
    await this.db
      .update(memoryFacts)
      .set({ usedCount: sql`${memoryFacts.usedCount} + 1`, lastUsedAt: new Date() })
      .where(and(eq(memoryFacts.organizationId, organizationId), inArray(memoryFacts.id, clean)));
  }

  /**
   * Retention: archive live, unpinned, untouched, low-importance facts older than `days`. Owner
   * rules (trusted procedural) are never archived. Returns the count.
   */
  async archiveStale(organizationId: string, scope: MemoryScope, days: number, now = new Date()): Promise<number> {
    if (!days || days <= 0) return 0;
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    const rows = await this.db
      .update(memoryFacts)
      .set({ archivedAt: now })
      .where(
        and(
          inScope(organizationId, scope),
          live(),
          isNull(memoryFacts.archivedAt),
          eq(memoryFacts.pinned, false),
          lt(memoryFacts.importance, 0.4),
          sql`coalesce(${memoryFacts.lastUsedAt}, ${memoryFacts.createdAt}) < ${cutoff.toISOString()}::timestamptz`,
          sql`NOT (${memoryFacts.trusted} AND ${memoryFacts.memType} = 'procedural')`,
        ),
      )
      .returning({ id: memoryFacts.id });
    return rows.length;
  }

  /** Nightly decay: unused facts lose a little importance (floor 0.05; pinned untouched). */
  async decay(organizationId: string, scope: MemoryScope, factor = 0.97): Promise<void> {
    await this.db
      .update(memoryFacts)
      .set({ importance: sql`greatest(0.05, ${memoryFacts.importance} * ${factor})` })
      .where(
        and(
          inScope(organizationId, scope),
          live(),
          eq(memoryFacts.pinned, false),
          sql`coalesce(${memoryFacts.lastUsedAt}, ${memoryFacts.createdAt}) < now() - interval '7 days'`,
        ),
      );
  }

  // ── Links ──

  async link(
    organizationId: string,
    fromFact: string,
    to: { fact?: string; entityKind?: 'lead' | 'product' | 'member'; entityId?: string },
    relation: MemoryLinkRelation,
  ): Promise<void> {
    if (!to.fact && !(to.entityKind && to.entityId)) return;
    const [exists] = await this.db
      .select({ id: memoryLinks.id })
      .from(memoryLinks)
      .where(
        and(
          eq(memoryLinks.organizationId, organizationId),
          eq(memoryLinks.fromFact, fromFact),
          to.fact ? eq(memoryLinks.toFact, to.fact) : and(eq(memoryLinks.entityKind, to.entityKind!), eq(memoryLinks.entityId, to.entityId!)),
        ),
      )
      .limit(1);
    if (exists) return;
    await this.db.insert(memoryLinks).values({
      organizationId,
      fromFact,
      toFact: to.fact ?? null,
      entityKind: to.entityKind ?? null,
      entityId: to.entityId ?? null,
      relation,
    });
  }

  /** Facts one hop away from the given ones (both directions), live only. */
  async neighbours(organizationId: string, factIds: string[], limit = 10): Promise<MemoryFact[]> {
    const ids = factIds.filter((i) => /^[0-9a-f-]{36}$/i.test(i));
    if (!ids.length) return [];
    const links = await this.db
      .select({ from: memoryLinks.fromFact, to: memoryLinks.toFact })
      .from(memoryLinks)
      .where(
        and(
          eq(memoryLinks.organizationId, organizationId),
          or(inArray(memoryLinks.fromFact, ids), inArray(memoryLinks.toFact, ids)),
        ),
      )
      .limit(limit * 4);
    const seen = new Set(ids);
    const other = new Set<string>();
    for (const l of links) {
      for (const id of [l.from, l.to]) if (id && !seen.has(id)) other.add(id);
    }
    if (!other.size) return [];
    const facts = await this.db
      .select()
      .from(memoryFacts)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          inArray(memoryFacts.id, [...other].slice(0, limit)),
          live(),
          isNull(memoryFacts.archivedAt),
        ),
      );
    return facts.map(toFact);
  }

  /** Facts sharing an entity with each other (lead / product / member links). */
  async factsForEntity(organizationId: string, entityKind: string, entityId: string, limit = 20): Promise<MemoryFact[]> {
    const rows = await this.db
      .select({ row: memoryFacts })
      .from(memoryLinks)
      .innerJoin(memoryFacts, eq(memoryFacts.id, memoryLinks.fromFact))
      .where(
        and(
          eq(memoryLinks.organizationId, organizationId),
          eq(memoryLinks.entityKind, entityKind),
          eq(memoryLinks.entityId, entityId),
          live(),
        ),
      )
      .limit(limit);
    return rows.map((r) => toFact(r.row));
  }

  // ── Core blocks ──

  async blocks(organizationId: string, scopes: MemoryScope[]) {
    if (!scopes.length) return [];
    const rows = await this.db
      .select()
      .from(memoryBlocks)
      .where(
        and(
          eq(memoryBlocks.organizationId, organizationId),
          or(...scopes.map((s) => and(eq(memoryBlocks.scopeKind, s.kind), eq(memoryBlocks.scopeId, s.id)))),
        ),
      );
    return rows.map((r) => ({
      id: r.id,
      scope: { kind: r.scopeKind as MemoryScope['kind'], id: r.scopeId },
      label: r.label as MemoryBlockLabel,
      text: r.text,
      charCap: r.charCap,
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async upsertBlock(organizationId: string, scope: MemoryScope, label: MemoryBlockLabel, text: string, byUserId: string | null) {
    const cap = MEMORY_BLOCK_CHAR_CAP[label];
    const clean = normalizeFactText(scrubsContacts(scope.kind) ? scrubContactText(text) : text, cap);
    const [row] = await this.db
      .insert(memoryBlocks)
      .values({ organizationId, scopeKind: scope.kind, scopeId: scope.id, label, text: clean, charCap: cap, updatedBy: byUserId })
      .onConflictDoUpdate({
        target: [memoryBlocks.organizationId, memoryBlocks.scopeKind, memoryBlocks.scopeId, memoryBlocks.label],
        set: { text: clean, version: sql`${memoryBlocks.version} + 1`, updatedBy: byUserId, updatedAt: new Date() },
      })
      .returning();
    return { label, text: row.text, version: row.version, updatedAt: row.updatedAt.toISOString() };
  }

  /** Counts per scope for the Brain page header. */
  async counts(organizationId: string, scope: MemoryScope) {
    const [r] = await this.db
      .select({
        live: sql<number>`count(*) filter (where ${memoryFacts.validTo} is null and ${memoryFacts.deletedAt} is null and ${memoryFacts.archivedAt} is null)`,
        archived: sql<number>`count(*) filter (where ${memoryFacts.archivedAt} is not null and ${memoryFacts.deletedAt} is null)`,
        past: sql<number>`count(*) filter (where ${memoryFacts.validTo} is not null and ${memoryFacts.deletedAt} is null)`,
      })
      .from(memoryFacts)
      .where(inScope(organizationId, scope));
    return { live: Number(r?.live ?? 0), archived: Number(r?.archived ?? 0), past: Number(r?.past ?? 0) };
  }
}
