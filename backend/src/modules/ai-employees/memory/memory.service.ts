import { Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeMemory, aiEmployeeMemoryVersions } from '../../../core/database/schema/ai_employees_v2.js';
import { MEMORY_TOKEN_CAP, type ActorKind, type MemoryLayer, type MemoryProvenance } from '../contracts.js';
import { MemoryBridge } from '../../memory/adapters/memory-bridge.js';
import { LEGACY_TABLES, employeeMemoryTarget } from '../../memory/adapters/legacy-map.js';
import { scopesForSurface, type MemoryFactInput } from '../../memory/contracts.js';

export type MemoryRow = typeof aiEmployeeMemory.$inferSelect;
export const MEMORY_LAYERS: readonly MemoryLayer[] = ['job', 'role', 'person', 'lead', 'summary'];
/** About 4 characters a token: the prompt part stays under MEMORY_TOKEN_CAP. */
const CHAR_CAP = MEMORY_TOKEN_CAP * 4;

/** Only owner-written rows start trusted; customer, vendor, staff and self rows wait for "Trust this". */
export const startsTrusted = (p: MemoryProvenance) => p === 'owner';

/**
 * Memory layers with versions and provenance (plan §4 "Memory"). Every change writes a version row;
 * untrusted rows reach the prompt wrapped as data, never as instructions; memory never overrides
 * grants, limits or negotiation authority (the gate does not read it).
 */
@Injectable()
export class MemoryService {
  private readonly bridge: MemoryBridge;

  constructor(
    private readonly database: DatabaseService,
    // Memory v2 (docs/agent-memory): reached lazily, no module import; a no-op while the flag is off.
    @Optional() moduleRef?: ModuleRef,
  ) {
    this.bridge = new MemoryBridge(moduleRef);
  }

  private legacy(id: string) {
    return { table: LEGACY_TABLES.employee, id };
  }

  /** Memory v2 fact for a row as it is now (scope, provenance and type from legacy-map.ts). */
  private factInput(row: MemoryRow): MemoryFactInput & { block: boolean } {
    const t = employeeMemoryTarget(row);
    return {
      scope: t.scope,
      memType: t.memType,
      text: row.text,
      importance: t.importance,
      provenance: t.provenance,
      sourceRefs: row.sourceRunId ? [{ kind: 'run', id: row.sourceRunId }] : [],
      createdBy: row.trustedBy ?? null,
      block: t.block,
    };
  }

  /** Shadow write: a new row (or a summary) mirrors into memory v2. */
  private async mirrorNew(row: MemoryRow): Promise<void> {
    const { block, ...input } = this.factInput(row);
    if (block) return this.bridge.mirrorBlock(row.organizationId, 'employee', input.scope, 'summary', row.text);
    if (!row.text.trim()) return;
    await this.bridge.mirrorAdd(row.organizationId, 'employee', input, this.legacy(row.id));
  }

  /** Text or trust changed: the mirrored fact is closed and replaced (trust is part of its meaning). */
  private async mirrorChanged(row: MemoryRow): Promise<void> {
    const { block, ...input } = this.factInput(row);
    if (block) return this.bridge.mirrorBlock(row.organizationId, 'employee', input.scope, 'summary', row.text);
    if (!row.text.trim()) return;
    await this.bridge.mirrorReplace(row.organizationId, 'employee', this.legacy(row.id), input);
  }

  private get db() {
    return this.database.db;
  }

  async list(organizationId: string, employeeId: string, layer?: MemoryLayer | null): Promise<MemoryRow[]> {
    return this.db
      .select()
      .from(aiEmployeeMemory)
      .where(and(eq(aiEmployeeMemory.organizationId, organizationId), eq(aiEmployeeMemory.employeeId, employeeId), isNull(aiEmployeeMemory.deletedAt), ...(layer ? [eq(aiEmployeeMemory.layer, layer)] : [])))
      .orderBy(asc(aiEmployeeMemory.layer), desc(aiEmployeeMemory.updatedAt))
      .limit(200);
  }

