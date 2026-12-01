/**
 * The AI Agent's tools (CONTRACT §5): UI tools handled in-process (they produce screen blocks),
 * a short list of core MCP tools declared directly, and find_tools / run_tool for the rest.
 * The list is stable per role so the model's context cache can hold it.
 *
 * Declarations only live here (WS-0); handlers are registered in assistant-agent.service.ts.
 */
import type { AITool } from '../ai/providers/ai-provider.interface.js';
import type { McpToolDef } from '../mcp/mcp-tools.catalog.js';
import { CALL_OUTCOMES } from './assistant.types.js';
import { TOOL_TIERS } from '../ai-employees/policy/tool-tiers.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const A = (description: string, items: Record<string, unknown> = { type: 'string' }) => ({ type: 'array', description, items });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });

const fn = (name: string, description: string, parameters: Record<string, unknown>): AITool => ({
  type: 'function',
  function: { name, description, parameters },
});

/** Tools that only change the member's screen or read their own context. */
export const UI_TOOLS: AITool[] = [
  fn('my_briefing', 'The member\'s briefing: boss instructions (with leads), overdue + today tasks, counts. Call at the start of a session or when asked "what should I do".', obj({})),
  fn('org_pulse', 'Business heartbeat: today vs 7-day average (new leads, replies, calls, won, tasks done), rule insights; for owner/admin also who is behind. Call when asked how the business / their work is going.', obj({})),
  fn('show_leads', 'Show a list of lead cards on screen. Use instead of writing a list in text. queue=true adds a "Start one by one" button and loads these leads into the one-by-one queue.', obj({ leadIds: A('Lead ids (max 30)'), title: S('Short title, in the member\'s language'), queue: B('Load them into the one-by-one queue') }, ['leadIds', 'title'])),
  fn('next_lead', 'Next lead to work on, one at a time (queue: boss-instruction leads first, then overdue and today task leads, then due follow-ups). Shows a focus card with a short brief and colleague / order context. Use when the member says next / start / done with this one. The card is already on screen afterwards: do NOT also call show_lead for it.', obj({ skip: B('The member skipped the current lead (not done)') })),
  fn('show_lead', 'Show one lead as a focus card (brief + Call / WhatsApp / Products / Open chat buttons). Not needed right after next_lead.', obj({ leadId: S('Lead id') }, ['leadId'])),
  fn('open_call', 'Open the call popup for a lead right away (the member taps to dial). After the call, ask how it went.', obj({ leadId: S('Lead id') }, ['leadId'])),
  fn('open_product_picker', 'Open the product picker to share products to a lead\'s WhatsApp, with products preselected (from search_products).', obj({ leadId: S('Lead id'), productIds: A('Product ids to preselect'), query: S('What the customer wants, e.g. "white marble 2x2"') }, ['leadId'])),
  fn('open_camera', 'Open the camera so the member can photograph a slip / paper. purpose=form with formId to fill that form from the photo; purpose=photo for any other photo. The photo comes back with their next message.', obj({ purpose: S('form | photo', { enum: ['form', 'photo'] }), formId: S('Ops form id (from list_ops_forms) when purpose=form'), hint: S('One line telling them what to photograph') }, ['purpose'])),
  fn('read_photo', 'Read the photo the member just sent. With formId: reads the slip into that form and shows the filled form for review (no show_form needed); tell the member what is missing. Without: returns the text / what the photo shows.', obj({ formId: S('Ops form id to fill') })),
  fn('show_form', 'Show a form review card filled with values; the member checks, edits and submits it.', obj({ formId: S('Ops form id'), values: { type: 'object', description: 'field key → value', additionalProperties: true } }, ['formId', 'values'])),
  fn('propose_call_outcome', 'After a call: turn the member\'s one-line outcome ("interested, visit Friday") into a call log + optional stage move + optional follow-up, shown as ONE confirm card. Use this instead of calling log_lead_call / update_lead / create_followup one by one after a call. Not for anything other than a call outcome.', obj({
    leadId: S('Lead id (the focus lead)'),
    summary: S('Call note in plain words, in the member\'s language'),
    outcome: S('One of the 7 call outcomes', { enum: [...CALL_OUTCOMES] }),
    stageName: S('New pipeline stage name if the call clearly changed it (from list_lead_stages / the lead card); omit otherwise'),
    followupAt: S('Next follow-up as YYYY-MM-DDTHH:mm in org time, taken from the dates in the context (e.g. the visit day 10:00)'),
    followupNote: S('What the follow-up is for, short'),
    connected: B('false if the customer did not pick up'),
  }, ['leadId', 'summary'])),
  fn('prepare_autopilot', 'Autopilot: prepare the member\'s work as ONE card to approve — reply drafts for waiting customers, follow-up messages for follow-ups due, calls for boss / overdue-task leads without a chat, reminders for leads with no plan. Nothing is sent until they tap Approve. Use when they say "do my work", "sab kar do", "autopilot", "prepare everything".', obj({})),
  fn('objection_help', 'The business\'s own playbook for an objection the customer raised ("mehenga hai", "sochna hai", "kahin aur sasta", "partner se poochna hai", competitor names). Returns an objection card with what to say in 2 lines in the customer\'s language, following the playbook steps; offer to send it on WhatsApp.', obj({ objection: S('What the customer said, in their words'), leadId: S('Lead id when known') }, ['objection'])),
  fn('ask_boss', 'Send the member\'s question to their manager / the owner (discount, approval, a decision only the boss can make). The boss gets Approve / Decline / Reply and the answer comes back into this chat. Write the question in plain words with the key facts (customer, quantity, price asked).', obj({ question: S('The question with the facts'), leadIds: A('Lead ids it is about (optional)') }, ['question'])),
  fn('answer_question', 'Answer a question a team member sent you (its id comes from my_briefing / the question card). verdict approve or decline, and/or a short reply text.', obj({ directiveId: S('Question id'), verdict: S('approve | decline (optional)'), text: S('Short reply (optional)') }, ['directiveId'])),
  fn('remember', 'Save a lasting fact for later days: a member preference ("calls after 11"), a standing rule ("always / never / from now on" → kind rule), or a customer detail / promise with its leadId ("Sharma ji wants Statuario, visit Friday"). Not for things already in the lead record. Memory never holds phone numbers or e-mail addresses.', obj({
    fact: S('One short sentence'),
    leadId: S('The lead it is about (customer detail / promise)'),
    kind: S('rule | preference | customer | promise | habit | other (default: customer with leadId, else other)', { enum: ['rule', 'preference', 'customer', 'promise', 'habit', 'other'] }),
  }, ['fact'])),
  fn('forget', 'Remove a saved fact the member says is wrong or done.', obj({ fact: S('Words from the fact to remove') }, ['fact'])),
  fn('mark_directive_done', 'Mark a boss instruction as done for this member (when they finished it).', obj({ directiveId: S('Directive id'), note: S('A short note for the boss (optional)') }, ['directiveId'])),
  fn('directive_note', 'Leave a note on a boss instruction for whoever gave it (when the member says "boss ko bolo ki…" / "tell the boss that…" about an instruction).', obj({ directiveId: S('Directive id'), text: S('The note, in the member\'s words') }, ['directiveId', 'text'])),
  fn('find_tools', 'Search the member\'s other Leadhood tools by what they do. Returns up to 8 (name, description, inputSchema). Then call run_tool.', obj({ query: S('What you need, e.g. "proforma invoice", "visit form", "packing list"') }, ['query'])),
  fn('run_tool', 'Run one Leadhood tool found with find_tools. Changes other than the member\'s own day-to-day work ask them to confirm first.', obj({ name: S('Tool name'), args: { type: 'object', description: 'Tool arguments', additionalProperties: true } }, ['name'])),
];

