/**
 * AI Employees over MCP (docs/ai-agent/brief-and-ai-employees-spec.md, Part B): the same services
 * and permissions as Settings → AI Employees and the AI team threads on the AI Agent screen.
 * Setup tools: owner / admin. Thread tools: the people an employee reports to or looks after.
 * Dispatched by McpAiEmployeesExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (
  description: string,
  items: Record<string, unknown> = { type: 'string' },
) => ({ type: 'array', description, items });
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
): McpToolDef => ({
  name,
  scope,
  description,
  inputSchema,
  annotations,
});

const SETUP = {
  name: S('Name people see, e.g. "Riya"'),
  title: S('Job title, e.g. "Sales Supervisor"'),
  avatar: obj({
    icon: S(
      'robot | headset | clipboard | shield | chart | bell | search | star',
    ),
    color: S('primary | accent | success | warning | info | danger | neutral'),
  }),
  job: S(
    'The job description / instructions in plain words (its system prompt)',
  ),
  reportsTo: A(
    'User ids it reports to (from list_team). Replaces the list. Default on create: you',
  ),
  watches: obj({
    userIds: A('Member user ids it looks after'),
    teamIds: A('Team ids it looks after (from list_teams)'),
    aiBotChats: B(
      'v2: may READ every chat the AI bot answered, org-wide (bot audit roles). Reads only: it never makes it able to message customers, and an employee with it never gets customer-message powers',
    ),
  }),
  toolPack: S(
    'v2: the tool set it is offered. Valid values: sales_supervisor | followup_desk | quality_auditor | order_desk | blank | bot_quality (audit the AI bot: reply samples, chats, products, mistakes, rules, rule effects; logs mistakes, makes tasks, proposes rules for the owner) | vendor_manager (keeps vendors filter-ready: city, kind, company, photo-to-product links, product categories, AI re-profile and lead tags; never messages anyone, never deletes or merges) | ops_forms_desk (reads WhatsApp groups and turns messages into form entries, keeps forms set up for AI) | collections_desk (Payment Collector: dues on accepted proformas, reminders with a UPI pay link, payments) | lead_intake (IndiaMART, BuyLeads, Meta lead forms: pull, assign, first reply) | purchase_desk (low stock, reorder, supplier quotes, draft purchase orders) | reputation_desk (comments, review requests, testimonials). "" = by template (clears a picked pack). Leave it out to keep the saved pack. Any other value is refused with the list of valid packs. Saved as tools.pack (what list_ai_employees / get_ai_employee show)',
    {
      enum: ['sales_supervisor', 'followup_desk', 'quality_auditor', 'order_desk', 'blank', 'bot_quality', 'vendor_manager', 'ops_forms_desk', 'collections_desk', 'lead_intake', 'purchase_desk', 'reputation_desk', ''],
    },
  ),
  duties: A(
    "Scheduled routines; replaces the list. kind: check_in (asks each watched member what is overdue / waiting / blocking, in its thread with them) | audit (reviews each watched member's day from data) | report (reports to its boss) | task (a free-text job run with its tools).",
    obj(
      {
        id: S('Duty id (keep it when editing one)'),
        kind: S('check_in | audit | report | task', {
          enum: ['check_in', 'audit', 'report', 'task'],
        }),
        at: S('HH:MM (24-hour) in the organization time zone'),
        days: A(
          'Weekdays it runs: mon tue wed thu fri sat sun (default Mon–Sat)',
        ),
        on: B('Switched on (default true)'),
        text: S('The job, for kind=task'),
      },
      ['kind', 'at'],
    ),
  ),
  tools: obj({
    suggest: B(
      'May suggest changes (notes, tasks, follow-ups, moving a lead); each waits for its boss to approve',
    ),
    act: B(
      'May add lead notes and create tasks / follow-ups / reminders on its own',
    ),
    pack: S(
      'Same as toolPack (the views show the pack here): sales_supervisor | followup_desk | quality_auditor | order_desk | blank | bot_quality | vendor_manager | ops_forms_desk | collections_desk | lead_intake | purchase_desk | reputation_desk, "" = by template',
      {
        enum: ['sales_supervisor', 'followup_desk', 'quality_auditor', 'order_desk', 'blank', 'bot_quality', 'vendor_manager', 'ops_forms_desk', 'collections_desk', 'lead_intake', 'purchase_desk', 'reputation_desk', ''],
      },
    ),
  }),
  dailyBudgetCredits: N(
    'Its own AI spend cap per day in credits (Leadhood sets a default and an upper limit; counted in the org AI Agent budget)',
  ),
  status: S('active | paused', { enum: ['active', 'paused'] }),
  face: obj({
    eyes: S('round | soft | focused | wide', { enum: ['round', 'soft', 'focused', 'wide'] }),
    trait: S('none | brows | glasses | freckle', { enum: ['none', 'brows', 'glasses', 'freckle'] }),
    hue: S('Glow colour: primary | accent | success | warning | danger | info | highlight | series5 | caution'),
    seed: S('Any text; keeps the face stable'),
  }),
  personality: obj({
    tone: S('warm | crisp | cheerful | calm', { enum: ['warm', 'crisp', 'cheerful', 'calm'] }),
    energy: S('low | medium | high', { enum: ['low', 'medium', 'high'] }),
    emoji: S('none | light', { enum: ['none', 'light'] }),
    style: S('How they talk, one or two sentences (max 300 chars). Goes into their prompt for team chats.'),
    forCustomers: B('Also use this personality in messages to customers (default false: customers get the business tone)'),
  }),
};

export const MCP_AI_EMPLOYEES_TOOLS: McpToolDef[] = [
  tool(
    'list_ai_employees',
    'reports.read',
    'AI employees of the organization. Owner/admin: every employee with its full setup (job, who it reports to, who it looks after, duties, tools, daily budget), status, spend today and this week, last run and last report, plus the hire templates. Anyone else: only the AI employees that work with them (it reports to them or looks after them) with unread count and last message. An AI employee reads data and talks to the team; it never messages customers.',
    obj({}),
    READ,
  ),
  tool(
    'create_ai_employee',
    'team.write',
    'Hire an AI employee (owner/admin). template: sales_supervisor | followup_desk | quality_auditor | blank | collections_desk (Payment Collector) | lead_intake (Lead Intake Desk) | purchase_desk (Purchase & Stock Desk) | reputation_desk (Reputation Desk) fills name, job, duties and tools; any field given overrides it. It reports to you unless reportsTo is given. It reads only the members in watches and never messages customers. When AI Employees v2 is on it starts in probation (7 days in shadow: it only records what it would do) with you as its sponsor and the preset given (default watcher = reads only). Show the setup to the user before creating.',
    obj({
      preset: S(
        'v2 powers preset: watcher (reads only, default) | assistant | manager | bot_quality (reads + own notes / tasks / mistake log on Auto, rule proposals only as suggestions, never customers)',
        { enum: ['watcher', 'assistant', 'manager', 'bot_quality'] },
      ),
      template: S(
        'sales_supervisor | followup_desk | quality_auditor | blank | collections_desk | lead_intake | purchase_desk | reputation_desk',
        {
          enum: [
            'sales_supervisor',
            'followup_desk',
            'quality_auditor',
            'blank',
            'collections_desk',
            'lead_intake',
            'purchase_desk',
            'reputation_desk',
          ],
        },
      ),
      ...SETUP,
    }),
    WRITE,
  ),
  tool(
    'update_ai_employee',
    'team.write',
    'Change an AI employee (owner/admin). Only the fields given change; reportsTo, duties and watches replace their list (read the current values with list_ai_employees first).',
    obj({ employeeId: S('AI employee id'), ...SETUP }, ['employeeId']),
    WRITE,
  ),
  tool(
    'pause_ai_employee',
    'team.write',
    'Pause an AI employee (owner/admin): no duties run and it does not answer in its threads until resumed. resume=true switches it back on.',
    obj(
      {
        employeeId: S('AI employee id'),
        resume: B('true = switch it back on'),
      },
      ['employeeId'],
    ),
    WRITE,
  ),
  tool(
    'delete_ai_employee',
    'team.write',
    "Remove an AI employee (owner/admin). Its duties stop and it leaves everyone's AI team; this cannot be undone from the app. Requires confirm=true.",
    obj({ employeeId: S('AI employee id'), confirm: B('Must be true') }, [
      'employeeId',
      'confirm',
    ]),
    { ...WRITE, destructiveHint: true },
  ),
  tool(
    'run_ai_employee_duty',
    'team.write',
    'Run one duty of an AI employee now (owner/admin): dutyId of a saved duty, or kind (check_in | audit | report | task; kind=task needs text). Uses AI budget (its own daily cap and the org AI Agent budget); over budget the run stops and says so. Returns the queued run: it runs on the engine with its tool pack, grants and policy gate (shadow phase only records what it would do), and its answer lands in its bosses\' threads when done (read it with get_ai_employee_run or get_ai_employee_thread).',
    obj(
      {
        employeeId: S('AI employee id'),
        dutyId: S('Saved duty id'),
        kind: S('check_in | audit | report | task', {
          enum: ['check_in', 'audit', 'report', 'task'],
        }),
        text: S('The job text for a one-off task'),
      },
      ['employeeId'],
    ),
    WRITE,
  ),
  tool(
    'get_ai_employee_thread',
    'reports.read',
    'Your own thread with an AI employee (its check-ins, reports and your chat), oldest first; marks it read. A person it reports to may pass userId to read its thread with a member it looks after (read-only). Only for people it reports to or looks after.',
    obj(
      {
        employeeId: S('AI employee id'),
        userId: S("A watched member's user id (bosses only)"),
        before: S('ISO time: messages before it'),
        limit: N('Max messages, 1–100 (default 40)'),
      },
      ['employeeId'],
    ),
    READ,
  ),
  tool(
    'message_ai_employee',
    'tasks.write',
    "Send a message to an AI employee in your own thread with it and get its answer (answer its check-in question, ask it what it found, give it a job). The message becomes one engine run with its tool pack: every tool call passes its grants and the policy gate, and a call that needs approval comes back as a confirm card (answer it with answer_ai_employee_suggestion). Counted in the employee's daily budget. A long job may answer in the thread a little later (read it with get_ai_employee_thread). Only for people it reports to or looks after.",
    obj({ employeeId: S('AI employee id'), text: S('Your message') }, [
      'employeeId',
      'text',
    ]),
    WRITE,
  ),
  tool(
    'list_ai_employee_reports',
    'reports.read',
    'Reports AI employees sent you (newest first): what they asked whom, what was answered, what they found and did, what needs you. Only employees that report to you.',
    obj({
      employeeId: S('Only this AI employee'),
      limit: N('Max reports, 1–50 (default 10)'),
    }),
    READ,
  ),
  tool(
    'answer_ai_employee_suggestion',
    'tasks.write',
    'Approve or decline a call an AI employee is waiting on (a confirm card in your thread with it; actionId = the hold id, from get_ai_employee_thread or list_ai_employee_holds). Approve lets its run go on and make the call; decline tells it no. Only the hold\'s approvers. Show the suggestion to the user before approving.',
    obj(
      {
        employeeId: S('AI employee id'),
        actionId: S("The confirm card's actionId"),
        decision: S('approve | decline', { enum: ['approve', 'decline'] }),
      },
      ['employeeId', 'actionId', 'decision'],
    ),
    WRITE,
  ),
];

const ID = S('AI employee id (from list_ai_employees)');
const HOLD = S('Hold id (from list_ai_employee_holds)');
const MEM = S('Memory id (from list_ai_employee_memory)');
const V2 =
  ' AI Employees v2: only when the Super Admin has switched on "AI Employees v2" for the organization.';

/** AI Employees v2 (docs/ai-agent/ai-employees-v2-api.md §2): the same routes as the web screens. */
export const MCP_AI_EMPLOYEES_V2_TOOLS: McpToolDef[] = [
  tool(
    'list_ai_employee_presets',
    'reports.read',
    'Hiring presets (watcher: reads only · assistant: notes, tasks, follow-ups · manager: also reassigns leads and moves stages · act_like_me: owner only, later), the roles, and every power tier T0–T8 with the modes it may take (off / suggest / ask / auto).' +
      V2,
    obj({}),
    READ,
  ),
  tool(
    'preview_ai_employee',
    'reports.read',
    'Before hiring: what the team did in the last 7 days on the leads of the members it would look after (notes, tasks, follow-ups, reassigns, stage moves) and how many of those this preset would have done.' +
      V2,
    obj({
      preset: S('watcher | assistant | manager'),
      watchedUserIds: A('Member user ids it would look after'),
    }),
    READ,
  ),
  tool(
    'get_ai_employee_grants',
    'reports.read',
    'Powers of one AI employee: per tier (and per tool) the mode off / suggest / ask / auto with limits, where each came from (preset, owner, always allow), and its phase (shadow = probation, live).' +
      V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'update_ai_employee_grants',
    'team.write',
    'Change powers. Either preset (resets to that preset) or rows [{tier, tool?, mode, limits?}]. T8 is always off, T7 at most ask, T4–T6 at most ask; T5–T7 owner only. A person must make this change: show the change and ask first (confirm=true).' +
      V2,
    obj(
      {
        employeeId: ID,
        preset: S('watcher | assistant | manager'),
        rows: A(
          'Rows to set',
          obj(
            {
              tier: N('0–8'),
              tool: S('One tool of that tier, or leave out for the whole tier'),
              mode: S('off | suggest | ask | auto'),
              limits: obj({
                perDay: N('Per day'),
                perRun: N('Per run'),
                perLead: N('Per lead'),
                rowCap: N('Rows per bulk call'),
              }),
            },
            ['tier', 'mode'],
          ),
        ),
        confirm: B('true after the person said yes'),
      },
      ['employeeId'],
    ),
    WRITE,
  ),
  tool(
    'revoke_ai_employee_grant',
    'team.write',
    'Remove one power row (for example an "always allow"). Ask first (confirm=true).' +
      V2,
    obj(
      {
        employeeId: ID,
        grantId: S('Grant id from get_ai_employee_grants'),
        confirm: B('true after the person said yes'),
      },
      ['employeeId', 'grantId'],
    ),
    WRITE,
  ),
  tool(
    'list_ai_employee_holds',
    'reports.read',
    'The Approvals inbox: actions AI employees are waiting on a person for, with the tool, effect, args, recipient count, money, trigger, reason, approvers and expiry. Default status pending.' +
      V2,
    obj({
      status: S(
        'pending | approved | executed | rejected | expired | cancelled',
      ),
      employeeId: S('Only this AI employee'),
    }),
    READ,
  ),
  tool(
    'get_ai_employee_hold',
    'reports.read',
    'One held action in full.' + V2,
    obj({ holdId: HOLD }, ['holdId']),
    READ,
  ),
  tool(
    'decide_ai_employee_hold',
    'tasks.write',
    'Approve or reject one held action. Only a person decides: an MCP key or any AI is refused and must send the person to Approvals in Leadhood.' +
      V2,
    obj(
      {
        holdId: HOLD,
        action: S('approve | reject'),
        editedArgs: obj({}),
        alwaysAllow: B(
          'Also allow actions like this for 30 days (not T4, T6, T7)',
        ),
        note: S('Reason (needed to reject)'),
      },
      ['holdId', 'action'],
    ),
    WRITE,
  ),
  tool(
    'decide_ai_employee_holds',
    'tasks.write',
    'Approve or reject several held actions at once (same rule: a person decides).' +
      V2,
    obj(
      {
        items: A(
          'Decisions',
          obj(
            { holdId: HOLD, action: S('approve | reject'), note: S('Reason') },
            ['holdId', 'action'],
          ),
        ),
      },
      ['items'],
    ),
    WRITE,
  ),
  tool(
    'get_ai_employee_probation',
    'reports.read',
    'Probation (7 days in shadow: it only records what it would do). Would-do count so far, refused attempts, and on day 7 the score "Matched your team N/M".' +
      V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'make_ai_employee_live',
    'team.write',
    'Owner: end probation and let it act within its powers. Ask first (confirm=true).' +
      V2,
    obj({ employeeId: ID, confirm: B('true after the owner said yes') }, [
      'employeeId',
    ]),
    WRITE,
  ),
  tool(
    'extend_ai_employee_probation',
    'team.write',
    'Owner: another week in shadow.' + V2,
    obj({ employeeId: ID }, ['employeeId']),
    WRITE,
  ),
  tool(
    'stop_all_ai_employees',
    'team.write',
    'Kill switch: stop every AI employee now (or one, with employeeId): runs stop before the next tool call; queued work, wake-ups and holds are cancelled. Owner or admin; a boss may stop its own employee. Works even when v2 is off.',
    obj({ employeeId: S('Only this AI employee (Pause)') }),
    WRITE,
  ),
  tool(
    'resume_all_ai_employees',
    'team.write',
    'Owner: let AI employees work again after Stop all.' + V2,
    obj({ employeeId: S('Only this AI employee') }),
    WRITE,
  ),
  tool(
    'get_ai_employee_diary',
    'reports.read',
    'One day of an AI employee, written by the system: problems and skipped duties, held and refused attempts, then what it did with ₹ spent.' +
      V2,
    obj({ employeeId: ID, date: S('YYYY-MM-DD (default today)') }, [
      'employeeId',
    ]),
    READ,
  ),
  tool(
    'list_ai_employee_journal',
    'reports.read',
    'Timeline from the tamper-proof journal: each action done, held, blocked by policy, denied by a person, or "would do" in probation, newest first. kind filters (write, hold, deny, would_do, undo, grant_change).' +
      V2,
    obj(
      {
        employeeId: ID,
        kind: S('Comma list of kinds'),
        cursor: S('nextCursor of the previous page'),
        limit: N('1–100'),
      },
      ['employeeId'],
    ),
    READ,
  ),
  tool(
    'undo_ai_employee_action',
    'tasks.write',
    'Undo one journal row, or a whole run, within 7 days. Ask first (confirm=true).' +
      V2,
    obj({
      rowId: S('Journal row id'),
      runId: S('Run id'),
      confirm: B('true after the person said yes'),
    }),
    WRITE,
  ),
  tool(
    'get_ai_employee_budget',
    'reports.read',
    'Daily AI budget in credits: limitCredits, spentTodayCredits, spentWeekCredits and the highest allowed (maxDailyCredits), plus the org quiet hours and the per-day message caps.' +
      V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'update_ai_employee_budget',
    'team.write',
    'Owner: daily AI budget in credits (at most maxDailyCredits of get_ai_employee_budget), org quiet hours, and the Evolution number per-day cap. Ask first (confirm=true).' +
      V2,
    obj(
      {
        employeeId: ID,
        dailyBudgetCredits: N('AI credits per day'),
        quietHours: obj({ from: S('HH:MM'), to: S('HH:MM') }),
        perEmployeePerDayEvolution: N('Messages a day on an Evolution number'),
        confirm: B('true after the owner said yes'),
      },
      ['employeeId'],
    ),
    WRITE,
  ),
  tool(
    'get_ai_employee_run',
    'reports.read',
    'One run with its steps (tool, tier, status, hold).' + V2,
    obj(
      {
        runId: S(
          'Run id (from get_ai_employee_diary or list_ai_employee_journal)',
        ),
      },
      ['runId'],
    ),
    READ,
  ),
  tool(
    'list_ai_employee_wakeups',
    'reports.read',
    'Wake-ups it scheduled for itself (when, why, for which lead).' + V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'cancel_ai_employee_wakeup',
    'tasks.write',
    'Cancel one wake-up (a stop: a boss may do it).',
    obj({ wakeupId: S('Wake-up id') }, ['wakeupId']),
    WRITE,
  ),
  tool(
    'list_ai_employee_memory',
    'reports.read',
    'What it remembers (job, role, person, lead, summary), each with where it came from and whether a person trusted it.' +
      V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'update_ai_employee_memory',
    'team.write',
    'Owner/admin: rewrite one memory (a new version; the old one can be restored). Ask first (confirm=true).' +
      V2,
    obj(
      {
        memoryId: MEM,
        text: S('New text'),
        confirm: B('true after the person said yes'),
      },
      ['memoryId', 'text'],
    ),
    WRITE,
  ),
  tool(
    'delete_ai_employee_memory',
    'team.write',
    'Owner/admin: forget one memory. Ask first (confirm=true).' + V2,
    obj({ memoryId: MEM, confirm: B('true after the person said yes') }, [
      'memoryId',
    ]),
    { ...WRITE, destructiveHint: true },
  ),
  tool(
    'restore_ai_employee_memory',
    'team.write',
    'Owner/admin: list the versions of one memory (no version), or bring one back (version).' +
      V2,
    obj({ memoryId: MEM, version: N('Version number to restore') }, [
      'memoryId',
    ]),
    WRITE,
  ),
  tool(
    'trust_ai_employee_memory',
    'team.write',
    'Owner: mark one memory as trusted ("Trust this"). Ask first (confirm=true).' +
      V2,
    obj({ memoryId: MEM, confirm: B('true after the owner said yes') }, [
      'memoryId',
    ]),
    WRITE,
  ),
  tool(
    'list_ai_employee_promotions',
    'reports.read',
    'Promotion offers: a tool it got approved without edits often enough that it could do it on its own (Auto). Status open / accepted / declined.' +
      V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'decide_ai_employee_promotion',
    'team.write',
    'Owner: accept or decline one promotion offer. Only a person decides: an MCP key or any AI is refused.' +
      V2,
    obj(
      {
        promotionId: S('Offer id from list_ai_employee_promotions'),
        accept: B('true to accept'),
      },
      ['promotionId', 'accept'],
    ),
    WRITE,
  ),
  tool(
    'get_ai_employee_weekly_sample',
    'reports.read',
    'The weekly sample: up to 5 things it did on its own last week, for a person to mark right or wrong.' +
      V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'review_ai_employee_sample',
    'tasks.write',
    'Mark one weekly-sample action right or wrong ("wrong" counts like an undo and can lower its powers). Only a person reviews.' +
      V2,
    obj(
      {
        rowId: S('Row id from get_ai_employee_weekly_sample'),
        verdict: S('right | wrong'),
      },
      ['rowId', 'verdict'],
    ),
    WRITE,
  ),
  tool(
    'get_ai_employee_daily_digest',
    'reports.read',
    'Owner/admin: the daily AI team report for one day (default yesterday), built by the system from each diary: problems, waiting, done and rupees per employee.' +
      V2,
    obj({ date: S('YYYY-MM-DD') }),
    READ,
  ),
  tool(
    'get_ai_send_guard_settings',
    'reports.read',
    'Customer send guard for AI: MCP-key 24 h window check, quiet hours, per-lead / per-employee / Evolution / vendor caps, Meta tier share, one-voice minutes.' +
      V2,
    obj({}),
    READ,
  ),
  tool(
    'update_ai_send_guard_settings',
    'team.write',
    'Owner: change send guard settings (only the fields sent change). Ask first (confirm=true).' +
      V2,
    obj({
      mcpKeyWindowCheck: B('MCP-key sends check the 24 h window'),
      quietHours: obj({ from: S('HH:MM'), to: S('HH:MM') }),
      perLeadPerDay: N('0–20'),
      perEmployeePerDay: N('0–500'),
      perEmployeePerDayEvolution: N('0–200'),
      perVendorPerDay: N('0–10'),
      metaTier: N('Meta tier'),
      metaTierShare: N('0.01–1'),
      botRecentReplyMinutes: N('0–120'),
      quietHoursRecentCustomerMinutes: N('0–240'),
      confirm: B('true after the owner said yes'),
    }),
    WRITE,
  ),
  tool(
    'get_ai_employee_number_health',
    'reports.read',
    'WhatsApp numbers AI employees send from, and any paused by a quality drop or flag (with reason).' +
      V2,
    obj({}),
    READ,
  ),
  tool(
    'resume_ai_employee_number',
    'team.write',
    'Owner: let AI send from a paused number again. Ask first (confirm=true).' +
      V2,
    obj(
      {
        instanceId: S('Number id from get_ai_employee_number_health'),
        confirm: B('true after the owner said yes'),
      },
      ['instanceId'],
    ),
    WRITE,
  ),
];