  private async version(row: MemoryRow, by: { kind: ActorKind; userId?: string | null }): Promise<void> {
    await this.db.insert(aiEmployeeMemoryVersions).values({
      organizationId: row.organizationId,
      employeeId: row.employeeId,
      memoryId: row.id,
      version: row.version,
      text: row.text,
      provenance: row.provenance,
      trusted: row.trusted,
      changedByKind: by.kind,
      changedBy: by.userId ?? null,
    });
  }

  async add(input: { organizationId: string; employeeId: string; layer: MemoryLayer; subjectId?: string | null; text: string; provenance: MemoryProvenance; sourceRunId?: string | null; by: { kind: ActorKind; userId?: string | null }; tainted?: boolean }): Promise<MemoryRow> {
    // A run that read customer text writes untrusted memory whatever it claims (Rule of Two).
    const trusted = startsTrusted(input.provenance) && !input.tainted && (input.by.kind === 'human' || input.by.kind === 'super_admin');
    const [row] = await this.db
      .insert(aiEmployeeMemory)
      .values({
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        layer: input.layer,
        subjectId: input.subjectId ?? null,
        text: input.text.slice(0, 2000),
        provenance: input.provenance,
        trusted,
        trustedBy: trusted ? (input.by.userId ?? null) : null,
        sourceRunId: input.sourceRunId ?? null,
      })
      .returning();
    await this.version(row, input.by);
    await this.mirrorNew(row);
    return row;
  }

  /** A person edits the text: new version, and it is no longer trusted unless the owner edits it. */
  async update(organizationId: string, memoryId: string, text: string, by: { kind: ActorKind; userId?: string | null; isOwner?: boolean }): Promise<MemoryRow | null> {
    const [row] = await this.db
      .update(aiEmployeeMemory)
      .set({ text: text.slice(0, 2000), version: sql`${aiEmployeeMemory.version} + 1`, trusted: !!by.isOwner, trustedBy: by.isOwner ? (by.userId ?? null) : null, provenance: by.isOwner ? 'owner' : 'staff', updatedAt: new Date() })
      .where(and(eq(aiEmployeeMemory.organizationId, organizationId), eq(aiEmployeeMemory.id, memoryId), isNull(aiEmployeeMemory.deletedAt)))
      .returning();
    if (row) {
      await this.version(row, by);
      await this.mirrorChanged(row);
    }
    return row ?? null;
  }

  /** "Trust this" (owner only, checked by the caller). */
  async trust(organizationId: string, memoryId: string, by: { kind: ActorKind; userId: string }): Promise<MemoryRow | null> {
    if (by.kind !== 'human' && by.kind !== 'super_admin') return null;
    const [row] = await this.db
      .update(aiEmployeeMemory)
      .set({ trusted: true, trustedBy: by.userId, version: sql`${aiEmployeeMemory.version} + 1`, updatedAt: new Date() })
      .where(and(eq(aiEmployeeMemory.organizationId, organizationId), eq(aiEmployeeMemory.id, memoryId), isNull(aiEmployeeMemory.deletedAt)))
      .returning();
    if (row) {
      await this.version(row, by);
      // The lead layer stays untrusted in memory v2 (customer scope); other layers become owner facts.
      if (row.layer !== 'lead') await this.mirrorChanged(row);
    }
    return row ?? null;
  }

  async versions(organizationId: string, memoryId: string) {
    return this.db
      .select()
      .from(aiEmployeeMemoryVersions)
      .where(and(eq(aiEmployeeMemoryVersions.organizationId, organizationId), eq(aiEmployeeMemoryVersions.memoryId, memoryId)))
      .orderBy(desc(aiEmployeeMemoryVersions.version));
  }

