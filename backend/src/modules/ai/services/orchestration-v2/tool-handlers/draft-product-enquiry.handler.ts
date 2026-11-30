/**
 * AI orchestration redesign, Phase 4 — Act-loop extraction (see
 * ai-orchestration-redesign/05-act-loop-extraction-plan.md at repo root for the full plan and why this
 * is being done carefully, tool-by-tool, rather than as one big rewrite).
 *
 * Extracted from `ai-agent.service.ts`'s `draft_product_enquiry` tool dispatch branch AND its separate
 * "photo demand safety net" fallback (same file, ~120 lines away) — the two call sites duplicated the
 * exact same `referencePhotos` mapping logic byte-for-byte before this extraction. This is a MECHANICAL
 * extraction: the logic below is unchanged from the original, just given names and split into reusable
 * pieces so both the live `ai-agent.service.ts` call sites AND the new engine's future Act step can share
 * it, instead of it existing twice (soon three times).
 *
 * `ai-agent.service.ts` itself is updated in this same change to call these functions instead of
 * inlining the logic — this is the "chosen simplest tool" proof-of-concept extraction referenced in the
 * plan. It intentionally does NOT change `chatMessages`/`leadState` mutation ownership (the caller still
 * does that) — see the plan's note on resolving "mutate directly vs. describe-then-apply" only after this
 * pattern is validated on more tools.
 */

export interface ReferencePhoto {
  url?: string;
  storageKey?: string;
}

/** Was duplicated identically in two places in ai-agent.service.ts before this extraction. */
export function buildReferencePhotos(
  inboundCustomerImages: Array<{ url?: string; storageKey?: string }>,
): ReferencePhoto[] {
  return inboundCustomerImages
    .map((img) => ({ url: img.url, storageKey: img.storageKey }))
    .filter((p) => p.url || p.storageKey);
}

export interface DraftProductEnquiryDeps {
  leadEnquiries: {
    upsertAiDraftsFromExtraction: (
      organizationId: string,
      leadId: string,
      extractedPayload: Record<string, unknown>,
      opts?: { referencePhotos?: ReferencePhoto[] },
    ) => Promise<void>;
  };
}

export type DraftProductEnquiryResult =
  | { success: true; message: string }
  | { success: false; error: string };

/**
 * The main tool-call path (customer message → model calls draft_product_enquiry with extracted
 * fields). Mirrors the original dispatch branch's try/catch and exact success message wording —
 * downstream prompt logic elsewhere in ai-agent.service.ts was tuned against that exact wording, so it
 * is preserved verbatim rather than rephrased.
 */
export async function executeDraftProductEnquiry(
  deps: DraftProductEnquiryDeps,
  organizationId: string,
  leadId: string,
  parsedArgs: Record<string, unknown>,
  referencePhotos: ReferencePhoto[],
): Promise<DraftProductEnquiryResult> {
  try {
    await deps.leadEnquiries.upsertAiDraftsFromExtraction(
      organizationId,
      leadId,
      parsedArgs || {},
      { referencePhotos },
    );
    return {
      success: true,
      message:
        'Enquiry drafted as needs_review for a human. Do not claim it is mapped, sourced, or quoted yet.' +
        (referencePhotos.length
          ? ` Linked ${referencePhotos.length} customer photo(s).`
          : ''),
    };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Failed to draft enquiry' };
  }
}
