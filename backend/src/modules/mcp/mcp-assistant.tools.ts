/**
 * AI Agent (staff assistant) tools: owner/admin instructions for members' agents,
 * Agent Watch settings / nudges, and the business pulse. Same services and rules as the
 * web pages (/dashboard/agent/instructions). Dispatched by McpAssistantExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { MCP_ASSISTANT_LLM_TOOLS } from './mcp-assistant-llm.tools.js';
import { LIST_MERGE_SCHEMA } from './mcp-list-merge.util.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string) => ({
  type: 'array',
  description,
  items: { type: 'string' },
});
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

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const AUDIENCE = {
  type: 'object',
  description:
    'Who it is for: {all: true} = every member; userIds (from list_team), teamIds (from list_teams), roles (owner | admin | manager | agent). Any mix; a member matching any part gets it.',
  properties: {
    all: B('Everyone'),
    userIds: A('Member user ids'),
    teamIds: A('Team ids'),
    roles: A('owner | admin | manager | agent'),
  },
};

/**
 * The member's own AI Agent (the AI Agent screen and its instruction cards): same routes and checks as
 * /assistant/status | briefing | messages | edition/refresh | directives/:id/seen|done | directives/ask |
 * directives/:id/answer | nudges/:key/snooze. Each acts for the caller only.
 */