  /** Back to an older version's text (as a new version; trust is as that version had it only for the owner). */
  async restore(organizationId: string, memoryId: string, version: number, by: { kind: ActorKind; userId?: string | null; isOwner?: boolean }): Promise<MemoryRow | null> {
    const [old] = await this.db
      .select()
      .from(aiEmployeeMemoryVersions)
      .where(and(eq(aiEmployeeMemoryVersions.organizationId, organizationId), eq(aiEmployeeMemoryVersions.memoryId, memoryId), eq(aiEmployeeMemoryVersions.version, version)))
      .limit(1);
    if (!old) return null;
    await this.db.update(aiEmployeeMemory).set({ deletedAt: null }).where(and(eq(aiEmployeeMemory.organizationId, organizationId), eq(aiEmployeeMemory.id, memoryId)));
    await this.bridge.mirrorRestore(organizationId, 'employee', this.legacy(memoryId), by.userId ?? null);
    return this.update(organizationId, memoryId, old.text, by);
  }

  async remove(organizationId: string, memoryId: string, by: { kind: ActorKind; userId?: string | null }): Promise<boolean> {
    const [row] = await this.db
      .update(aiEmployeeMemory)
      .set({ deletedAt: new Date(), version: sql`${aiEmployeeMemory.version} + 1`, updatedAt: new Date() })
      .where(and(eq(aiEmployeeMemory.organizationId, organizationId), eq(aiEmployeeMemory.id, memoryId), isNull(aiEmployeeMemory.deletedAt)))
      .returning();
    if (row) {
      await this.version(row, by);
      if (row.layer === 'summary') await this.bridge.mirrorBlock(organizationId, 'employee', { kind: 'employee', id: row.employeeId }, 'summary', '');
      else await this.bridge.mirrorRemove(organizationId, 'employee', this.legacy(row.id), by.userId ?? null);
    }
    return !!row;
  }

  /**
   * The prompt part: trusted rows as facts, untrusted ones as data; the lead layer only for this
   * run's lead. Memory v2 live mode reads the same scopes through recall (org + employee + the run's
   * lead) under the same cap; any failure falls back to the old rows. Only the run engine calls
   * this: the policy gate never reads memory.
   */
  async forPrompt(organizationId: string, employeeId: string, opts: { leadId?: string | null; query?: string | null } = {}): Promise<string> {
    const recalled = await this.bridge
      .recall('employee', {
        organizationId,
        scopes: scopesForSurface('employee', { organizationId, employeeId, leadId: opts.leadId ?? null }),
        query: String(opts.query || '').slice(0, 2000),
        tokenBudget: MEMORY_TOKEN_CAP,
      })
      .catch(() => null);
    // Never cut the text: a cut could drop the closing </untrusted_memory> tag. Recall keeps the budget.
    if (recalled) return recalled.text;
    const rows = await this.db
      .select()
      .from(aiEmployeeMemory)
      .where(
        and(
          eq(aiEmployeeMemory.organizationId, organizationId),
          eq(aiEmployeeMemory.employeeId, employeeId),
          isNull(aiEmployeeMemory.deletedAt),
          or(sql`${aiEmployeeMemory.layer} <> 'lead'`, opts.leadId ? eq(aiEmployeeMemory.subjectId, opts.leadId) : sql`false`),
        ),
      )
      .orderBy(desc(aiEmployeeMemory.trusted), asc(aiEmployeeMemory.layer), desc(aiEmployeeMemory.updatedAt))
      .limit(60);
    return memoryPromptText(rows);
  }
}

/** Pure: rows → prompt text under the cap (trusted first). */
export function memoryPromptText(rows: Array<Pick<MemoryRow, 'layer' | 'text' | 'trusted' | 'provenance'>>): string {
  const lines: string[] = [];
  let used = 0;
  for (const r of rows) {
    const t = (r.text || '').trim();
    if (!t) continue;
    const line = r.trusted ? `- [${r.layer}] ${t}` : `- [${r.layer}] <data source="${r.provenance}">${t.replace(/<\/?data[^>]*>/gi, '')}</data>`;
    if (used + line.length > CHAR_CAP) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}
