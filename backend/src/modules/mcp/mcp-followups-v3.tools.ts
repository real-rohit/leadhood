/**
 * Chat brain v3 P14 over MCP: context follow-up settings and preview, hand-over summaries, lost reasons and
 * win-back proposals. Same rules as the REST API (modules/followups/context-v3). Dispatched by
 * McpFollowupsV3Executor. Nothing here sends a message by itself: approving a win-back hands it to the normal
 * follow-up sender, which still applies every don't-disturb, window, template and rate rule.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { LOST_REASONS } from '../followups/context-v3/contracts.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'integer',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};
const LEAD = { leadId: S('Lead id', { format: 'uuid' }) };

export const MCP_FOLLOWUPS_V3_TOOLS: McpToolDef[] = [
  {
    name: 'get_followup_v3_settings',
    scope: 'ai.read',
    description:
      'Settings of follow-ups written from the customer file (chat brain v3): master switch, writing follow-ups from what is known inside the 24-hour window, truthful templates outside it, best follow-up time, promised times to tasks, hand-over summary, holding line, hot-lead alert, lost reasons, win-back (daily cap, price-drop percent, cooldown), plus what it did in the last 30 days and its AI spend.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_followup_v3_settings',
    scope: 'ai.write',
    description:
      'Owner / admin: change any of these settings. Only the keys given change. Off by default; with enabled=false follow-ups and hand-overs run exactly as before. Show the user the change first.',
    inputSchema: obj({
      enabled: B('Master switch'),
      contextDrafts: B(
        'Write follow-ups from the customer file inside the 24-hour window',
      ),
      truthfulTemplates: B(
        'Outside the window send only a template whose values are true for this customer; none fits = no send',
      ),
      bestTime: B(
        "Send at the customer's usual reply time when it was prepared",
      ),
      promisedTimes: B(
        '"Kal 4 baje", "after Diwali" in the chat → a dated task or follow-up',
      ),
      handoverContext: B(
        'Hand-over: three-line summary + deal memory in the note, task and notification',
      ),
      holdingLine: B(
        'Hand-over: one holding line to the customer in their language, only when none was sent',
      ),
      hotLeadAlert: B(
        'Alert the lead owner when the buyer asks the final rate, confirms a visit or talks advance',
      ),
      lostReasons: B(
        'Pick a lost reason from the fixed list when a lead is marked lost (one small AI call when the note does not say)',
      ),
      winBack: B('Win-back proposals when the reason a lead was lost changes'),
      winBackDailyCap: N(
        'Most win-back proposals per day and most sent per day, 1 to 200',
        { minimum: 1, maximum: 200 },
      ),
      winBackMinPriceDropPercent: N(
        'A price counts as dropped at this percent, 1 to 50',
        { minimum: 1, maximum: 50 },
      ),
      winBackCooldownDays: N(
        'No second win-back to one lead within these days, 14 to 365',
        { minimum: 14, maximum: 365 },
      ),
    }),
    annotations: WRITE,
  },
  {
    name: 'preview_context_followup',
    scope: 'ai.write',
    description:
      'Owner / admin / manager: write (do not send) the follow-up the AI would send this lead now, from the customer file, deal memory and the prepared next move, with the code checks it passed or failed (asks something already known, raw handle as name, wrong language, no real reason, repeat). One AI call. Never sends.',
    inputSchema: obj(
      {
        ...LEAD,
        trueReason: S(
          'Optional true reason to write now (for example "the Silvia beige lot arrived")',
        ),
      },
      ['leadId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_handover_summary',
    scope: 'leads.read',
    description:
      'The three-line hand-over summary for a lead (what the customer wants, what was offered and shown, what is open) plus deal memory and what is already known, so the person taking over asks nothing again. Agents: own leads only.',
    inputSchema: obj(LEAD, ['leadId']),
    annotations: READ,
  },
  {
    name: 'list_lost_reasons',
    scope: 'leads.read',
    description:
      'Lost leads with their lost reason from the fixed list (who set it: AI, staff or backfill; confirmed or not), counts per reason. Unconfirmed first. Agents: own leads only.',
    inputSchema: obj({
      unconfirmed: B('Only reasons staff have not confirmed yet'),
      reason: S('Only this reason', { enum: [...LOST_REASONS] }),
      limit: N('1 to 200 (default 50)', { minimum: 1, maximum: 200 }),
    }),
    annotations: READ,
  },
  {
    name: 'set_lead_lost_reason',
    scope: 'leads.write',
    description:
      'Confirm or change why a lead was lost (fixed list; "other" needs a detail). A staff answer is never overwritten by the AI. Show the user the lead and the reason first.',
    inputSchema: obj(
      {
        ...LEAD,
        reason: S('Lost reason', { enum: [...LOST_REASONS] }),
        detail: S('Short detail (needed for other)'),
      },
      ['leadId', 'reason'],
    ),
    annotations: WRITE,
  },
  {
    name: 'list_winback_proposals',
    scope: 'leads.read',
    description:
      'Win-back proposals: lost leads whose reason changed (price dropped, the product or shade they wanted arrived, freight to their city changed), each with the true reason, the evidence and the drafted message; status proposed / approved / queued / sent / skipped / rejected / expired. Agents: own leads only.',
    inputSchema: obj({
      status: S('Only this status', {
        enum: [
          'proposed',
          'approved',
          'queued',
          'sent',
          'skipped',
          'rejected',
          'expired',
        ],
      }),
    }),
    annotations: READ,
  },
  {
    name: 'decide_winback_proposals',
    scope: 'leads.write',
    description:
      "Approve or reject win-back proposals in bulk. Approved ones go to the normal follow-up sender within today's cap (don't-disturb, opt-out, window and template rules still apply; a closed window with no truthful template means no send). Agents: own leads only. Show the user the list and the messages first and wait for a yes.",
    inputSchema: obj(
      {
        ids: {
          type: 'array',
          items: S('Proposal id', { format: 'uuid' }),
          maxItems: 200,
        },
        action: S('approve or reject', { enum: ['approve', 'reject'] }),
        messages: {
          type: 'object',
          description: 'Optional edited message per proposal id',
          additionalProperties: { type: 'string' },
        },
      },
      ['ids', 'action'],
    ),
    annotations: WRITE,
  },
  {
    name: 'scan_winback',
    scope: 'ai.write',
    description:
      'Owner / admin: look for lost leads whose reason changed now. dryRun=true (default) only lists candidates and spends nothing; dryRun=false makes proposals (one AI call each, within the daily cap). Never sends.',
    inputSchema: obj({ dryRun: B('Only list (default true)') }),
    annotations: WRITE,
  },
  {
    name: 'record_freight_change',
    scope: 'leads.write',
    description:
      'Owner / admin / manager: record that freight to a city changed (the system cannot see this itself), so leads lost on freight there can get a win-back proposal. Say the real figure, for example "now ₹18,000 per truck".',
    inputSchema: obj(
      { city: S('City'), note: S('What changed, with the figure') },
      ['city', 'note'],
    ),
    annotations: WRITE,
  },
];
