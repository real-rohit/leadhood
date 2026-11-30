import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { aiEmployeeMemory, assistantMemoryItems, memoryFacts } from '../../core/database/schema/index.js';
import { ASSISTANT_KIND_IMPORTANCE, ASSISTANT_KIND_TYPE, LEGACY_TABLES, assistantProvenance, employeeMemoryTarget } from './adapters/legacy-map.js';
import { MemoryStoreService } from './memory-store.service.js';
import { MemorySettingsService } from './memory-settings.service.js';

export type BackfillResult = { assistant: number; employees: number; skipped: number };

/**
 * One-time copy of the old stores into memory_facts for ONE org (WS4 / plan 0366). Run by an owner
 * or Super Admin when memory v2 is switched on for the org, not by a migration (a migration would
 * touch every org's data on deploy). Idempotent: a row whose legacy id is already copied is skipped.
 * Old tables stay as they are (read-only mirror for one release).
 */
@Injectable()
export class MemoryBackfillService {
  constructor(
    private readonly database: DatabaseService,
    private readonly store: MemoryStoreService,
    private readonly settings: MemorySettingsService,
  ) {}

  private async copied(organizationId: string, table: string): Promise<Set<string>> {
    const rows = await this.database.db
      .select({ id: sql<string>`ref->>'id'` })
      .from(sql`${memoryFacts}, jsonb_array_elements(${memoryFacts.sourceRefs}) ref`)
      .where(and(eq(memoryFacts.organizationId, organizationId), sql`ref->>'kind' = 'legacy' AND ref->>'table' = ${table}`));
    return new Set(rows.map((r) => r.id));
  }

  async backfillOrg(organizationId: string): Promise<BackfillResult> {
    const state = await this.settings.state(organizationId);
    if (!state.enabled) return { assistant: 0, employees: 0, skipped: 0 };
    const out: BackfillResult = { assistant: 0, employees: 0, skipped: 0 };
    const db = this.database.db;

    const doneA = await this.copied(organizationId, LEGACY_TABLES.assistant);
    const items = await db
      .select()
      .from(assistantMemoryItems)
      .where(and(eq(assistantMemoryItems.organizationId, organizationId), isNull(assistantMemoryItems.deletedAt)));
    for (const it of items) {
      if (doneA.has(it.id)) {
        out.skipped++;
        continue;
      }
      const leadId = typeof (it.sourceRef as any)?.leadId === 'string' ? (it.sourceRef as any).leadId : null;
      const res = await this.store.add(organizationId, {
        scope: { kind: 'member', id: it.userId },
        memType: ASSISTANT_KIND_TYPE[it.kind] ?? 'semantic',
        text: it.text,
        importance: ASSISTANT_KIND_IMPORTANCE[it.kind] ?? 0.5,
        confidence: Number(it.confidence ?? 0.7),
        provenance: assistantProvenance(it.source),
        pinned: it.pinned,
        validFrom: it.createdAt,
        sourceRefs: [{ kind: 'legacy', table: LEGACY_TABLES.assistant, id: it.id }],
        createdBy: it.createdBy ?? null,
      });
      if (leadId && /^[0-9a-f-]{36}$/i.test(leadId)) {
        await this.store.link(organizationId, res.fact.id, { entityKind: 'lead', entityId: leadId }, 'about_lead');
      }
      out.assistant++;
    }

    const doneE = await this.copied(organizationId, LEGACY_TABLES.employee);
    const rows = await db
      .select()
      .from(aiEmployeeMemory)
      .where(and(eq(aiEmployeeMemory.organizationId, organizationId), isNull(aiEmployeeMemory.deletedAt)));
    for (const r of rows) {
      if (doneE.has(r.id) || !r.text.trim()) {
        out.skipped++;
        continue;
      }
      const t = employeeMemoryTarget(r);
      if (t.block) {
        await this.store.upsertBlock(organizationId, t.scope, 'summary', r.text, null);
        out.employees++;
        continue;
      }
      await this.store.add(organizationId, {
        scope: t.scope,
        memType: t.memType,
        text: r.text,
        importance: t.importance,
        // Owner-trusted rows copy as owner facts; the lead layer is never trusted (legacy-map.ts).
        provenance: t.provenance,
        validFrom: r.createdAt,
        sourceRefs: [{ kind: 'legacy', table: LEGACY_TABLES.employee, id: r.id }],
      });
      out.employees++;
    }
    await this.settings.markBackfilled(organizationId);
    return out;
  }
}
