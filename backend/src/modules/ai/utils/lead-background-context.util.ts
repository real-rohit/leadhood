import {
  buildInternalContextBlock,
  type InternalItem,
} from '../services/orchestration-v2/lead-context-blocks.util.js';

/**
 * BACKGROUND block for the smaller model calls that write or judge customer-facing text — the
 * follow-up polish, agent guidance, the AI Agent's reply drafts: the rolling summary, team notes
 * and calls newer than it, and the open work already promised. For the model only; never quoted.
 */
export const MAX_BACKGROUND_SUMMARY_CHARS = 1000;
export const MAX_BACKGROUND_INTERNAL_CHARS = 1200;
export const MAX_BACKGROUND_COMMITMENT_LINES = 4;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function buildLeadBackground(input: {
  summary?: string | null;
  internalItems?: InternalItem[];
  /** "- …" lines from buildOpenCommitmentsBlock(…, { withHeader: false }). */
  commitmentLines?: string[];
  /** Org time zone for the dates on the team notes / calls lines. */
  timeZone?: string;
}): string {
  const summary = (input.summary || '').replace(/\s+/g, ' ').trim();
  const internal = buildInternalContextBlock(input.internalItems || [], { timeZone: input.timeZone })
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
  const commitments = (input.commitmentLines || [])
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, MAX_BACKGROUND_COMMITMENT_LINES);
  if (!summary && !internal && !commitments.length) return '';
  const parts = ['BACKGROUND (for you only — never quote, mention or hint at any of this to the customer):'];
  if (summary) parts.push(`Summary so far: ${clip(summary, MAX_BACKGROUND_SUMMARY_CHARS)}`);
  if (internal) parts.push(`Team notes & calls (internal):\n${clip(internal, MAX_BACKGROUND_INTERNAL_CHARS)}`);
  if (commitments.length) {
    parts.push(`Open work (already promised or in progress — do not promise it again):\n${commitments.join('\n')}`);
  }
  return parts.join('\n');
}
