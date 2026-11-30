import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, gt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { memoryFacts, memoryIngestCursors } from '../../../core/database/schema/index.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../../ai/utils/ai-spend-cap.util.js';
import { MEMORY_AI_OPS, MEMORY_BLOCK_CHAR_CAP, type MemoryScope } from '../contracts.js';
import { MemoryStoreService } from '../memory-store.service.js';
import { MemorySettingsService } from '../memory-settings.service.js';
import { MemoryBudgetStop, MemoryWriteService } from './memory-write.service.js';
import { parseReflectReply, reflectSystemPrompt, reflectUserPrompt } from './reflect.js';

export type ReflectResult = { scopes: number; summaries: number; folded: number; archived: number; stopped?: 'budget' };

/**
 * Nightly consolidation (WS2 step 5): per scope active in the last day, decay unused facts,
 * archive stale low-importance ones (retention days), and — when reflect is on — one Haiku call
 * that rewrites the summary block and folds repeated episodes into one fact.
 */
@Injectable()
export class MemoryReflectService {
  private readonly logger = new Logger(MemoryReflectService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly store: MemoryStoreService,
    private readonly settings: MemorySettingsService,
    private readonly writer: MemoryWriteService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Scopes with facts written or used, or an ingest run, in the last 24 hours. */
  async activeScopes(organizationId: string, now = new Date()): Promise<MemoryScope[]> {
    const since = new Date(now.getTime() - 86_400_000);
    const a = await this.database.db
      .selectDistinct({ kind: memoryFacts.scopeKind, id: memoryFacts.scopeId })
      .from(memoryFacts)
      .where(
        and(
          eq(memoryFacts.organizationId, organizationId),
          or(gt(memoryFacts.updatedAt, since), sql`${memoryFacts.lastUsedAt} > ${since.toISOString()}::timestamptz`),
        ),
      )
      .limit(500);
    const b = await this.database.db
      .selectDistinct({ kind: memoryIngestCursors.scopeKind, id: memoryIngestCursors.scopeId })
      .from(memoryIngestCursors)
      .where(and(eq(memoryIngestCursors.organizationId, organizationId), gt(memoryIngestCursors.lastRunAt, since)))
      .limit(500);
    const seen = new Map<string, MemoryScope>();
    for (const r of [...a, ...b]) seen.set(`${r.kind}:${r.id}`, { kind: r.kind as MemoryScope['kind'], id: r.id });
    return [...seen.values()];
  }

  async reflectOrg(organizationId: string, now = new Date()): Promise<ReflectResult> {
    const out: ReflectResult = { scopes: 0, summaries: 0, folded: 0, archived: 0 };
    const state = await this.settings.state(organizationId);
    if (!state.enabled || state.mode === 'off') return out;
    for (const scope of await this.activeScopes(organizationId, now)) {
      out.scopes++;
      await this.store.decay(organizationId, scope);
      out.archived += await this.store.archiveStale(organizationId, scope, state.retentionDays, now);
      if (!state.reflect) continue;
      try {
        const r = await this.reflectScope(organizationId, scope);
        out.summaries += r.summary ? 1 : 0;
        out.folded += r.folded;
      } catch (e) {
        if (e instanceof MemoryBudgetStop) {
          out.stopped = 'budget';
          break;
        }
        this.logger.warn(`reflect failed for ${scope.kind}:${scope.id}: ${e instanceof Error ? e.message : e}`);
      }
    }
    return out;
  }

  async reflectScope(organizationId: string, scope: MemoryScope): Promise<{ summary: boolean; folded: number }> {
    const facts = (await this.store.listLive(organizationId, [scope], { limit: 60 })).slice(0, 60);
    if (facts.length < 3) return { summary: false, folded: 0 };
    const cap = MEMORY_BLOCK_CHAR_CAP.summary;
    const current = (await this.store.blocks(organizationId, [scope])).find((b) => b.label === 'summary')?.text ?? '';
    const { prompt, refs } = reflectUserPrompt(facts, current);
    let raw: string;
    try {
      const ai = this.moduleRef.get(AiCoreService, { strict: false });
      const res = await ai.generateForService(organizationId, MEMORY_AI_OPS.reflect, prompt, reflectSystemPrompt(scope.kind, cap), {
        forceJson: true,
        timeoutMs: 60_000,
      });
      raw = String(res?.text ?? '');
    } catch (e) {
      if (e instanceof AiSpendCapExceededError) throw new MemoryBudgetStop();
      throw e;
    }
    const parsed = parseReflectReply(raw, refs, cap);
    if (parsed.summary) await this.store.upsertBlock(organizationId, scope, 'summary', parsed.summary, null);
    let folded = 0;
    if (parsed.facts.length) {
      const res = await this.writer.writeCandidates(organizationId, scope, parsed.facts, { statedAs: 'self', sourceKind: 'run' });
      folded = res.added + res.superseded + res.updated;
      // The episodes a folded fact replaces are archived (kept for the timeline, out of recall).
      for (const c of parsed.facts) {
        for (const id of c.episodeIds) {
          const f = facts.find((x) => x.id === id);
          if (f && f.memType === 'episodic' && !f.pinned) {
            await this.database.db
              .update(memoryFacts)
              .set({ archivedAt: new Date() })
              .where(and(eq(memoryFacts.organizationId, organizationId), eq(memoryFacts.id, id)));
          }
        }
      }
    }
    return { summary: !!parsed.summary, folded };
  }
}
