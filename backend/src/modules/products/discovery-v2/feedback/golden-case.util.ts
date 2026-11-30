/**
 * Accepted corrections → permanent discovery test cases in D6's format (DiscoveryCase), so the same
 * mistake cannot come back unnoticed. Cases go to a NEW golden version file (cli/export-golden.ts);
 * existing cases are never edited.
 */
import type { DiscoveryCase } from '../../../ai-eval/discovery/discovery-eval.types.js';

export interface CaseSource {
  /** Stable part of the case id (proposal or feedback id). */
  refId: string;
  askedFor: string;
  query: string;
  context: Array<{ who: 'customer' | 'business'; text: string }>;
  /** exact: these lots are right; not_stocked: we do not have it. */
  expected:
    | { kind: 'exact'; productIds: string[] }
    | { kind: 'not_stocked'; substituteIds?: string[] };
  terms: string[];
  role: string | null;
  reason: string;
  messageId?: string | null;
  at: Date | string;
}

/** Phone numbers and e-mail addresses never go into a test case. */
export function redact(text: string): string {
  return String(text || '')
    .replace(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\+?\d[\d\s-]{8,}\d/g, (m) =>
      m.replace(/\D/g, '').length >= 10 ? '[phone]' : m,
    )
    .slice(0, 1000);
}

export function caseIdFor(refId: string): string {
  return `fb-${String(refId).replace(/-/g, '').slice(0, 12)}`;
}

export function buildCase(src: CaseSource): DiscoveryCase {
  const lines = src.context
    .map((l) => ({ who: l.who, text: redact(l.text) }))
    .filter((l) => l.text);
  // The request is the last customer line; the chat before it is the context.
  let lastCustomer = -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (lines[i].who === 'customer') {
      lastCustomer = i;
      break;
    }
  const requestText =
    lastCustomer >= 0
      ? lines[lastCustomer].text
      : redact(src.askedFor || src.query);
  const context = lastCustomer >= 0 ? lines.slice(0, lastCustomer) : lines;
  const askedFor = redact(src.askedFor || src.query);
  const family =
    src.expected.kind === 'not_stocked'
      ? 'not_stocked'
      : context.some((l) => l.who === 'customer')
        ? 'multi_turn'
        : src.terms.length
          ? 'named'
          : 'colour_type';
  return {
    id: caseIdFor(src.refId),
    family,
    tags: ['from_feedback'],
    modality: 'text',
    photoKind: null,
    context,
    request: { text: requestText, photo: null, voiceTranscript: null },
    summary: redact(
      src.expected.kind === 'not_stocked'
        ? `The customer asks for "${askedFor}"; the business does not have it.`
        : `The customer asks for "${askedFor}"; a person said which lot is right.`,
    ),
    searchArgs: { query: redact(src.query || src.askedFor) },
    expected:
      src.expected.kind === 'exact'
        ? { kind: 'exact', productIds: src.expected.productIds, askedFor }
        : {
            kind: 'not_stocked',
            askedFor,
            substituteIds: src.expected.substituteIds ?? [],
          },
    label: {
      by: `person:${src.role || 'unknown'}`,
      confidence: 'high',
      checks: ['made from an accepted search correction'],
      reason: redact(src.reason).slice(0, 300),
      verifiedBy: src.role || 'person',
    },
    source: {
      messageId: src.messageId ?? undefined,
      createdAt: new Date(src.at).toISOString(),
    },
  };
}