/**
 * Companion tools (CONTRACT §13; spec §3.4): rule-made cards for one lead. Each returns ONE block.
 * Declared here; handlers land with WS-B / WS-D and the hub turns `companion` on in buildAgentTools.
 */
export const COMPANION_TOOLS: AITool[] = [
  fn('lead_dossier', 'The lead\'s full context pack as a card (who, wants, handoff, open tasks, quotes, commitments, last calls, notes, last messages, pricing) and sets Focus. If the context already shows the pack brief for the Focus lead, speak from it; call lead_dossier only for a lead with no brief in context or when the member asks for the history.', obj({ leadId: S('Lead id'), depth: S('card | brief | full (default brief)', { enum: ['card', 'brief', 'full'] }) }, ['leadId'])),
  fn('next_move', 'The rule-ranked next move for a lead (reply waiting > open promise > quote waiting > follow-up due > call back > silent 3 days > nurture) with why, sources and up to 2 similar won/lost leads. Soft-paused chat → the "bot answers at" line first. No model call.', obj({ leadId: S('Lead id') }, ['leadId'])),
  fn('price_check', 'Check a price before it is said: list price, floors / volume rules and the member\'s discount authority when configured, else the rates recently quoted to this lead or on sent proformas for the same product. Verdict ok | needs_approval | below_floor | no_data. A draft may carry a number only after this returned ok.', obj({
    leadId: S('Lead id'),
    items: A('Products with quantity', obj({ productId: S('Product id'), name: S('Product name when no id'), qty: N('Quantity'), unit: S('sqft | sqm | piece | …') })),
    askedPrice: N('The rate the customer asked for / the member wants to offer (per unit)'),
    discountPercent: N('Discount the member wants to give'),
  }, ['leadId', 'items'])),
  fn('quote_draft', 'Draft a proforma invoice for the lead: prefills firm / buyer / GST / HSN, checks the price, renders a preview, and shows ONE confirm card (Confirm creates, generates the PDF and sends it; "Edit in Proforma" opens the editor). Refuses below a configured floor; needs_approval → Ask the boss instead of Confirm.', obj({
    leadId: S('Lead id'),
    items: A('Line items', obj({ productId: S('Product id'), name: S('Product name when no id'), qty: N('Quantity'), unit: S('Unit'), rate: N('Rate per unit') })),
    discountPercent: N('Overall discount %'),
    validityDays: N('Days the quote stays valid (default from document settings)'),
    notes: S('Terms / notes line'),
  }, ['leadId', 'items'])),
  fn('call_prep', 'Pre-call card for a lead: goal, facts, open promise, open quote, likely objections, 3 questions, price band, best time to call. Rule-made; talking points only when withTalkingPoints is true (one model call).', obj({ leadId: S('Lead id'), withTalkingPoints: B('Also write 3 talking points (uses the model)') }, ['leadId'])),
  fn('call_summary', 'After a call with a transcript or note: the summary card — what was said, money row (price quoted, discount asked, commitments, next date), outcome, and ONE confirm for a stage change / follow-up date. The note and commitments are saved automatically. Never reads the raw recording.', obj({
    leadId: S('Lead id'),
    noteId: S('The call note / recording note id (from get_lead_calls)'),
    transcript: S('Transcript or the member\'s own note text (≤ 6000 chars)'),
    outcome: S('Outcome the member tapped, when known', { enum: [...CALL_OUTCOMES] }),
  }, ['leadId'])),
  fn('coach', 'What to say right now to this customer, in their language, from the chat and the playbooks: 1–3 sendable lines with why, and what to avoid. Use when the member asks "kya bolu", "what do I reply", or pastes what the customer said.', obj({
    leadId: S('Lead id'),
    customerText: S('What the customer just said (optional; default = their last message)'),
    intent: S('reply | objection | price | close | revive (optional)'),
    drill: B('Practice mode: a harder customer line to answer (max 3 a day)'),
  }, ['leadId'])),
  fn('send_template_pick', 'Pick a WhatsApp template for a lead whose 24-hour window is closed on an official number: shows the best 3 templates with a rendered preview and cost note; Send asks to confirm. Not for numbers without templates (WhatsApp Web) or while the window is open.', obj({ leadId: S('Lead id'), purpose: S('follow_up | reengage | quote | visit | greeting (optional)') }, ['leadId'])),
  fn('schedule_followup', 'Set a follow-up for the lead from natural words ("Friday 11", "kal shaam", "after 3 days") and show the confirm line.', obj({ leadId: S('Lead id'), when: S('When, in the member\'s words'), subject: S('What the follow-up is for') }, ['leadId'])),
  fn('lead_timeline', 'The lead\'s last events as a timeline card (messages, calls, notes, tasks, quotes, stage moves; ≤ 20).', obj({ leadId: S('Lead id'), days: N('Look back this many days (default 30)') }, ['leadId'])),
  fn('stock_lookup', 'Stock in the yard for a product / lot ("Lot 2332, 18 mm, 1,240 sqft, Yard A"). Only numbers from this card may be quoted to a customer. Available only when the business keeps stock in Leadhood.', obj({ query: S('Product, lot or block words'), leadId: S('Lead id when the question came from a chat') }, ['query'])),
];

