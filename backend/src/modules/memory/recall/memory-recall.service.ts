import { Injectable } from '@nestjs/common';
import { MemoryStoreService } from '../memory-store.service.js';
import { MemoryEmbedderService } from '../memory-embedder.service.js';
import type { MemoryFact, RecallInput, RecallResult, RecalledFact } from '../contracts.js';
import { cutToBudget, dropNearDuplicates, finalScore, reciprocalRankFusion, similarity } from './scoring.js';
import { formatRecall } from './recall-format.js';

const CANDIDATES = 30;
/** Below this cosine similarity a vector hit is noise, not a memory. */
const MIN_SIMILARITY = 0.55;

/**
 * Read path (WS3): core blocks and pinned facts always; then hybrid candidates (vector + full
 * text, fused by reciprocal rank), plus one hop over memory_links; score × recency × importance ×
 * trust; drop near-duplicates; cut to the token budget. No LLM call; at most one embedding call
 * (cached for repeat text). Scopes come from the caller, built from the server-side viewer.
 */
@Injectable()
export class MemoryRecallService {
  constructor(
    private readonly store: MemoryStoreService,
    private readonly embedder: MemoryEmbedderService,
  ) {}

  async recall(input: RecallInput): Promise<RecallResult> {
    const { organizationId, scopes } = input;
    const budget = input.tokenBudget ?? 600;
    if (!scopes.length) return { blocks: [], facts: [], text: '', map: {} };
    const orgTrustedOnly = !!input.orgTrustedOnly;
    const allowed = (f: MemoryFact) =>
      scopes.some((s) => s.kind === f.scope.kind && s.id === f.scope.id) &&
      !(orgTrustedOnly && f.scope.kind === 'org' && !f.trusted);

    const blocks = (await this.store.blocks(organizationId, scopes)).filter((b) => b.text.trim());
    const pinned = input.asOf
      ? []
      : (await this.store.listLive(organizationId, scopes, { limit: 40 })).filter((f) => f.pinned && allowed(f));

    const query = String(input.query || '').trim();
    const relevance = new Map<string, number>();
    const byId = new Map<string, MemoryFact>();
    for (const f of pinned) byId.set(f.id, f);

    if (query) {
      const [vector, text] = await Promise.all([
        this.embedder.embed(organizationId, query).then((v) =>
          v ? this.store.nearest(organizationId, scopes, v, CANDIDATES, input.asOf) : [],
        ),
        this.store.textSearch(organizationId, scopes, query, CANDIDATES, input.asOf),
      ]);
      const vec = vector.filter((f) => similarity(f.distance) >= MIN_SIMILARITY && allowed(f));
      const txt = text.filter(allowed);
      for (const f of [...vec, ...txt]) byId.set(f.id, f);
      const fused = reciprocalRankFusion([vec.map((f) => f.id), txt.map((f) => f.id)]);
      for (const [id, s] of fused) relevance.set(id, s);

      // One hop: neighbours of the top hits, at half the weakest fused score.
      const top = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => id);
      if (top.length && !input.asOf) {
        const floor = Math.min(...[...fused.values()]) / 2;
        for (const n of await this.store.neighbours(organizationId, top, 8)) {
          if (!allowed(n) || byId.has(n.id)) continue;
          byId.set(n.id, n);
          relevance.set(n.id, floor);
        }
      }
    }
    const pinBase = Math.max(0.02, ...[...relevance.values()]);
    for (const f of pinned) relevance.set(f.id, Math.max(relevance.get(f.id) ?? 0, pinBase));

    const now = Date.now();
    const ranked = [...byId.values()]
      .map((f) => ({ f, score: finalScore(relevance.get(f.id) ?? 0, f, now) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    const blockChars = blocks.reduce((n, b) => n + b.text.length, 0);
    const kept = cutToBudget(
      dropNearDuplicates(ranked.map((x) => ({ ...x.f, score: x.score }))),
      Math.max(50, budget - Math.ceil(blockChars / 4)),
    );
    const map: Record<string, string> = {};
    const facts: RecalledFact[] = kept.map((f, i) => {
      const ref = `M${i + 1}`;
      map[ref] = f.id;
      return { ...f, ref };
    });
    const blockOut = blocks.map((b) => ({ scope: b.scope, label: b.label, text: b.text }));
    return { blocks: blockOut, facts, text: formatRecall(blockOut, facts), map };
  }

  /** Marks the facts a reply used (`[used: M2]`). */
  async markUsed(organizationId: string, ids: string[]) {
    await this.store.markUsed(organizationId, ids);
  }
}
