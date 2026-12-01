/**
 * Detect when nurture playbook `caption_hint` (internal agent instructions)
 * was used as the customer-facing message instead of being rewritten.
 *
 * Hints are Hinglish/English imperatives for the AI, e.g.
 * "Do option do - factory visit ya video call. Choice do, force mat karo."
 */
export function looksLikePlaybookInstructionLeak(
  message?: string | null,
): boolean {
  if (!message || !message.trim()) return false;
  const text = message.trim();

  // Template variable names that belong in prompts, never outbound copy
  if (
    /\b(material_type|requirement_sqft|last_topic|project_stage|matchMode)\b/.test(
      text,
    )
  ) {
    return true;
  }

  // Imperative Hinglish / agent-directive voice used in default playbook hints
  const directiveHits = [
    /\bdo option do\b/i,
    /\bforce mat karo\b/i,
    /\bpressure (nahi|mat)\b/i,
    /\brate (spam|repeat|bomb) mat\b/i,
    /\b(mat karo|mat poocho|mat maango|mat daalo)\b/i,
    /\b(batao|poocho|dikhao|bhejo|confirm karo)\b/i,
    /\brakhwa denge ye batao\b/i,
    /\bunke sqft\b/i,
    /\bsoft (confirm|ask|hint|poocho|batao|offer)\b/i,
    /\bno hard sell\b/i,
    /\bMirror their language\b/i,
    /\bLead ke\b/i,
    /\bSame material_type\b/i,
  ].filter((re) => re.test(text)).length;

  if (directiveHits >= 2) return true;
  // Strong single-phrase fingerprints from default Home Buyer / Architect hints
  if (
    /\bDo option do\b/i.test(text) ||
    /\bforce mat karo\b/i.test(text) ||
    /\bMatching slab select karna zaroori\b/i.test(text) ||
    /\binstalled-in-home real photo bhejo\b/i.test(text) ||
    /\bHalka check-in\b/i.test(text)
  ) {
    return true;
  }

  return false;
}

/** Safe customer-facing fallback when a leak is detected and rewrite fails. */
export function safePlaybookCustomerFallback(topic?: string | null): string {
  const about = topic?.trim() ? ` about ${topic.trim()}` : '';
  return `Would you like to schedule a factory visit or a video call${about}? No pressure — just let us know what works best for you.`;
}