/** Owner / admin only. */
export const DIRECTOR_TOOLS: AITool[] = [
  fn('create_directive', 'Give an instruction to members\' AI Agents (owner/admin, or a manager for their own team). Names are matched to members / teams. Pass leadIds when the instruction is about specific leads (find them first with search_leads / ai_filter_leads). The copilot restates it ("I understood it as…") with That\'s right / Fix it; it is live at once.', obj({
    text: S('The instruction, in the owner\'s words (e.g. "Work on these UAE leads today, call each one")'),
    audience: obj({ all: B('Everyone'), userNames: A('Member names'), teamNames: A('Team names'), roles: A('owner | admin | manager | agent') }),
    leadIds: A('Leads to work on'),
    segmentPresetName: S('A saved lead filter preset name to take the leads from (own or shared); re-resolved daily'),
    expiresInHours: N('Stop showing it after this many hours (optional)'),
    priority: N('Higher shows first (default 0; 50 = high, 100 = urgent)'),
    priorityLevel: S('normal | high | urgent', { enum: ['normal', 'high', 'urgent'] }),
    schedule: S('once (default) | daily | until_done', { enum: ['once', 'daily', 'until_done'] }),
    scheduleTime: S('HH:mm org time for daily instructions'),
    scheduleDays: A('ISO weekdays 1..7 for daily instructions (default all)', { type: 'number' }),
    assignLeads: B('Also give these leads to that one member (when the owner says "give / de do / assign"). Only with exactly one member. The move is held 5 minutes (Move now / Cancel on the card).'),
  }, ['text', 'audience'])),
  fn('list_directives', 'The instructions already given, who saw them, per-member progress and who finished.', obj({ status: S('active | paused | snoozed | done | archived | expired (optional)') })),
];

