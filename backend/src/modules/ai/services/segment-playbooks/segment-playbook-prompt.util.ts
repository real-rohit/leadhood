/** Guidance longer than this is cut, so one oversized playbook can't swamp the per-turn prompt. */
export const MAX_SEGMENT_GUIDANCE_CHARS = 12000;

/**
 * Per-turn [CUSTOMER TYPE] block: the lead's classified segment and its playbook script
 * (segment_playbooks.tone_guidance). Before this, only the playbook's required fields reached the
 * live reply — the script itself was read only by the shadow Retrieve path, which was removed.
 * Returns '' when there is nothing to say.
 */
export function buildSegmentPlaybookPromptBlock(
  segment:
    { label?: string | null; toneGuidance?: string | null } | null | undefined,
  opts?: {
    /** The type is an unconfirmed AI guess (leads.segment_classification_status = 'provisional'). */
    provisional?: boolean;
    /** The type's playbook mode; a collect / ignore script never reaches a sales reply on a guess. */
    provisionalMode?: string | null;
  },
): string {
  const label = segment?.label?.trim();
  if (!label) return '';
  let guidance = (segment?.toneGuidance || '').trim();
  if (guidance.length > MAX_SEGMENT_GUIDANCE_CHARS) {
    guidance = `${guidance.slice(0, MAX_SEGMENT_GUIDANCE_CHARS)}\n[…guidance truncated]`;
  }
  if (opts?.provisional) {
    const mode = String(opts.provisionalMode ?? 'sell').trim().toLowerCase() || 'sell';
    const head = `[CUSTOMER TYPE: ${label} — likely, not confirmed]\nThis customer is probably a "${label}" but it is not confirmed.`;
    if (!guidance || mode !== 'sell') return `${head}\n`;
    return `${head} Use the guidance below only where it fits what the customer actually says; if their role is still unclear, confirm it with one natural question instead of assuming; if the chat shows a different role, treat them as a regular customer and do not mention the type.\n${guidance}\n`;
  }
  return guidance
    ? `[CUSTOMER TYPE: ${label}]\nThis customer is classified as "${label}". Follow this guidance for this customer type (prices/figures written here are verified business facts):\n${guidance}\n`
    : `[CUSTOMER TYPE: ${label}]\nThis customer is classified as "${label}".\n`;
}
