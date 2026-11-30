import { Logger } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { MemoryStoreService } from '../memory-store.service.js';
import { MemorySettingsService } from '../memory-settings.service.js';
import { MemoryRecallService } from '../recall/memory-recall.service.js';
import { MemoryIngestService } from '../ingest/memory-ingest.service.js';
import { MemoryWriteService } from '../ingest/memory-write.service.js';
import type {
  MemoryBlockLabel,
  MemoryFactInput,
  MemoryIngestSource,
  MemoryScope,
  MemorySurface,
  RecallInput,
  RecallResult,
} from '../contracts.js';

type Legacy = { table: string; id: string };
type Services = {
  settings: MemorySettingsService;
  store: MemoryStoreService;
  recall: MemoryRecallService;
  ingest: MemoryIngestService;
  writer: MemoryWriteService | null;
};

/**
 * The one door the old memory stores (AI Agent, AI Employees v2, customer reply AI) use to reach
 * memory v2 (WS4). Plain class, not a provider: services are found lazily through ModuleRef with
 * `strict: false`, so no adapter module imports MemoryModule and no import cycle can form.
 *
 * Every method is a no-op unless MemorySettingsService says so (flag + mode + surface switch):
 * shadow = mirror writes only; live = also read through recall. Nothing here ever throws: memory v2
 * must never break a turn, a Brain page edit or a run.
 */
export class MemoryBridge {
  private readonly logger = new Logger('MemoryBridge');
  private cached: Services | null | undefined;

  constructor(private readonly moduleRef?: Pick<ModuleRef, 'get'> | null) {}

  private services(): Services | null {
    if (this.cached !== undefined) return this.cached;
    if (!this.moduleRef) return (this.cached = null);
    const find = <T>(cls: new (...a: any[]) => T): T | null => {
      try {
        return (this.moduleRef!.get(cls as any, { strict: false }) as T) ?? null;
      } catch {
        return null;
      }
    };
    const settings = find(MemorySettingsService);
    const store = find(MemoryStoreService);
    const recall = find(MemoryRecallService);
    const ingest = find(MemoryIngestService);
    // Not cached as "missing" while Nest is still wiring: a later call tries again.
    if (!settings || !store || !recall || !ingest) return null;
    return (this.cached = { settings, store, recall, ingest, writer: find(MemoryWriteService) });
  }

  private warn(what: string, e: unknown) {
    this.logger.debug(`memory v2 ${what} skipped: ${e instanceof Error ? e.message : String(e)}`);
  }

  /** Mirror writes are on for this surface (shadow or live). */
  async writes(organizationId: string, surface: MemorySurface): Promise<boolean> {
    const s = this.services();
    if (!s) return false;
    return s.settings.writes(organizationId, surface).catch(() => false);
  }

  /** Prompts read through recall for this surface (live only). */
  async reads(organizationId: string, surface: MemorySurface): Promise<boolean> {
    const s = this.services();
    if (!s) return false;
    return s.settings.reads(organizationId, surface).catch(() => false);
  }

  /** A new row exists for the scope (ingest is debounced). MemoryIngestService checks the switch. */
  async markDirty(organizationId: string, scope: MemoryScope, source: MemoryIngestSource): Promise<void> {
    const s = this.services();
    if (!s) return;
    await s.ingest.markDirty(organizationId, scope, source).catch((e) => this.warn('markDirty', e));
  }

  /** Mirror a new old-store row as a fact (with its legacy ref, so backfill skips it). */
  async mirrorAdd(
    organizationId: string,
    surface: MemorySurface,
    input: MemoryFactInput,
    legacy: Legacy,
    links: { entityKind: 'lead' | 'product' | 'member'; entityId: string }[] = [],
  ): Promise<string | null> {
    const s = this.services();
    if (!s || !(await this.writes(organizationId, surface))) return null;
    try {
      const ref = { kind: 'legacy' as const, table: legacy.table, id: legacy.id };
      const res = await s.store.add(organizationId, { ...input, sourceRefs: [...(input.sourceRefs ?? []), ref] });
      if (res.action === 'noop') await s.store.addSourceRef(organizationId, res.fact.id, ref);
      for (const l of links) {
        await s.store.link(organizationId, res.fact.id, l, `about_${l.entityKind}` as const);
      }
      // The vector comes in the background (one embedding call), never in the caller's path.
      if (s.writer) void s.writer.fillEmbeddings(organizationId, input.scope, 3).catch(() => undefined);
      return res.fact.id;
    } catch (e) {
      this.warn('mirrorAdd', e);
      return null;
    }
  }

  /** Same meaning, new words / pin: edit the mirrored fact in place (new version). */
  async mirrorEdit(
    organizationId: string,
    surface: MemorySurface,
    legacy: Legacy,
    patch: { text?: string; pinned?: boolean },
    byUserId: string | null,
  ): Promise<void> {
    const s = this.services();
    if (!s || !(await this.writes(organizationId, surface))) return;
    try {
      const fact = await s.store.findByLegacy(organizationId, legacy.table, legacy.id);
      if (!fact || fact.validTo) return;
      await s.store.editText(organizationId, fact.id, patch, byUserId);
      if (patch.text !== undefined && s.writer) void s.writer.fillEmbeddings(organizationId, fact.scope, 3).catch(() => undefined);
    } catch (e) {
      this.warn('mirrorEdit', e);
    }
  }

