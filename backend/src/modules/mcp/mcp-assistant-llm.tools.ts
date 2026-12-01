/**
 * AI Agent model tools over MCP (WS-D, spec §3.12): coach, objection card, call summary.
 * Same services, scope checks and AI budget as POST /assistant/coach | objection | call-summary.
 * Dispatched by McpAssistantExecutor (draft_lead_reply v2 lives in mcp-assistant.tools.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const OUTCOMES = ['talked', 'interested', 'call_back', 'no_answer', 'busy', 'not_interested', 'wrong_number'];

export const MCP_ASSISTANT_LLM_TOOLS: McpToolDef[] = [
  {
    name: 'coach_lead',
    scope: 'inbox.read',
    description:
      'What to say right now to one customer: 1–3 short lines in the customer\'s own language (Hindi / Hinglish / English) with why, and what to avoid, from the chat, the lead\'s context and the business\'s objection playbooks. Never contains a price. Uses the last customer message with text when customerText is not given (none → a note, no card). drill=true writes a harder customer line to practise (3 a day). Cached 6 hours per lead version; one AI call otherwise. Any member, for leads they can see.',
    inputSchema: obj(
      {
        leadId: S('Lead id'),
        customerText: S('What the customer just said (optional)'),
        messageId: S('The customer message to answer (optional)'),
        intent: S('reply | objection | price | close | revive (optional)'),
        drill: B('Practice mode'),
      },
      ['leadId'],
    ),
    annotations: READ,
  },
  {
    name: 'get_objection_card',
    scope: 'inbox.read',
    description:
      'The objection card for what a customer said ("mehenga hai", "sochna hai", a competitor name): the best-matching objection playbook (steps), the competitor battlecard when one is named, and 2 lines to say back in the customer\'s language (no prices). leadId optional (only leads you can see). Model down → the card still has the playbook.',
    inputSchema: obj({ said: S('What the customer said, in their words'), leadId: S('Lead id (optional)') }, ['said']),
    annotations: READ,
  },
  {
    name: 'summarize_lead_call',
    scope: 'inbox.write',
    description:
      'Summary card for a call with a lead: summary, money row (price quoted, discount asked, commitments, next date — "Not mentioned" when absent), outcome, objections, a private coach line. The lead note "Call summary: …" and the commitments are SAVED at once; a stage change or follow-up date is only proposed (needsConfirm) — apply it with apply_call_summary / POST /assistant/summaries/:noteId/apply. Reads the transcript saved on the call-recording note (noteId from get_lead_calls), or the transcript / note you pass; never the raw recording. Calls under 20 s or with no transcript return outcome chips only. Idempotent per noteId (24 h).',
    inputSchema: obj(
      {
        leadId: S('Lead id'),
        noteId: S('Call-recording note id (optional)'),
        outcome: S('Outcome the member tapped (optional)', { enum: OUTCOMES }),
        note: S('The member\'s own note about the call (optional)'),
        transcript: S('Transcript text when it is not saved on a note (optional, ≤ 6000 chars used)'),
      },
      ['leadId'],
    ),
    annotations: WRITE,
  },
];