/** Owner / admin and team managers (for their own people). */
export const MANAGER_TOOLS: AITool[] = [
  fn('member_day', 'What one team member did on a day (owner/admin, or a manager for their own people): calls and talk minutes, WhatsApp messages sent, tasks done, leads worked, overdue now, and their progress on your instructions. Use for "Ankit ne aaj kya kiya?".', obj({ name: S('Member name'), date: S('YYYY-MM-DD in org time (default today)') }, ['name'])),
];

export const COMPANION_TOOL_NAMES = new Set(COMPANION_TOOLS.map((t) => t.function.name));

export const UI_TOOL_NAMES = new Set([...UI_TOOLS, ...COMPANION_TOOLS, ...DIRECTOR_TOOLS, ...MANAGER_TOOLS].map((t) => t.function.name));

/** Core MCP tools declared directly (when the member may use them). */
export const CORE_MCP_TOOLS = [
  'search_leads',
  // Counts by source for a period ("leads kahan se kitni aayi"): lead lists stop at 12 rows, so never count with them.
  'get_lead_source_breakdown',
  'get_lead',
  'send_message',
  'search_products',
  'complete_task',
  'create_followup',
  'log_lead_call',
  'update_lead',
  'list_ops_forms',
  'get_messages',
  'add_lead_note',
  'list_whatsapp_templates',
  'get_negotiation_authority',
  'list_pricing_rules',
  'prefill_proforma',
  'preview_proforma',
  'list_proformas',
  'get_lead_calls',
  // Calendar: one person's day (counts, next, free slots) and free time for 'plan my day' / 'find a slot'.
  'get_calendar_day',
  'find_free_slot',
];

/** Declared only when the org keeps stock in Leadhood (read-only). */
export const STOCK_MCP_TOOLS = ['search_blocks', 'list_ops_stock_items'];

/** Extra core tools for owner / admin (finding and moving leads in bulk). */
export const DIRECTOR_MCP_TOOLS = ['ai_filter_leads', 'bulk_reassign_leads'];

/**
 * Changes the member asked for in their own day-to-day work: run at once.
 * `send_message` / `send_product_message` are NOT here (rule 15): a chat-turn send becomes a `draft`
 * block (text) or a Confirm card listing the products, unless the member's `aiAgentSendDirect` is on.
 * Autopilot run-item and the explicit Send / Confirm tap are the only auto paths.
 */
export const AUTO_WRITE_TOOLS = new Set([
  'complete_task',
  'create_followup',
  'log_lead_call',
  'add_lead_note',
  'mark_directive_done',
  'directive_note',
  'create_directive',
]);

/** Money actions: always held for a Confirm tap, whatever the catalogue says (rule 5). */
export const CONFIRM_TOOLS = new Set(['send_whatsapp_template', 'create_proforma', 'generate_proforma', 'send_proforma', 'bulk_reassign_leads', 'assign_lead']);

