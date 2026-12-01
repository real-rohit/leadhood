/**
 * "What we know" block for agent WhatsApp notifications (lead / conversation assigned, escalation
 * context). Built from the org's Lead Fields — labels + display values merged across facts,
 * extracted_data, customer_data, ai_memory and the lead record (lead-profile.util.ts) — plus the
 * rolling ai_memory.summary. Name and phone are left out: the notification already shows them.
 */
import {
  buildLeadProfile,
  profileFields,
  profileIndex,
  type LeadProfileInput,
} from './lead-profile.util.js';

/** Lines "• Label: value" for every known field except the lead's name / phone. */
export function agentLeadFieldLines(input: LeadProfileInput): string[] {
  const profile = buildLeadProfile(input);
  const index = profileIndex(profile);
  return profileFields(profile)
    .filter((f) => {
      const storage = index.field(f.key)?.storage;
      return storage !== 'name' && storage !== 'phone';
    })
    .map((f) => `• ${f.label}: ${f.display}`);
}

/**
 * The notification text block (leading blank line included), or '' when nothing is known:
 *   *AI Conversation Summary:*   ← ai_memory.summary, when present
 *   *Collected Info:*            ← the lead's fields
 */
export function agentLeadSummaryText(input: LeadProfileInput): string {
  const rawSummary = input.aiMemory?.summary;
  const summary = typeof rawSummary === 'string' ? rawSummary.trim() : '';
  const lines = agentLeadFieldLines(input);
  let text = '';
  if (summary) text += `\n\n*AI Conversation Summary:*\n${summary}`;
  if (lines.length) text += `\n\n*Collected Info:*\n${lines.join('\n')}`;
  return text;
}
