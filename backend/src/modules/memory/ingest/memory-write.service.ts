import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../../ai/utils/ai-spend-cap.util.js';
import { MemoryStoreService } from '../memory-store.service.js';
import { MemoryEmbedderService } from '../memory-embedder.service.js';
import {
  MEMORY_AI_OPS,
  factClassFor,
  type MemoryFact,
  type MemoryProvenance,
  type MemoryScope,
  type MemorySourceRef,
} from '../contracts.js';
import { extractSystemPrompt, extractUserPrompt, parseExtractReply, type Episode, type FactCandidate } from './extract.js';
import {
  COMPARE_SIMILARITY,
  DUPLICATE_SIMILARITY,
  consolidateSystemPrompt,
  consolidateUserPrompt,
  parseConsolidateReply,
} from './consolidate.js';
import { similarity } from '../recall/scoring.js';

const TRUSTED_PROVENANCE = new Set<MemoryProvenance>(['owner', 'staff', 'system']);

/** The AI spend cap stopped the run; the caller keeps its cursor and tries later. */
export class MemoryBudgetStop extends Error {
  constructor() {
    super('AI spend cap reached; memory ingest waits');
  }
}

export type WriteSummary = { added: number; updated: number; superseded: number; noop: number; facts: MemoryFact[] };

export type IngestOptions = {
  /** Provenance of what people said in the episodes (stated facts). */
  statedAs: MemoryProvenance;
  sourceKind: MemorySourceRef['kind'];
  /** Entities to link every new fact to (cheap, no LLM). */
  links?: { entityKind: 'lead' | 'product' | 'member'; entityId: string }[];
};

/**
 * Write path (WS2), Mem0-style: one extract call per burst, then per candidate either the slot
 * fast path (no LLM), a plain add (nothing similar), or one consolidate call that picks
 * ADD / UPDATE / SUPERSEDE / NOOP. Text calls run on the extraction route (Claude Haiku by default)
 * through generateForService, so the spend cap applies; a cap hit throws MemoryBudgetStop.
 */
@Injectable()
export class MemoryWriteService {
  private readonly logger = new Logger(MemoryWriteService.name);

