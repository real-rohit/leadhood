/**
 * Preferred-products guidance for the reply prompt (§10bc). Used to live inside the old
 * [GOAL CONTEXT] block (goal-prompt-builder.service.ts); the ids now come only from the active
 * template offer and runtimeContext.preferredProductIds.
 */
export function buildPreferredProductsBlock(productIds: string[]): string {
  const ids = [...new Set(productIds.map(String).filter(Boolean))];
  if (!ids.length) return '';
  return `[PREFERRED PRODUCTS — PRIORITY, NOT HARD FILTER]
1. Prefer these products first when they match what the customer wants (e.g. the stock from the broadcast they replied to).
2. If the customer asks for something else (different color, type, size or name) that these do not cover, call search_products on the FULL catalog and send matching products — do NOT force preferred items that contradict the request.
3. search_products automatically boosts preferred products when relevant.
4. NEVER say a named product is unavailable based only on this list — search first; deny only after empty search results.
Preferred product ids: [${ids.join(', ')}]
`;
}