/** The Settings → AI Employees page reads that had no MCP tool yet (same routes, same checks). */
export const MCP_AI_EMPLOYEES_PAGE_TOOLS: McpToolDef[] = [
  tool(
    'get_ai_employee',
    'reports.read',
    'One AI employee with its full setup (job, who it reports to, who it looks after, duties, tools, daily budget), status, spend and last run. Owner/admin only.',
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'list_ai_employee_runs',
    'reports.read',
    'The last 20 duty runs of one AI employee: duty, trigger (schedule / manual), start and end, cost, what it wrote and any error. Owner/admin only. Open one run with get_ai_employee_run.',
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
  tool(
    'get_ai_employees_status',
    'reports.read',
    'Whether AI Employees v2 is on for the organization, whether Browser hands (and Browser hands for AI employees) are on, and the rupee rate used for budgets. Any member.',
    obj({}),
    READ,
  ),
  tool(
    'list_ai_employee_summaries',
    'reports.read',
    'One line per AI employee for the v2 cards: preset, phase (probation / live), probation end, sponsor, stopped or not, and how many approvals are waiting. Owner/admin only.' +
      V2,
    obj({}),
    READ,
  ),
  tool(
    'get_ai_employee_subscription_stats',
    'reports.read',
    'Per "wakes up when…" rule of one AI employee: when it last fired, runs today and AI cost today. The person it reports to, or owner/admin.' +
      V2,
    obj({ employeeId: ID }, ['employeeId']),
    READ,
  ),
];

// One list for the catalogue and the executor (the catalogue spreads MCP_AI_EMPLOYEES_TOOLS).
MCP_AI_EMPLOYEES_TOOLS.push(
  ...MCP_AI_EMPLOYEES_V2_TOOLS,
  ...MCP_AI_EMPLOYEES_PAGE_TOOLS,
);