/** Never through the agent (raw audio, settings that turn AI channels on). */
export const NEVER_TOOLS = new Set(['get_call_recording', 'update_webmcp_settings', 'update_ai_model_settings']);

/**
 * ui = in-process; read = at once; auto = the member's own day-to-day write, at once;
 * draft = a `draft` block + hold (Send | Edit | Ask the boss); confirm = held for a Confirm tap; deny = never.
 */
export type ActionPolicy = 'ui' | 'read' | 'auto' | 'draft' | 'confirm' | 'deny';

/** update_lead runs at once only for a stage / priority move; other field edits are confirmed. */
const LEAD_MOVE_KEYS = new Set(['leadId', 'stageId', 'priority']);

export type ActionPolicyOptions = {
  /** Member setting `aiAgentSendDirect` (default false): a chat-turn send_message / send_product_message runs at once. */
  sendDirect?: boolean;
};

export function actionPolicy(
  name: string,
  def?: Pick<McpToolDef, 'annotations' | 'scope'> | null,
  args: Record<string, unknown> = {},
  opts: ActionPolicyOptions = {},
): ActionPolicy {
  if (UI_TOOL_NAMES.has(name) && name !== 'run_tool') return 'ui';
  if (NEVER_TOOLS.has(name)) return 'deny';
  if (!def) return 'deny';
  if (def.annotations?.destructiveHint === true || /\.delete$/.test(def.scope || '')) return 'deny';
  if (def.annotations?.readOnlyHint === true) return 'read';
  if (name === 'send_message') return opts.sendDirect === true ? 'auto' : 'draft';
  if (name === 'send_product_message') return opts.sendDirect === true ? 'auto' : 'confirm';
  if (CONFIRM_TOOLS.has(name)) return 'confirm';
  if (AUTO_WRITE_TOOLS.has(name) && autoTierOk(name)) return 'auto';
  if (name === 'update_lead' && Object.keys(args || {}).every((k) => LEAD_MOVE_KEYS.has(k))) return 'auto';
  return 'confirm';
}

/**
 * The shared tier table (AI Employees v2, policy/tool-tiers.ts): the Agent never runs a mass, money,
 * destructive or control tool (T4+) without a Confirm tap, and an untiered tool is never auto.
 */
function autoTierOk(name: string): boolean {
  const tier = TOOL_TIERS[name]?.[0];
  return tier !== undefined && tier <= 3;
}

const shortDesc = (d: string, max = 500) => (d.length > max ? `${d.slice(0, max - 1)}…` : d);

/** An MCP catalogue entry as a model tool. */
export function mcpAsTool(def: McpToolDef): AITool {
  return fn(def.name, shortDesc(def.description || def.name), (def.inputSchema as Record<string, unknown>) || obj({}));
}

export type BuildAgentToolsOptions = {
  canDirect: boolean;
  isManager?: boolean;
  visible: Map<string, McpToolDef>;
  /** Org keeps stock in Leadhood: adds the read-only stock tools + stock_lookup. */
  opsStock?: boolean;
  /** Declare the companion tools (the hub turns this on once their handlers are registered). */
  companion?: boolean;
};

/**
 * The model's tools for one member: UI tools, companion tools, director tools for owner/admin, and
 * the core MCP tools they may use (in a fixed order so the declaration stays cacheable per role).
 */
export function buildAgentTools(opts: BuildAgentToolsOptions): AITool[] {
  const coreNames = [...CORE_MCP_TOOLS, ...(opts.opsStock ? STOCK_MCP_TOOLS : []), ...(opts.canDirect ? DIRECTOR_MCP_TOOLS : [])];
  const core = coreNames
    .map((n) => opts.visible.get(n))
    .filter((d): d is McpToolDef => !!d)
    .map(mcpAsTool);
  const companion = opts.companion ? COMPANION_TOOLS.filter((t) => opts.opsStock || t.function.name !== 'stock_lookup') : [];
  return [
    ...UI_TOOLS,
    ...companion,
    ...(opts.canDirect ? DIRECTOR_TOOLS : []),
    ...(opts.canDirect || opts.isManager ? MANAGER_TOOLS : []),
    ...core,
  ];
}

