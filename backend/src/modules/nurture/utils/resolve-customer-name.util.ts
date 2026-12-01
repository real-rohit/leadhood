import { isPlaceholderLeadName } from '../../leads/utils/lead-name.util.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  type LeadFieldIndex,
} from '../../leads/utils/lead-fields.util.js';

/** Min confidence to trust extracted / memory contact_name over lead.name */
export const NURTURE_NAME_MIN_CONFIDENCE = 0.5;

function normalizeCandidate(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s || s.length < 2) return null;
  if (isPlaceholderLeadName(s)) return null;
  return s;
}

function pickTrustedName(
  name: unknown,
  confidence: unknown,
  requireConfidence: boolean,
): string | null {
  const cleaned = normalizeCandidate(name);
  if (!cleaned) return null;
  if (!requireConfidence) return cleaned;
  const conf =
    typeof confidence === 'number'
      ? confidence
      : confidence != null
        ? Number(confidence)
        : NaN;
  // If confidence missing but name present in extracted/memory, still accept —
  // older rows may lack contact_name_confidence.
  if (Number.isNaN(conf)) return cleaned;
  if (conf < NURTURE_NAME_MIN_CONFIDENCE) return null;
  return cleaned;
}

/**
 * Prefer chat-extracted name over WhatsApp / channel push name on the lead row.
 * Order: facts (Lead Fields name) → extractedData.contact_name → aiMemory.contact_name → cleaned leads.name → ''.
 */
export function resolveNurtureCustomerName(input: {
  /** lead_states.facts — the AI's / agent's saved name, under any name key of the org's Lead Fields. */
  facts?: Record<string, unknown> | null;
  index?: LeadFieldIndex;
  extractedData?: Record<string, unknown> | null;
  aiMemory?: Record<string, unknown> | Partial<{
    contact_name?: string | null;
    contact_name_confidence?: number;
  }> | null;
  leadName?: string | null;
}): string {
  const facts = input.facts || {};
  const nameField = (input.index ?? DEFAULT_LEAD_FIELD_INDEX).forStorage('name');
  for (const key of nameField ? [nameField.key, ...nameField.aliases] : []) {
    const fromFacts = pickTrustedName(facts[key], undefined, true);
    if (fromFacts) return fromFacts;
  }

  const extracted = input.extractedData || {};
  const fromExtracted = pickTrustedName(
    extracted.contact_name ??
      extracted.customer_name ??
      extracted.customerName,
    extracted.contact_name_confidence ?? extracted.contactNameConfidence,
    true,
  );
  if (fromExtracted) return fromExtracted;

  const mem = (input.aiMemory || {}) as Record<string, unknown>;
  const fromMemory = pickTrustedName(
    mem.contact_name,
    mem.contact_name_confidence,
    true,
  );
  if (fromMemory) return fromMemory;

  return normalizeCandidate(input.leadName) || '';
}
