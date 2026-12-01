/**
 * AI orchestration redesign §10k — semantic rule/policy retrieval. See
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10k for the research and design
 * rationale (2026 industry practice: metadata/category filter first, semantic similarity narrows the
 * remainder — not a pure vector search, and not the "everything untagged gets included" fallback this
 * replaces).
 *
 * Pure function — in-memory cosine similarity, not a pgvector query. Used where the candidate set is
 * already fetched (RetrieveService already has the org's full behaviorRules list from
 * ContextBuilderService), so a second DB round-trip per turn would be wasted work.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