  constructor(
    private readonly store: MemoryStoreService,
    private readonly embedder: MemoryEmbedderService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get ai(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  private async llm(organizationId: string, op: string, prompt: string, system: string): Promise<string> {
    try {
      const res = await this.ai.generateForService(organizationId, op, prompt, system, { forceJson: true, timeoutMs: 45_000 });
      return String(res?.text ?? '');
    } catch (e) {
      if (e instanceof AiSpendCapExceededError) throw new MemoryBudgetStop();
      throw e;
    }
  }

  /** Extract candidates from episodes (one LLM call). */
  async extract(organizationId: string, scope: MemoryScope, episodes: Episode[]): Promise<FactCandidate[]> {
    if (!episodes.length) return [];
    const { prompt, refs } = extractUserPrompt(episodes);
    const raw = await this.llm(organizationId, MEMORY_AI_OPS.extract, prompt, extractSystemPrompt(scope.kind));
    return parseExtractReply(raw, refs);
  }

  /** Episodes → facts in the scope. */
  async ingest(organizationId: string, scope: MemoryScope, episodes: Episode[], opts: IngestOptions): Promise<WriteSummary> {
    const candidates = await this.extract(organizationId, scope, episodes);
    return this.writeCandidates(organizationId, scope, candidates, opts);
  }

  async writeCandidates(
    organizationId: string,
    scope: MemoryScope,
    candidates: FactCandidate[],
    opts: IngestOptions,
  ): Promise<WriteSummary> {
    const out: WriteSummary = { added: 0, updated: 0, superseded: 0, noop: 0, facts: [] };
    for (const c of candidates) {
      const provenance: MemoryProvenance = c.basis === 'inferred' ? 'self' : opts.statedAs;
      const sourceRefs: MemorySourceRef[] = c.episodeIds.slice(0, 5).map((id) => ({ kind: opts.sourceKind, id }));
      const input = {
        scope,
        memType: c.memType,
        slotKey: c.slotKey,
        text: c.text,
        importance: c.importance,
        provenance,
        validFrom: c.validFrom ? new Date(c.validFrom) : null,
        sourceRefs,
        factClass: factClassFor(provenance, c.basis),
        topic: scope.kind === 'lead' ? (c.topic ?? null) : null,
      };
      const embedding = await this.embedder.embed(organizationId, c.text);

      // Slot fast path: the store supersedes the live slot holder, no LLM.
      if (c.slotKey) {
        const holder = await this.store.liveSlot(organizationId, scope, c.slotKey);
        // An untrusted claim never replaces a trusted slot value: it is kept as its own note.
        if (holder?.trusted && !TRUSTED_PROVENANCE.has(provenance)) input.slotKey = null;
        const res = await this.store.add(organizationId, input, embedding);
        this.count(out, res.action);
        if (res.action !== 'noop') out.facts.push(res.fact);
        await this.linkAll(organizationId, res.fact.id, opts);
        continue;
      }

      const similar = embedding ? await this.store.nearest(organizationId, [scope], embedding, 5) : [];
      const close = similar.filter((f) => !f.validTo && similarity(f.distance) >= COMPARE_SIMILARITY);
      if (close[0] && similarity(close[0].distance) >= DUPLICATE_SIMILARITY) {
        out.noop++;
        continue;
      }
      if (!close.length) {
        const res = await this.store.add(organizationId, input, embedding);
        this.count(out, res.action);
        if (res.action !== 'noop') out.facts.push(res.fact);
        await this.linkAll(organizationId, res.fact.id, opts);
        continue;
      }

      const { prompt, refs } = consolidateUserPrompt(c.text, close);
      const decision = parseConsolidateReply(
        await this.llm(organizationId, MEMORY_AI_OPS.consolidate, prompt, consolidateSystemPrompt()),
        refs,
      );
      if (decision.action === 'noop') {
        out.noop++;
        continue;
      }
      if (decision.action === 'update' && decision.targetId && decision.text) {
        const target = close.find((f) => f.id === decision.targetId);
        // Never let customer text rewrite a trusted fact in place: add it as its own row instead.
        if (target && (!target.trusted || TRUSTED_PROVENANCE.has(provenance))) {
          const newEmbedding = await this.embedder.embed(organizationId, decision.text);
          const fact = await this.store.editText(organizationId, decision.targetId, { text: decision.text }, null, newEmbedding);
          out.updated++;
          out.facts.push(fact);
          continue;
        }
      }
      if (decision.action === 'supersede' && decision.targetId) {
        const target = close.find((f) => f.id === decision.targetId);
        // Untrusted text never closes a trusted fact (an owner rule outlives a customer's claim).
        if (target && (!target.trusted || TRUSTED_PROVENANCE.has(provenance))) {
          const res = await this.store.supersede(organizationId, decision.targetId, input, embedding);
          out.superseded++;
          out.facts.push(res.fact);
          await this.linkAll(organizationId, res.fact.id, opts);
          continue;
        }
      }
      const res = await this.store.add(organizationId, input, embedding);
      this.count(out, res.action);
      if (res.action !== 'noop') out.facts.push(res.fact);
      await this.linkAll(organizationId, res.fact.id, opts);
    }
    return out;
  }

  private count(out: WriteSummary, action: 'add' | 'supersede' | 'noop') {
    if (action === 'add') out.added++;
    else if (action === 'supersede') out.superseded++;
    else out.noop++;
  }

  private async linkAll(organizationId: string, factId: string, opts: IngestOptions) {
    for (const l of opts.links ?? []) {
      await this.store.link(organizationId, factId, { entityKind: l.entityKind, entityId: l.entityId }, `about_${l.entityKind}` as const);
    }
  }

  /** Fill vectors for facts written without one (no key at the time, backfill). */
  async fillEmbeddings(organizationId: string, scope: MemoryScope, limit = 25): Promise<number> {
    let n = 0;
    for (const row of await this.store.withoutEmbedding(organizationId, scope, limit)) {
      const v = await this.embedder.embed(organizationId, row.text);
      if (!v) break;
      await this.store.setEmbedding(organizationId, row.id, v);
      n++;
    }
    return n;
  }
}