export const MCP_AGENT_SELF_TOOLS: McpToolDef[] = [
  tool(
    'get_agent_status',
    'team.read',
    'Your AI Agent: whether it is on for you, whether any member of the organization has it on, your name, role and reply language. Any member.',
    obj({}),
    READ,
  ),
  tool(
    'get_agent_briefing',
    'team.read',
    'Your AI Agent briefing now: open instructions for you, open tasks, unread chats and the short business pulse lines the Morning Edition is built from. No AI call. Needs your AI Agent on.',
    obj({}),
    READ,
  ),
  tool(
    'list_agent_messages',
    'team.read',
    "Your AI Agent thread (newest last), with today's Morning Edition at the top of today: text and cards from the agent and your own messages. Paginate older pages with before (an ISO time from the oldest message). Reading the first page marks today's Morning Edition as seen. Needs your AI Agent on. Only your own thread.",
    obj({
      before: S('ISO time: only messages older than this (optional)'),
      limit: N('1–100, default 30'),
    }),
    READ,
  ),
  tool(
    'refresh_agent_morning_edition',
    'team.write',
    "Rebuild today's Morning Edition in your AI Agent thread with fresh numbers (the same message is replaced, no new push). Needs your AI Agent on.",
    obj({}),
    WRITE,
  ),
  tool(
    'mark_agent_directive_seen',
    'team.write',
    'Mark an instruction that reaches you as seen (the giver sees "seen" in its progress). directiveId from list_agent_directives. Needs your AI Agent on.',
    obj({ directiveId: S('Instruction id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'mark_agent_directive_done',
    'team.write',
    'Mark an instruction that reaches you as done, with an optional note for the person who gave it. Show the user the instruction first. Needs your AI Agent on.',
    obj(
      {
        directiveId: S('Instruction id'),
        note: S('Note for the giver (optional, max 600 characters)'),
      },
      ['directiveId'],
    ),
    WRITE,
  ),
  tool(
    'ask_boss_via_agent',
    'team.write',
    'Ask your boss a question through the AI Agent (e.g. "Can I give 5% off to <lead>?"). It goes to the person you report to, or else to the owner and admins, as a question card they answer with answer_agent_question. Optional leadIds attach leads. Show the user the exact text before sending. Needs your AI Agent on.',
    obj(
      {
        text: S('The question (max 2000 characters)'),
        leadIds: A('Lead ids it is about (optional)'),
      },
      ['text'],
    ),
    WRITE,
  ),
  tool(
    'answer_agent_question',
    'team.write',
    'Answer a member\'s question sent through the AI Agent (a "question" row in list_agent_directives): verdict approve / decline and/or a text reply. Only someone the question was sent to, or the owner/admin. Show the user the question and your answer before sending. A person decides this; AI employees cannot.',
    obj(
      {
        directiveId: S("The question's id"),
        verdict: S('approve | decline (optional)', {
          enum: ['approve', 'decline'],
        }),
        text: S('Reply text (optional, max 1000 characters)'),
      },
      ['directiveId'],
    ),
    WRITE,
  ),
  tool(
    'snooze_agent_nudge',
    'team.write',
    'Snooze one of your AI Agent nudges (key from get_agent_nudges, e.g. going_cold:<leadId>) for 5–1440 minutes (default 30); it comes back after that. Needs your AI Agent on.',
    obj(
      { key: S('Nudge key "<kind>:<id>"'), minutes: N('5–1440, default 30') },
      ['key'],
    ),
    WRITE,
  ),
];

export const MCP_ASSISTANT_TOOLS: McpToolDef[] = [
  ...MCP_AGENT_SELF_TOOLS,
  tool(
    'list_agent_directives',
    'team.read',
    'AI Agent instructions (newest first): text, who it is for (scope), leads, priority level, schedule (once | daily | until_done), status (active | paused | snoozed | done | archived | expired), the copilot restatement, per-member progress (seen / done / leads touched / calls / messages) and the last report. Owner/admin see all; a manager sees their own and the ones reaching their team (read-only, "From {name}"). Filters: status (default: all but archived; "all" = everything), memberId, q (text search).',
    obj({
      status: S('active | paused | snoozed | done | archived | expired | all'),
      memberId: S('Only instructions reaching this member'),
      q: S('Text search'),
    }),
    READ,
  ),
  tool(
    'get_agent_directive',
    'team.read',
    'One AI Agent instruction with its restatement, per-member table, last report and the event timeline (created, restated, confirmed, progress, notes, done, reports…).',
    obj({ directiveId: S('Directive id from list_agent_directives') }, [
      'directiveId',
    ]),
    READ,
  ),
  tool(
    'create_agent_directive',
    'team.write',
    'Give an instruction to members\' AI Agent. Live at once; the copilot restates it ("I understood it as…") with up to 2 questions — confirm with confirm_agent_directive, answer with answer_agent_directive_ask. Owner/admin: anyone; a manager: their own team only (teams they lead or members reporting to them). With assignLeads (or a segment scope) and exactly one member in the audience the leads move to them after 5 minutes unless confirmed earlier (run_agent_directive_assign) or the scope is edited.',
    obj(
      {
        text: S('The instruction, in plain words'),
        audience: AUDIENCE,
        leadIds: A('Leads to work on (optional, max 200)'),
        scope: {
          type: 'object',
          description:
            'How the reach / leads were picked: { kind: members | team | member | leads | segment, segmentPresetId? }. segment = a saved lead filter preset (list_lead_filter_presets); resolved to leads now and refreshed once a day (cap 200).',
          properties: {
            kind: S('members | team | member | leads | segment'),
            segmentPresetId: S('Preset id for kind=segment'),
          },
        },
        priorityLevel: S('normal (default) | high | urgent'),
        priority: N(
          'Legacy int (0 normal, 50 high, 100 urgent); priorityLevel wins',
        ),
        schedule: S('once (default) | daily | until_done'),
        scheduleTime: S('HH:mm org time (daily only; default startHour:00)'),
        scheduleDays: {
          type: 'array',
          description: 'ISO weekdays 1..7 (daily only; default all)',
          items: { type: 'number' },
        },
        expiresAt: S(
          'ISO datetime after which it is no longer shown (optional)',
        ),
        assignLeads: B(
          'Also give the leads to the member (audience = exactly one member); held 5 min',
        ),
      },
      ['text', 'audience'],
    ),
    WRITE,
  ),
  tool(
    'update_agent_directive',
    'team.write',
    'Change an instruction: only the fields given change. status: active | paused | snoozed (with snoozedUntil) | done | archived. A text / scope / schedule change re-restates it and clears the confirmation; a scope change cancels a held lead move. Only the person who gave it (or owner/admin) may change it.',
    obj(
      {
        directiveId: S('Directive id'),
        text: S('New text'),
        audience: AUDIENCE,
        leadIds: A('Replaces the lead list'),
        scope: {
          type: 'object',
          description: '{ kind, segmentPresetId? }',
          properties: {
            kind: S('members | team | member | leads | segment'),
            segmentPresetId: S('Preset id'),
          },
        },
        priorityLevel: S('normal | high | urgent'),
        schedule: S('once | daily | until_done'),
        scheduleTime: S('HH:mm org time'),
        scheduleDays: {
          type: 'array',
          description: 'ISO weekdays 1..7',
          items: { type: 'number' },
        },
        expiresAt: S('ISO datetime, or empty to never expire'),
        status: S('active | paused | snoozed | done | archived'),
        snoozedUntil: S('ISO datetime (sets status snoozed)'),
      },
      ['directiveId'],
    ),
    WRITE,
  ),
  tool(
    'archive_agent_directive',
    'team.write',
    'Stop showing an instruction (archived; update_agent_directive status=active brings it back). Giver or owner/admin only.',
    obj({ directiveId: S('Directive id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'get_agent_budget_status',
    'team.read',
    "AI Agent spend today against the daily caps (credits, org time): org level (assistantWatch.assistantDailyCredits) and member level (assistantWatch.memberDailyBudgetCredits) — spentCredits, capCredits, remainingCredits, exceeded. Without userId it is your own; owner/admin may pass another member's userId (from list_team).",
    obj({
      userId: S('Member user id; default = you (owner/admin only for others)'),
    }),
    READ,
  ),
  tool(
    'confirm_agent_directive',
    'team.write',
    '"That\'s right" on the copilot restatement: marks it confirmed and runs any held lead move now. Giver or owner/admin only.',
    obj({ directiveId: S('Directive id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'restate_agent_directive',
    'team.write',
    'Ask the copilot to restate the instruction again (at most 3 model calls per instruction; past that a rule-made restatement). Giver or owner/admin only.',
    obj({ directiveId: S('Directive id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'answer_agent_directive_ask',
    'team.write',
    "Answer one of the copilot's questions on an instruction (index from restatement.asks). The answer is appended to the instruction text and it is restated once more. Giver or owner/admin only.",
    obj(
      {
        directiveId: S('Directive id'),
        index: N('Question index (0-based)'),
        text: S('The answer (≤240 chars)'),
      },
      ['directiveId', 'index', 'text'],
    ),
    WRITE,
  ),
  tool(
    'run_agent_directive_assign',
    'team.write',
    '"Move now": run the held lead move of an instruction (otherwise it runs 5 minutes after create). Giver or owner/admin only.',
    obj({ directiveId: S('Directive id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'cancel_agent_directive_assign',
    'team.write',
    'Cancel the held lead move of an instruction (the instruction itself stays). Giver or owner/admin only.',
    obj({ directiveId: S('Directive id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'report_agent_directive',
    'team.write',
    '"Report now": builds the per-member progress report of an instruction (leads touched, calls, messages, stage moves, done) from the activity log — SQL only, no AI. Owner/admin, the giver, or a manager whose team it reaches.',
    obj({ directiveId: S('Directive id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'note_agent_directive',
    'team.write',
    'Add a note to an instruction (any member it reaches, the giver, or a manager of the reach). The giver is notified.',
    obj({ directiveId: S('Directive id'), text: S('The note (≤600 chars)') }, [
      'directiveId',
      'text',
    ]),
    WRITE,
  ),
  tool(
    'duplicate_agent_directive',
    'team.write',
    'Copy an instruction as a fresh active one (same text, reach, leads, schedule), restated again. Giver or owner/admin only.',
    obj({ directiveId: S('Directive id') }, ['directiveId']),
    WRITE,
  ),
  tool(
    'list_agent_directive_segments',
    'team.read',
    "Saved lead filter presets (own + shared) usable as an instruction segment — names only. Get a preset's lead count with get_agent_directive_segment_count.",
    obj({}),
    READ,
  ),
  tool(
    'get_agent_directive_segment_count',
    'team.read',
    'How many leads a saved filter preset matches right now (cached 10 min).',
    obj(
      {
        presetId: S(
          'Preset id from list_agent_directive_segments / list_lead_filter_presets',
        ),
      },
      ['presetId'],
    ),
    READ,
  ),
  tool(
    'get_agent_audience',
    'team.read',
    'Members, teams and roles an instruction can be for. A manager gets only their own team.',
    obj({}),
    READ,
  ),
  tool(
    'get_agent_watch_settings',
    'team.read',
    'AI Agent settings for the whole org (one object, "AI Agent settings"): AI Watch (enabled, startHour/endHour org time, hotReplyMinutes, escalateAfterMinutes, notifyManagers), dailyInterjections (1–5 per member per day), handoffUrgentAfterMin, nudges per kind (handoff, promise_due, quote_waiting, going_cold, buying_signal, visit_tomorrow), coachPrecompute (off | signals_while_open | every_open_chat), callSummary, quoteMode (off | draft | draft_and_send), nightlyPrep {enabled, hour}, assistantDailyCredits (whole org per day) and memberDailyBudgetCredits (per member per day), leadMemoryWrites, memberMemoryEdit, directiveReports, directiveRestate, segmentRefresh, ownerSeesMemberMemory, copilotRules (standing rules every member\'s AI follows). Returns { settings, setBy } where setBy = who last changed each field and when. Owner/admin only.',
    obj({}),
    READ,
  ),
  tool(
    'update_agent_watch_settings',
    'team.write',
    'Change AI Agent settings for the org; only the fields given change (nudges and nightlyPrep merge by key; copilotRules replaces the whole ordered list). Each change is recorded with who made it. Owner/admin only.',
    obj({
      enabled: B('AI Watch on / off for the org'),
      startHour: N('0–23, org time'),
      endHour: N('1–24, org time (end, not included)'),
      hotReplyMinutes: N('5–240: a customer reply unanswered this long is hot'),
      escalateAfterMinutes: N('15–1440'),
      notifyManagers: B(
        "Tell the member's lead / owner / admins about critical items",
      ),
      dailyInterjections: N(
        '1–5 (default 3): interjections / pushes per member per day; only critical bypasses',
      ),
      handoffUrgentAfterMin: N(
        '5–240 (default = hotReplyMinutes): a chat handed to a member and untouched this long interjects',
      ),
      nudges: {
        type: 'object',
        description:
          'Per-kind switches, merged by key: { handoff?, promise_due?, quote_waiting?, going_cold?, buying_signal?, visit_tomorrow? } true/false',
        properties: Object.fromEntries(
          [
            'handoff',
            'promise_due',
            'quote_waiting',
            'going_cold',
            'buying_signal',
            'visit_tomorrow',
          ].map((k) => [k, B(k)]),
        ),
      },
      coachPrecompute: S(
        'off | signals_while_open (default) | every_open_chat',
      ),
      callSummary: B('AI call summaries (default true)'),
      quoteMode: S(
        'off | draft | draft_and_send (default: draft, then send after the member confirms)',
      ),
      nightlyPrep: {
        type: 'object',
        description:
          'Nightly call prep: { enabled?: boolean, hour?: 0–23 org time } (default on, two hours before startHour)',
        properties: { enabled: B('On / off'), hour: N('0–23, org time') },
      },
      assistantDailyCredits: N(
        "Org-wide daily AI spend cap of the members' AI Agent, in credits, 0 or more (0 = no AI Agent LLM work)",
      ),
      memberDailyBudgetCredits: N(
        'Daily AI spend cap per member for the AI Agent, in credits, 0 or more',
      ),
      leadMemoryWrites: B(
        'Customer memories also saved as "Agent note: " lead notes (default false)',
      ),
      memberMemoryEdit: B(
        'Members may edit / delete / pin their own AI memories and rules (default true)',
      ),
      directiveReports: B(
        'Instruction reports: one evening digest per giver + immediate completion report (default true)',
      ),
      directiveRestate: B(
        'AI restates instructions with one small model call (default true); false = rule-only',
      ),
      segmentRefresh: B(
        'Saved-filter instructions take in new matching leads once a day (default true)',
      ),
      ownerSeesMemberMemory: B(
        'Owner / managers may read member memory text (default true); chat excerpts are never shown',
      ),
      copilotRules: A(
        "Rules for every member's AI, in order, at most 10 × 240 characters; replaces the list ([] clears)",
      ),
    }),
    WRITE,
  ),
  tool(
    'rate_agent_suggestion',
    'team.write',
    'Telemetry: what happened to an AI Agent suggestion / nudge you were shown (suggestionId from get_agent_nudges or a block): acted | edited | dismissed | snoozed | fewer | expired.',
    obj(
      {
        suggestionId: S('Suggestion id'),
        result: S('acted | edited | dismissed | snoozed | fewer | expired'),
      },
      ['suggestionId', 'result'],
    ),
    WRITE,
  ),
  tool(
    'get_agent_suggestions_report',
    'team.read',
    'AI Agent suggestions report: per kind shown / acted / edited / dismissed / snoozed / fewer / expired, acceptance rate, median reaction time, and the kinds under 15 % acceptance. Owner/admin: whole org (or one userId); a member: own rows.',
    obj({
      days: N('1–90, default 28'),
      userId: S('Member user id (owner/admin only)'),
    }),
    READ,
  ),
  tool(
    'acknowledge_agent_nudge',
    'team.write',
    'The member opened / acted on an AI Agent nudge (key from get_agent_nudges): it stays listed but stops pushing.',
    obj({ key: S('Nudge key, e.g. handoff:<conversationId>') }, ['key']),
    WRITE,
  ),
  tool(
    'quiet_agent_nudge_kind',
    'team.write',
    '"Fewer like this": quiet one AI Agent nudge kind for the calling member for 7 days (aiAgentQuiet[kind], cleared weekly). Kinds: handoff cannot be quieted; others e.g. going_cold, quote_waiting, buying_signal, visit_tomorrow, promise_due, customer_wrote.',
    obj(
      {
        kind: S('Watch kind'),
        userId: S('Member user id (owner/admin only; default = you)'),
      },
      ['kind'],
    ),
    WRITE,
  ),
  tool(
    'get_agent_health_report',
    'team.read',
    "AI Agent health for the org (rules, no AI, cached 60 s): status ok | warn | down with reasons (ai_credits, ai_key, watch_stalled, failures, timeouts, budget_high, budget_used, no_members), members with the AI Agent on, model route (saved route or the Gemini default), today's spend vs the org daily cap, turns today, last 24 h AI calls / failures / llmTimeouts24h / average latency / cost per kind of call, AI Watch last run, openChats (chats open on members' screens now). Pass fresh=true to skip the cache. Owner/admin only.",
    obj({ fresh: B('Skip the 60 s cache') }),
    READ,
  ),
  tool(
    'get_agent_nudges',
    'team.read',
    "What a member's AI Agent is nudging them about now (boss instructions not done, tasks due / overdue, customers waiting for a reply, follow-ups due), most urgent first, with urgency info | important | urgent | critical. Owner/admin only.",
    obj({ userId: S('Member user id (from list_team)') }, ['userId']),
    READ,
  ),
  tool(
    'get_business_pulse',
    'team.read',
    'Business heartbeat (rules, no AI, cached 10 min): today vs the 7-day average for new leads, customer replies, calls, won deals, tasks done, open escalations; plain insights; and who is behind (overdue tasks, customers waiting). Owner/admin only.',
    obj({}),
    READ,
  ),
  tool(
    'get_agent_impact',
    'team.read',
    'Is the AI Agent worth it? For the last 7 or 30 days, per member with the agent on and for the whole team: chat turns, active days, AI cost (credits), instructions given / seen / done and median minutes to done, work done through the agent (calls logged, messages and products sent, tasks completed, follow-ups created, every tool used), Morning Editions written / opened, and calls / tasks done per day before the agent was switched on vs since. Read-only. Owner/admin only.',
    obj({ days: N('7 or 30 (default 7)') }),
    READ,
  ),
  tool(
    'draft_lead_reply',
    'inbox.read',
    "Write one short WhatsApp reply draft for a lead: reads the last 12 chat messages (voice notes as their transcript), the lead's context and products, and answers in the customer's own language (Hindi / Hinglish / English) without inventing prices or stock, ending with a soft next step. Shape it with messageId (the message to answer), instruction (what the member wants said), currentDraft (improve the member's own text), variant (shorter | softer | firmer | translated | expanded), language, attachProductIds (photos going with it). A price appears only with includeRate=true AND a price check that said ok (hasNumber=true then). Returns text + a draft card (variants, hasNumber, providerInstanceId, cacheKey; cached 1 h); over the AI budget or model busy → empty text + note. On a chat the bot is answering the draft still comes, with a note. Nothing is sent — send it with send_message (conversationId is returned). Any member, for leads they can see.",
    obj(
      {
        leadId: S('Lead id'),
        messageId: S('Customer message to answer (optional)'),
        instruction: S('What the member wants said, in their words (optional)'),
        currentDraft: S("The member's own draft to improve (optional)"),
        variant: {
          type: 'string',
          description:
            'suggested | shorter | softer | firmer | translated | expanded',
          enum: [
            'suggested',
            'shorter',
            'softer',
            'firmer',
            'translated',
            'expanded',
          ],
        },
        language: {
          type: 'string',
          description:
            'english | hinglish | hindi (default: how the customer writes)',
          enum: ['english', 'hinglish', 'hindi'],
        },
        attachProductIds: A('Product ids whose photos go with the reply'),
        providerInstanceId: S('WhatsApp number (instance) the reply goes from'),
        includeRate: B('Put the price-check-approved rate into the text'),
      },
      ['leadId'],
    ),
    READ,
  ),
  ...MCP_ASSISTANT_LLM_TOOLS,
  tool(
    'prepare_agent_autopilot',
    'inbox.read',
    "AI Agent Autopilot: prepares the member's work as one plan to approve — reply drafts for customers waiting, follow-up messages for follow-ups due (both in the customer's own language, no invented prices or stock), calls for boss-instruction / overdue-task leads without a chat, and reminders (tomorrow 11:00) for leads whose follow-up date passed with nothing planned. Max 15 items, best first; the plan is kept 2 hours. Nothing is sent — run items with run_agent_autopilot_item. Counts as one AI Agent turn. Any member, for their own work.",
    obj({}),
    READ,
  ),
  tool(
    'run_agent_autopilot_item',
    'inbox.write',
    'Run one item of an Autopilot plan as the member: reply / follow-up message → sent on WhatsApp (text replaces the draft when given; a due follow-up is marked done); reminder → follow-up created tomorrow 11:00 org time; call → returns the lead to call. Each item runs once; only the member who prepared the plan can run it.',
    obj(
      {
        planId: S('planId from prepare_agent_autopilot'),
        itemId: S('Item id from the plan'),
        text: S('Edited message text (optional, reply / follow-up items)'),
      },
      ['planId', 'itemId'],
    ),
    WRITE,
  ),
  // ---- WS-B companion (CONTRACT §13): same services as the web / app companion surfaces; any member, own leads ----
  tool(
    'get_lead_assist_panel',
    'leads.read',
    'The AI Agent companion panel for one lead, rule-made and cached (no model): handoff card when the bot handed the chat over, the ranked next move with why + sources, the lead context pack (dossier) and the last 8 timeline items, plus the composer chips. Any member, for leads they can see.',
    obj({ leadId: S('Lead id') }, ['leadId']),
    READ,
  ),
  tool(
    'get_lead_next_move',
    'leads.read',
    'Rule-ranked next move for a lead: reply waiting (human-owned chat) > open promise > quote waiting > follow-up due > call back > silent 3 days > nurture; soft-paused chat → the "bot answers at" line; up to 2 similar won / lost leads (structured facts, only leads you may see). No model call.',
    obj({ leadId: S('Lead id') }, ['leadId']),
    READ,
  ),
  tool(
    'check_lead_price',
    'leads.read',
    'Price check before a rate is said: list price, floor / volume rules and discount authority when configured, else the rates recently quoted to this lead (outbound messages) and on sent proformas for the same product (60 days). Verdict ok | needs_approval | below_floor | no_data, with the ask-the-boss text prefilled.',
    obj(
      {
        leadId: S('Lead id'),
        items: {
          type: 'array',
          description:
            'Products with quantity: {productId?, name?, qty?, unit?}',
          items: { type: 'object', additionalProperties: true },
        },
        askedPrice: N(
          'Rate the customer asked / the member wants to offer (per unit)',
        ),
        discountPercent: N('Discount the member wants to give'),
      },
      ['leadId'],
    ),
    READ,
  ),
  tool(
    'draft_lead_quote',
    'leads.write',
    'Draft a proforma for a lead through the AI Agent: prefills firm / buyer / GST / HSN, checks every rate (refuses below a configured floor; needs_approval → ask the boss), creates the DRAFT PI (nothing numbered or sent) and renders its preview; returns the quote card with actionId. Confirm (POST /assistant/actions/:id/confirm) generates the PDF and sends it.',
    obj(
      {
        leadId: S('Lead id'),
        items: {
          type: 'array',
          description: 'Line items {productId?, name?, qty, unit?, rate}',
          items: { type: 'object', additionalProperties: true },
        },
        discountPercent: N('Overall discount %'),
        validityDays: N('Days the quote stays valid'),
        notes: S('Terms / notes line'),
      },
      ['leadId'],
    ),
    WRITE,
  ),
  tool(
    'get_call_prep',
    'leads.read',
    'Pre-call card for a lead, rule-made: goal, facts, open promise, open quote, likely objections, 3 questions, price band (rates quoted before), best time to call, and nonTrivial (promise open / quote waiting / handed over < 24 h).',
    obj({ leadId: S('Lead id') }, ['leadId']),
    READ,
  ),
  tool(
    'pick_lead_template',
    'inbox.read',
    'Pick an approved WhatsApp template for a lead whose 24-hour window is closed on an official (DoubleTick) number: the best 3 with a rendered preview and cost note, the first one held for Confirm. Suppressed (empty) on a WhatsApp Web number or while the window is open.',
    obj(
      {
        leadId: S('Lead id'),
        purpose: S(
          'follow_up | reengage | quote | visit | greeting (optional)',
        ),
      },
      ['leadId'],
    ),
    READ,
  ),
  tool(
    'schedule_lead_followup',
    'leads.write',
    'Set a follow-up for a lead from natural words ("Friday 11", "kal shaam", "after 3 days", "कल सुबह") in org time; default 11:00. Creates the follow-up as the member.',
    obj(
      {
        leadId: S('Lead id'),
        when: S("When, in the member's words"),
        subject: S('What the follow-up is for'),
      },
      ['leadId', 'when'],
    ),
    WRITE,
  ),
  tool(
    'get_lead_timeline',
    'leads.read',
    "The lead's last events as one timeline (messages, voice notes, calls, notes, tasks, quotes, stage moves), newest first, ≤ 20.",
    obj(
      {
        leadId: S('Lead id'),
        days: N('Look back this many days (default 30)'),
        limit: N('Max items (default 20)'),
        includeLedger: {
          type: 'boolean',
          description: 'Also return the lead\'s experience log (get_lead_ledger: who did what, with references), last 50 events',
        },
      },
      ['leadId'],
    ),
    READ,
  ),
  tool(
    'lookup_stock_for_lead',
    'leads.read',
    'Stock in the yard for a product / lot / block (search_blocks + stock items), as the AI Agent shows it to a member answering a customer. Only when the business keeps stock in Leadhood; only numbers from this result may be quoted.',
    obj(
      {
        query: S('Product, lot or block words'),
        leadId: S('Lead id when the question came from a chat'),
      },
      ['query'],
    ),
    READ,
  ),
  tool(
    'assist_lead',
    'leads.read',
    "The AI Agent companion's rule cards for a lead and an intent (reply | objection | coach | overview | next_step | price | products | call_prep | follow_up | template | timeline | stock): handoff, next move, dossier, pricing, prep, template, timeline, stock, objection playbook… No model call here; the model line (reply / objection / coach) streams on the app's assist endpoint.",
    obj(
      {
        leadId: S('Lead id'),
        intent: S('Intent'),
        messageText: S('The customer message the member acts on'),
        currentDraft: S('What the member already typed'),
        instruction: S('Member instruction, e.g. the follow-up time'),
        clientTurnId: S(
          'Idempotency key: the same key within 10 min returns the stored result',
        ),
      },
      ['leadId', 'intent'],
    ),
    READ,
  ),
  tool(
    'get_agent_today_line',
    'leads.read',
    'The member\'s "First: …" line for the Tasks screen: top 3 leads from the AI Agent queue scorer (boss instructions, customers waiting, promises, overdue, quotes, follow-ups), SQL only, cached 10 min.',
    obj({}),
    READ,
  ),
  tool(
    'step_agent_queue',
    'leads.read',
    'Walk the AI Agent one-by-one queue as the member: next | skip | done. Returns the next lead card (with brief) saved to the agent thread; sets Focus. No model call.',
    obj({
      action: S('next | skip | done', { enum: ['next', 'skip', 'done'] }),
    }),
    READ,
  ),
  tool(
    'get_agent_lead_card',
    'leads.read',
    'One lead card as the AI Agent renders it (displayName, stage, health, aiStatus, open quote, promise, signals).',
    obj({ leadId: S('Lead id') }, ['leadId']),
    READ,
  ),
  tool(
    'complete_task_via_agent',
    'leads.write',
    'Complete one task as the member through the AI Agent (same completion as complete_task) and write the done line to the agent thread.',
    obj({ taskId: S('Task id'), remark: S('Remark (optional)') }, ['taskId']),
    WRITE,
  ),
  tool(
    'list_pending_call_summaries',
    'leads.read',
    "Call summaries waiting for the member's ONE confirm (stage change / follow-up date); the note and commitments were already saved.",
    obj({}),
    READ,
  ),
  tool(
    'apply_call_summary',
    'leads.write',
    'Confirm a pending call summary: move the stage (stageName) and / or create the follow-up (followUp {dueAt, subject}); omitted parts use what the summary proposed.',
    obj(
      {
        noteId: S("The summary's note id"),
        stageName: S('Stage name to move to (optional)'),
        followUp: {
          type: 'object',
          description: '{dueAt ISO, subject}',
          additionalProperties: true,
        },
      },
      ['noteId'],
    ),
    WRITE,
  ),
  /* ---------- AI Brain per member (addendum B / D) — userId optional = caller; owner/admin any member, manager own set, agent self ---------- */
  tool(
    'get_agent_brain_team',
    'team.read',
    'AI Brain team strip: one row per member you may open (owner/admin: everyone; manager: own team) with memory / rule counts, schedules on/total, AI actions in 7 days, budget % today and the last AI turn, plus `members` (the members you may open). Zero LLM.',
    obj({}),
    READ,
  ),
  tool(
    'get_agent_brain_map',
    'reports.read',
    "Counters for one member's AI Brain header: memories, rules, schedules on / total, AI actions in 7 days. userId optional = you.",
    obj({ userId: S('Member user id (optional, default you)') }),
    READ,
  ),
  tool(
    'get_agent_memory',
    'reports.read',
    "What a member's AI remembers: rules (standing behaviour), memory items (preference / promise / habit / other) and customer notes grouped by lead. Chat excerpts are never shown for another member; text may be masked by the org privacy setting ownerSeesMemberMemory. userId optional = you.",
    obj({ userId: S('Member user id (optional, default you)') }),
    READ,
  ),
  tool(
    'add_agent_memory',
    'team.write',
    'Add a memory item to a member\'s AI. kind rule = a standing rule it always follows ("reply in Hinglish", "never suggest templates"); customer with leadId = a customer note; else preference / promise / habit / other. Phone numbers and e-mails are scrubbed. Owner/admin any member, manager own team, agent self (when memberMemoryEdit is on).',
    obj(
      {
        userId: S('Member user id (optional, default you)'),
        text: S('One short sentence (max 240 chars)'),
        kind: S(
          'rule | preference | customer | promise | habit | other (default: customer with leadId, else other)',
        ),
        leadId: S('Lead the note is about (optional)'),
      },
      ['text'],
    ),
    WRITE,
  ),
  tool(
    'update_agent_memory',
    'team.write',
    'Edit a memory item: text, kind and/or pinned. Rules are always pinned; at most 10 pins outside rules.',
    obj(
      {
        userId: S('Member user id (optional, default you)'),
        memoryId: S('Memory item id'),
        text: S('New text (optional)'),
        kind: S('New kind (optional)'),
        pinned: B('Pin / unpin (optional)'),
      },
      ['memoryId'],
    ),
    WRITE,
  ),
  tool(
    'delete_agent_memory',
    'team.write',
    'Soft-delete one memory item (restorable for 7 days with restore_agent_memory). Managers may delete single items of their team only.',
    obj(
      {
        userId: S('Member user id (optional, default you)'),
        memoryId: S('Memory item id'),
      },
      ['memoryId'],
    ),
    { ...WRITE, destructiveHint: true },
  ),
  tool(
    'restore_agent_memory',
    'team.write',
    'Restore a memory item deleted in the last 7 days.',
    obj(
      {
        userId: S('Member user id (optional, default you)'),
        memoryId: S('Memory item id'),
      },
      ['memoryId'],
    ),
    WRITE,
  ),
  tool(
    'clear_agent_memory',
    'team.write',
    "Clear every memory item and the summary of a member's AI. Owner/admin, or the member for themself. Needs confirm=true.",
    obj(
      {
        userId: S('Member user id (optional, default you)'),
        confirm: B('Must be true'),
      },
      ['confirm'],
    ),
    { ...WRITE, destructiveHint: true },
  ),
  tool(
    'update_agent_memory_summary',
    'team.write',
    'Rewrite the rolling summary of earlier days of YOUR OWN AI (self only, max 1200 chars).',
    obj({ text: S('The summary text') }, ['text']),
    WRITE,
  ),
  tool(
    'get_agent_schedules',
    'reports.read',
    "Schedules & automations of a member's AI: Morning Edition, wrap-up, AI Watch, each nudge kind, interjections, Autopilot, nightly prep, Power Hour, coaching, call summary, memory fold, quiet hours, budget, sounds / animations / voice — org switch, member override, effective state, next / last run, who set it and whether YOU may change it (editableBy).",
    obj({ userId: S('Member user id (optional, default you)') }),
    READ,
  ),
  tool(
    'update_agent_schedule',
    'team.write',
    'Switch one schedule row on/off. Org rows (watch, callSummary, …) → owner/admin only, writes the org AI Agent settings. Member rows (edition, wrapup, nightlyPrep, coachPrecompute, nudge.<kind>) → owner/admin any member, manager own team, writes the member override. Self rows (sounds, motion, voice) → the member themself. An agent switching a nudge off for themself gets a 7-day quiet (until ≤ 7 days). Never a fourth path.',
    obj(
      {
        userId: S('Member user id (optional, default you)'),
        key: S('Row key from get_agent_schedules'),
        on: B('On or off'),
        until: S('ISO datetime for a quiet (optional, ≤ 7 days)'),
      },
      ['key', 'on'],
    ),
    WRITE,
  ),
  tool(
    'get_agent_history',
    'reports.read',
    "History of what a member's AI did and what changed in its brain (messages / tasks / follow-ups / calls / lead updates / notes / templates / proformas, confirms, drafts, autopilot, instruction progress, suggestions, memory changes, setting changes, undos). Filters: kinds, outcome, from, to, leadId; cursor paging. Each row says whether it can be undone and why not.",
    obj({
      userId: S('Member user id (optional, default you)'),
      kinds: A('History kinds (optional)'),
      outcome: S(
        'done | proposed | declined | failed | undone | sent (optional)',
      ),
      from: S('ISO datetime (optional)'),
      to: S('ISO datetime (optional)'),
      leadId: S('Lead id (optional)'),
      cursor: S('nextCursor from the previous page (optional)'),
      limit: N('Rows per page (1–200, default 50)'),
      format: S(
        'json (default) | csv — csv returns up to 5,000 rows as CSV text with English headers',
      ),
    }),
    READ,
  ),
  tool(
    'undo_agent_action',
    'team.write',
    'Undo one AI action within 24 h: cancel a follow-up it set, delete a note it added, revert a memory change, revert a stage change (only when no routing rule listens to stage changes and Meta sync is off). Sent messages / templates / proformas never undo; task reopen comes in the next release. Owner/admin any member, manager own team, agent self.',
    obj(
      {
        userId: S('Member user id (optional, default you)'),
        historyId: S('Row id from get_agent_history'),
      },
      ['historyId'],
    ),
    { ...WRITE, destructiveHint: true },
  ),
  tool(
    'get_agent_member_health',
    'reports.read',
    "Health of one member's AI: budget today (% for everyone; credits for owner/admin/manager), model route (saved or shim), turns today, last turn, failures / timeouts / latency over 24 h and 7 d, memory counts, AI Watch last tick and open items, push token present, AI Agent on.",
    obj({ userId: S('Member user id (optional, default you)') }),
    READ,
  ),
  tool(
    'get_member_brief',
    'reports.read',
    'Morning Brief setup of one member (the Morning Edition their AI Agent writes each day): sections in screen order [{ id, on, size?, custom, title?, locked, leaderOnly }], the owner\'s own sections (custom), ready time (HH:MM, org time zone), days, length (short | standard | full), pinned note, memberCanEdit, and saved = false when no setup is saved (then it is the fixed default brief, every day). Also the section catalogue, the defaults and the saved lead filters a "leads" section can use (presets). access says what YOU may change: full (owner/admin any member, a manager their own team), own (the member: order / visibility of built-in sections, only while memberCanEdit), view.',
    obj({ userId: S('Member user id (optional, default you)') }),
    READ,
  ),
  tool(
    'update_member_brief',
    'team.write',
    'Change one member\'s Morning Brief (same as Team → member → AI Agent → Morning Brief). Only the fields sent change; null = back to the default. sections = [{ id, on, size? }] merged by id (ids: top3, handoff, instructions, directives, autopilot, plan, waiting, dontLose, webJobs, taskLoad, pulse, target, team, week, recap, coach, chips, or custom:<id> for an owner section; team, week, webJobs (what the capture schedules read overnight, broken readers, and an Approve to add rows with a phone to leads; shown only when the org has a schedule) and taskLoad (tasks that overflowed because a daily task limit was full, who hit the limit, fallback assignees, unassigned sales tasks; hidden when there is nothing) are shown only to members who lead people; size 1–30 caps a list section). To change the ORDER send the whole list with listReplace ["sections"]. custom = the owner\'s own sections, max 5, merged by id (a new one gets its id from the title): { title, kind: "leads", presetId (saved lead filter from list_lead_filter_presets), limit?, assigned? (false = everyone\'s leads, owner/admin members only) } = count + first leads of that filter for this member, no AI cost; { title, kind: "tasks", taskKind? (lead | delegation | fms | checklist | help_slip), category?, due? (open | today | overdue), limit? } = their tasks, no AI cost; { title, kind: "ask", prompt } = a question the agent answers each morning from the member\'s brief (one AI call per member per day, counted in the member\'s daily AI Agent budget; skipped with a line when the budget is used up); { title, kind: "text", text } = a fixed note / checklist. listRemove {"custom": [ids]} / {"sections": [ids]} removes; listReplace ["custom" | "sections"] saves the sent list as the whole list. time = HH:MM in the org time zone (default: the org start hour); days = mon…sun (default once a setup is saved: mon–sat); length = short (3 per list, no recap / coach) | standard | full; note = one pinned line at the top (max 280 characters); memberCanEdit = the member may reorder / hide built-in sections themself. copyFromUserId starts from another member\'s saved setup (Copy to…); reset = true removes the setup (back to the default brief). A member template carries the setup as config.aiAgentBrief (save_member_template). Owner/admin: any member; a manager: their own team; a member: only sections [{ id, on }] of their own brief while memberCanEdit is on. Show the user the new setup (or preview_member_brief) before saving.',
    obj({
      userId: S('Member user id (optional, default you)'),
      sections: {
        type: 'array',
        description:
          'Sections [{ id, on, size? }], merged by id; listReplace ["sections"] to set the order',
        items: { type: 'object' },
      },
      custom: {
        type: 'array',
        description:
          'Owner sections [{ id?, title, kind: leads | tasks | ask | text, … }], merged by id, max 5',
        items: { type: 'object' },
      },
      time: S('Ready time HH:MM (24 h, org time zone); null = org start hour'),
      days: A('mon | tue | wed | thu | fri | sat | sun'),
      length: S('short | standard | full'),
      note: S(
        'Pinned line at the top (max 280 characters); empty or null removes it',
      ),
      memberCanEdit: B(
        'The member may reorder / hide built-in sections themself',
      ),
      copyFromUserId: S("Start from this member's saved setup"),
      reset: B('true = remove the setup (default brief again)'),
      ...LIST_MERGE_SCHEMA,
    }),
    WRITE,
  ),
  tool(
    'preview_member_brief',
    'reports.read',
    "Build one member's Morning Brief now and return it (text + blocks), without saving it to their thread or sending a push. With brief = a whole setup in the shape of update_member_brief (sections, custom, time, days, length, note, memberCanEdit) it previews that setup before it is saved (owner/admin, or the member's manager). An \"ask\" section the member has no answer for yet today costs one AI call from the member's daily AI Agent budget.",
    obj({
      userId: S('Member user id (optional, default you)'),
      brief: {
        type: 'object',
        description: 'A setup to preview before saving (optional)',
      },
    }),
    READ,
  ),
];
