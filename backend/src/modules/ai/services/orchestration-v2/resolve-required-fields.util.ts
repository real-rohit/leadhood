/**
 * AI orchestration redesign, Phase 4/5b bridge (see ai-orchestration-redesign/02-plan.md §5b and
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md §3 for the full context).
 *
 * This is a concrete, bounded step toward the still-open design question blocking
 * `save_lead_memory`/`update_lead_info` extraction: "what replaces the Goal Engine's dynamic
 * per-node extraction schema?" It does NOT answer the whole question — it does not touch goal
 * evaluation, process-state transitions, or mid-loop prompt/tool rebuilding (see
 * `05-act-loop-extraction-plan.md`'s note on why `update_lead_info` is much more than "what fields
 * to extract"). It answers only the narrower, now-tractable sub-question: **given a lead's current
 * stage and classified segment, what is the deterministic list of fields worth asking about this
 * turn?** — by merging the two structured sources this redesign already built:
 * - `lead_stages.exit_criteria` (Phase 3) — what's needed to advance OUT of the current stage.
 * - `segment_playbooks.required_fields` (Phase 5b) — what's needed for this customer's segment.
 *
 * Pure function, zero I/O, trivially testable — matches every other L4/L5-adjacent piece built this
 * session. A field required by both sources appears once, with `source: 'stage+segment'` and the
 * segment's richer type/enum/description (exit-criteria's `{key, label}` shape carries no type info,
 * so the segment definition — when present — always wins on type/enum/description).
 */
import type { ExitCriterion } from '../../../leads/gates/propose-stage-change.gate.js';
import type { SegmentRequiredField } from '../../../../core/database/schema/business_rules.js';
import {
  isLeadSignalKey,
  type LeadFieldIndex,
} from '../../../leads/utils/lead-fields.util.js';

export interface ResolvedRequiredField {
  key: string;
  label: string;
  type: SegmentRequiredField['type'];
  enumValues?: string[];
  description?: string;
  /** Where this field's requirement comes from — useful for observability/debugging. */
  source: 'stage' | 'segment' | 'stage+segment';
}

/**
 * With the org's Lead Fields (`index`): every key becomes the org's key, so a stage criterion
 * "location" and a customer-type field "customerCity" are ONE field (asked once); system signals
 * (first_reply_sent, quote_sent, …) are left out — the system detects them, the AI never saves them;
 * label / description / type / options fall back to the dictionary.
 */
export function resolveRequiredFields(
  exitCriteria: ExitCriterion[] | null | undefined,
  segmentRequiredFields: SegmentRequiredField[] | null | undefined,
  index?: LeadFieldIndex,
): ResolvedRequiredField[] {
  const byKey = new Map<string, ResolvedRequiredField>();
  const keyOf = (k: string) => (index ? index.canonical(k) : k);
  const dict = (k: string) => index?.field(k);
  const dictType = (k: string): SegmentRequiredField['type'] => {
    const t = dict(k)?.type;
    return t === 'number' || t === 'boolean' || t === 'enum' ? t : 'string';
  };

  for (const criterion of exitCriteria ?? []) {
    if (index && isLeadSignalKey(criterion.key)) continue;
    const key = keyOf(criterion.key);
    const d = dict(key);
    byKey.set(key, {
      key,
      label: d?.label || criterion.label,
      type: dictType(key),
      ...(d?.type === 'enum' && d.options?.length ? { enumValues: d.options } : {}),
      ...(index && (d?.description || criterion.label)
        ? { description: d?.description || criterion.label }
        : {}),
      source: 'stage',
    });
  }

  for (const field of segmentRequiredFields ?? []) {
    const key = keyOf(field.key);
    const d = dict(key);
    const existing = byKey.get(key);
    byKey.set(key, {
      key,
      // Prefer the segment's label too — it's typically the more specific/curated one, and this
      // keeps a single field from showing two different labels depending on lookup order.
      label: field.label,
      type: field.type,
      ...(field.enumValues
        ? { enumValues: field.enumValues }
        : existing?.enumValues
          ? { enumValues: existing.enumValues }
          : {}),
      ...(field.description || d?.description || existing?.description
        ? { description: field.description || d?.description || existing?.description }
        : {}),
      source: existing ? 'stage+segment' : 'segment',
    });
  }

  return Array.from(byKey.values());
}