  /**
   * Meaning or trust changed (an employee memory edited by a non-owner, "Trust this"): close the
   * mirrored fact and add the replacement. No mirror yet → plain add.
   */
  async mirrorReplace(organizationId: string, surface: MemorySurface, legacy: Legacy, input: MemoryFactInput): Promise<void> {
    const s = this.services();
    if (!s || !(await this.writes(organizationId, surface))) return;
    try {
      const ref = { kind: 'legacy' as const, table: legacy.table, id: legacy.id };
      const withRef = { ...input, sourceRefs: [...(input.sourceRefs ?? []), ref] };
      const fact = await s.store.findByLegacy(organizationId, legacy.table, legacy.id);
      if (fact && !fact.validTo && fact.scope.kind === input.scope.kind && fact.scope.id === input.scope.id) {
        await s.store.supersede(organizationId, fact.id, withRef);
      } else {
        const res = await s.store.add(organizationId, withRef);
        if (res.action === 'noop') await s.store.addSourceRef(organizationId, res.fact.id, ref);
      }
      if (s.writer) void s.writer.fillEmbeddings(organizationId, input.scope, 3).catch(() => undefined);
    } catch (e) {
      this.warn('mirrorReplace', e);
    }
  }

  async mirrorRemove(organizationId: string, surface: MemorySurface, legacy: Legacy, byUserId: string | null): Promise<void> {
    const s = this.services();
    if (!s || !(await this.writes(organizationId, surface))) return;
    try {
      const fact = await s.store.findByLegacy(organizationId, legacy.table, legacy.id);
      if (fact) await s.store.remove(organizationId, fact.id, byUserId);
    } catch (e) {
      this.warn('mirrorRemove', e);
    }
  }

  async mirrorRestore(organizationId: string, surface: MemorySurface, legacy: Legacy, byUserId: string | null): Promise<void> {
    const s = this.services();
    if (!s || !(await this.writes(organizationId, surface))) return;
    try {
      const fact = await s.store.findByLegacy(organizationId, legacy.table, legacy.id, { deleted: true });
      if (fact) await s.store.restore(organizationId, fact.id, byUserId);
    } catch (e) {
      this.warn('mirrorRestore', e);
    }
  }

  /** "Clear all": every live fact of the scope is soft-deleted (restorable on the Brain page). */
  async mirrorClearScope(organizationId: string, surface: MemorySurface, scope: MemoryScope, byUserId: string | null): Promise<void> {
    const s = this.services();
    if (!s || !(await this.writes(organizationId, surface))) return;
    await s.store.forgetMatching(organizationId, scope, null, byUserId).catch((e) => this.warn('mirrorClearScope', e));
  }

  async mirrorBlock(organizationId: string, surface: MemorySurface, scope: MemoryScope, label: MemoryBlockLabel, text: string): Promise<void> {
    const s = this.services();
    if (!s || !(await this.writes(organizationId, surface))) return;
    await s.store.upsertBlock(organizationId, scope, label, text, null).catch((e) => this.warn('mirrorBlock', e));
  }

  /** Live read. null = not live (or recall failed): the caller keeps its old prompt text. */
  async recall(surface: MemorySurface, input: RecallInput): Promise<RecallResult | null> {
    const s = this.services();
    if (!s || !(await this.reads(input.organizationId, surface))) return null;
    try {
      return await s.recall.recall(input);
    } catch (e) {
      this.warn('recall', e);
      return null;
    }
  }

  /** Lead links of recalled facts (fact id → lead ids). */
  async leadLinks(organizationId: string, factIds: string[]): Promise<Map<string, string[]>> {
    const s = this.services();
    if (!s) return new Map();
    return s.store.leadLinks(organizationId, factIds).catch(() => new Map<string, string[]>());
  }

  /** `[used: M#]`: fact ids (live mode) and old-store ids (shadow mode) both count. */
  async markUsed(organizationId: string, surface: MemorySurface, ids: string[], legacyTable?: string): Promise<void> {
    const s = this.services();
    if (!s || !ids.length || !(await this.writes(organizationId, surface))) return;
    try {
      await s.recall.markUsed(organizationId, ids);
      if (legacyTable) await s.store.markUsedByLegacy(organizationId, legacyTable, ids);
    } catch (e) {
      this.warn('markUsed', e);
    }
  }

  /** Old-store ids behind the given facts (live mode: marking a fact also bumps its old row). */
  async legacyIdsOf(organizationId: string, surface: MemorySurface, factIds: string[], table: string): Promise<string[]> {
    const s = this.services();
    if (!s || !factIds.length || !(await this.reads(organizationId, surface))) return [];
    const out: string[] = [];
    for (const id of factIds.slice(0, 50)) {
      const f = await s.store.get(organizationId, id).catch(() => null);
      for (const r of f?.sourceRefs ?? []) if (r.kind === 'legacy' && r.table === table && r.id) out.push(r.id);
    }
    return out;
  }
}
