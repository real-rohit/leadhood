/**
 * AI orchestration redesign — the "Validate" step of the 4-step turn loop (Understand → Retrieve → Act
 * → Validate), see ai-orchestration-redesign/02-plan.md §1 step 4: *"cheap second-pass check against
 * active behavior rules before sending... This is the step Leadhood is fully missing today — there is
 * no validation pass on the generated reply at all currently."*
 *
 * This half is the deterministic, zero-cost layer — pure structural checks a function can answer
 * outright, run before the LLM-judged rule-compliance check (`validate.service.ts`) so obviously-broken
 * output never even reaches a second model call. Per the anti-pattern list in
 * 04-market-research-and-best-practices.md: "LLM-judges anything a pure function can check."
 */
export interface ReplyStructureCheck {
  valid: boolean;
  reason?: string;
}

const ERROR_ARTIFACT_RE = /^(undefined|null|\[object Object\]|NaN)$/i;
const UNRESOLVED_TEMPLATE_RE = /\{\{\s*[\w.]+\s*\}\}/;

export function validateReplyStructure(reply: string): ReplyStructureCheck {
  const trimmed = (reply || '').trim();

  if (!trimmed) {
    return { valid: false, reason: 'Reply is empty or whitespace-only.' };
  }
  if (ERROR_ARTIFACT_RE.test(trimmed)) {
    return { valid: false, reason: `Reply is a literal error artifact ("${trimmed}").` };
  }
  if (UNRESOLVED_TEMPLATE_RE.test(trimmed)) {
    return { valid: false, reason: 'Reply contains an unresolved template placeholder (e.g. "{{name}}").' };
  }

  return { valid: true };
}