/** find_tools: simple word match over name + description of the member's other tools. */
/** Hinglish words the model may pass to find_tools, mapped to the English words tool descriptions use. */
const FIND_SYNONYMS: Record<string, string[]> = {
  kitni: ['how', 'many', 'count'],
  kitne: ['how', 'many', 'count'],
  kahan: ['source', 'from'],
  kaha: ['source', 'from'],
  kahaan: ['source', 'from'],
  aayi: ['new', 'leads'],
  aaye: ['new', 'leads'],
  bhejo: ['send'],
  dikhao: ['show', 'list'],
  batao: ['show', 'report'],
  hisaab: ['report', 'summary'],
};

export function searchTools(query: string, visible: McpToolDef[], exclude: Set<string>, limit = 8) {
  const raw = (query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  const words = [...new Set(raw.flatMap((w) => [w, ...(FIND_SYNONYMS[w] ?? [])]))].filter((w) => w.length > 2);
  const scored = visible
    .filter((d) => !exclude.has(d.name) && !NEVER_TOOLS.has(d.name))
    .map((d) => {
      const name = d.name.toLowerCase();
      const text = `${name} ${(d.description || '').toLowerCase()}`;
      const score = words.reduce((s, w) => s + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0);
      return { d, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored.map(({ d }) => ({
    name: d.name,
    description: shortDesc(d.description || '', 400),
    inputSchema: d.inputSchema || { type: 'object', properties: {} },
    changesData: d.annotations?.readOnlyHint !== true,
  }));
}

/** Tool results whose `aiMemory.summary` the model should read whole (the pack is the point). */
export const NO_COMPACT_MEMORY_TOOLS = new Set(['lead_dossier', 'get_lead']);

/**
 * Compact JSON for the model: long strings cut, big arrays cut, ≤ maxChars.
 * `tool` = the tool that produced the value: lead_dossier / get_lead keep `aiMemory.summary` whole
 * (raw `transcriptSegments` are still dropped). `limits` raises the per-string / per-array cut for
 * callers that must read whole texts (the support desk reading AI rules and chats).
 */
export function compactForModel(
  value: unknown,
  maxChars = 1500,
  tool?: string,
  limits: { maxString?: number; maxItems?: number } = {},
): string {
  const maxString = limits.maxString ?? 300;
  const maxItems = limits.maxItems ?? 12;
  const DROP = new Set(['embedding', 'embeddings', 'aiMemory', 'rawPayload', 'base64', 'fileData', 'html', 'transcriptSegments', 'images', 'videos', 'industryData']);
  const keepMemory = !!tool && NO_COMPACT_MEMORY_TOOLS.has(tool);
  const walk = (v: unknown, depth: number): unknown => {
    if (v === null || v === undefined) return v;
    if (typeof v === 'string') return v.length > maxString ? `${v.slice(0, maxString)}…` : v;
    if (typeof v !== 'object') return v;
    if (depth > 5) return '…';
    if (Array.isArray(v)) {
      const head = v.slice(0, maxItems).map((x) => walk(x, depth + 1));
      return v.length > maxItems ? [...head, `…${v.length - maxItems} more`] : head;
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      // The lead's AI memory is huge (signal hits, call ids, confidences): only the parts a person
      // would read reach the model.
      if (k === 'aiMemory' && x && typeof x === 'object' && !Array.isArray(x)) {
        const mem = x as Record<string, unknown>;
        const memory: Record<string, unknown> = {};
        if (typeof mem.summary === 'string' && mem.summary.trim()) {
          memory.summary = !keepMemory && mem.summary.length > 500 ? `${mem.summary.slice(0, 500)}…` : mem.summary;
        }
        if (Array.isArray(mem.commitments) && mem.commitments.length) memory.commitments = mem.commitments.slice(0, 3);
        if (mem.objections && typeof mem.objections === 'object') memory.objections = walk(mem.objections, depth + 1);
        if (Array.isArray(mem.decision_makers) && mem.decision_makers.length) memory.decision_makers = mem.decision_makers;
        if (Object.keys(memory).length) out.memory = memory;
        continue;
      }
      if (DROP.has(k) || x === null || x === undefined || x === '') continue;
      out[k] = walk(x, depth + 1);
    }
    return out;
  };
  // Gemini wants an object as a function response.
  const walked = walk(value, 0);
  const body = walked && typeof walked === 'object' && !Array.isArray(walked) ? walked : { result: walked ?? null };
  let text = JSON.stringify(body);
  if (text.length > maxChars) {
    text = JSON.stringify({ truncated: true, text: text.slice(0, maxChars - 60) });
  }
  return text;
}
