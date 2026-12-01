/**
 * Browser hands management tools (WS8 plan §5.2): connected browsers, browser tasks, screenshots,
 * phone lookup jobs and the Browser hands settings. No `browser_` prefix on purpose: the run engine
 * parks any `browser_*` call while the member's Chrome is offline, and these work without it.
 * Same services and the same own / owner-admin rules as the Browser hands web page
 * (/dashboard/browser-hands, /api/browser-hands/*). Dispatched by McpBrowserAdminExecutor.
 *
 * Pure catalogue file (no services).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { LIST_MERGE_SCHEMA, MERGED_LIST_NOTE } from './mcp-list-merge.util.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'number',
  description,
  ...extra,
});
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

const USER = S("A member's user id (owner/admin only; default: you)");

export const MCP_BROWSER_ADMIN_TOOLS: McpToolDef[] = [
  {
    name: 'get_browser_hands_status',
    scope: 'leads.read',
    description:
      'Whether Browser hands can be used in this organization: AI Employees v2 on, the "browserHands" module on, Browser hands switched on in its settings, usable now, and the same for AI employees using browsers. Works while the module is off (the answer says so). Any member.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'list_browser_devices',
    scope: 'leads.read',
    description:
      "Browsers connected to Leadhood through the Capture extension's side panel: name, extension version, last seen, online / watched by the person, debugger allowed. Members see their own; owner/admin see everyone (or one member with userId).",
    inputSchema: obj({ userId: USER }),
    annotations: READ,
  },
  {
    name: 'disconnect_browser_device',
    scope: 'leads.write',
    description:
      "Disconnect a browser (deviceId from list_browser_devices): its pending browser steps are cancelled and the extension drops its key; the person connects again from the side panel. Your own browser, or anyone's for owner/admin. Show the device to the user first. Requires confirm=true.",
    inputSchema: obj({ deviceId: S('Device id'), confirm: B('Must be true') }, [
      'deviceId',
      'confirm',
    ]),
    annotations: { ...WRITE, destructiveHint: true },
  },
  {
    name: 'request_browser_task',
    scope: 'leads.write',
    description:
      'Ask a member\'s browser helper to do a job on a website (goal in plain words, optional start address). It does nothing until that person presses Start in the Leadhood side panel; unstarted requests expire after 1 hour. Returns {taskId, status:"awaiting_start"}; follow it with get_browser_task. For yourself, or for a member (owner/admin).',
    inputSchema: obj(
      {
        goal: S(
          'What to do, e.g. "Download this week\'s IndiaMART leads report"',
          { maxLength: 500 },
        ),
        startUrl: S('Page to start on (https)'),
        userId: USER,
      },
      ['goal'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_browser_task',
    scope: 'leads.read',
    description:
      'One browser task: status, each step (tool, site, plain words, result or refusal), approvals asked and their decisions, screenshot ids (open with get_browser_screenshot) and the final result. Your own tasks; owner/admin any.',
    inputSchema: obj({ taskId: S('Browser task id') }, ['taskId']),
    annotations: READ,
  },
  {
    name: 'list_browser_tasks',
    scope: 'leads.read',
    description:
      'Browser tasks, newest first: goal, whose browser, who asked, status (awaiting_start, running, done, failed, stopped, declined, expired), started / finished. Your own; owner/admin everyone or one member.',
    inputSchema: obj({
      status: S('Only this status', {
        enum: [
          'awaiting_start',
          'running',
          'done',
          'failed',
          'stopped',
          'declined',
          'expired',
        ],
      }),
      days: N('Last N days, 1–30 (default 7)', { minimum: 1, maximum: 30 }),
      userId: USER,
    }),
    annotations: READ,
  },
  {
    name: 'stop_browser_task',
    scope: 'leads.write',
    description:
      'Stop a running browser task now: the step in progress is cancelled and nothing more happens in the browser. Your own task; owner/admin any.',
    inputSchema: obj({ taskId: S('Browser task id') }, ['taskId']),
    annotations: WRITE,
  },
  {
    name: 'get_browser_screenshot',
    scope: 'leads.read',
    description:
      'A link (valid 10 minutes) to a screenshot of a browser step (password, OTP, card and ID fields are blurred). Your own; owner/admin any. Kept 30 days.',
    inputSchema: obj(
      { screenshotId: S('Screenshot id from get_browser_task') },
      ['screenshotId'],
    ),
    annotations: READ,
  },
  {
    name: 'get_browser_hands_settings',
    scope: 'settings.read',
    description:
      'Browser hands settings (owner/admin): on/off, who may use the side panel helper, the allowed sites, extra never-touch and approve-every-step sites, debugger, screenshots, daily AI picture reads, the phone lookup job (on/off, per day, gap, sources, quiet hours, AI fallback), plus the built-in never-touch, guide-only and approve-every-step lists (read-only).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_browser_hands_settings',
    scope: 'settings.write',
    description: `Change Browser hands settings (owner/admin). Only the fields given change. The allowed-sites list (allowedOrigins) can only be changed by a person on the Browser hands page. AI employees using the browser is locked until the P4 release. Site lists (${MERGED_LIST_NOTE}) take sites like https://example.com. Show the change to the user first and save after they say yes.`,
    inputSchema: obj({
      enabled: B('Use Browser hands in this organization'),
      who: S('Who may use the side panel helper', {
        enum: ['owner_admin', 'managers', 'all'],
      }),
      blockedOrigins: A(
        `Extra sites the helper never touches (≤ 100; ${MERGED_LIST_NOTE})`,
      ),
      approveEveryStepOrigins: A(
        `Extra sites where every step waits for Approve (≤ 50; ${MERGED_LIST_NOTE})`,
      ),
      debuggerAllowed: B(
        'Members may turn on the debugger mode for sites that ignore normal clicks',
      ),
      screenshots: S(
        'steps = a screenshot on every acting step; holds_only = only on approval cards',
        { enum: ['steps', 'holds_only'] },
      ),
      visionPerDay: N('AI picture reads per day for the organization, 0–500', {
        minimum: 0,
        maximum: 500,
      }),
      lookup: obj({
        enabled: B('Phone lookup job on'),
        perDay: N('Lookups per day per browser, 10–300', {
          minimum: 10,
          maximum: 300,
        }),
        minGapSec: N('Seconds between lookups, 45–600', {
          minimum: 45,
          maximum: 600,
        }),
        sources: {
          type: 'array',
          items: { type: 'string', enum: ['google', 'justdial', 'indiamart'] },
          description: 'Search sources (replaces the list)',
        },
        quietHours: obj({ from: S('HH:MM'), to: S('HH:MM') }),
        aiFallback: B(
          'Use the AI page reader when no number is found (AI cost; 100 a day)',
        ),
      }),
      ...LIST_MERGE_SCHEMA,
    }),
    annotations: WRITE,
  },
  {
    name: 'start_phone_lookup',
    scope: 'leads.write',
    description:
      "Find phone numbers for the rows of a capture data set that have none, searching Google, JustDial and IndiaMART in the member's own browser, slowly (default 150 a day, 75 s apart, quiet at night). Only reads search pages; never clicks or solves checks. Creates a job awaiting Start: the person presses Start in the side panel or on the Browser hands page. The answer carries estimate {rows, secondsPerRow, rowsPerHour, perDay, minutes, days, quietNow, resumesAt, quietHours}: rows still to look up, the pace, how long it takes and whether it is quiet hours now. Show the row count and estimate to the user first.",
    inputSchema: obj(
      {
        datasetKey: S('Data set key (list_capture_datasets)'),
        nameColumn: S('Column with the business or person name'),
        cityColumn: S('Column with the city'),
        extraColumns: A('Other columns to add to the search'),
        sources: {
          type: 'array',
          items: { type: 'string', enum: ['google', 'justdial', 'indiamart'] },
          description: 'Sources (default all three)',
        },
        limitRows: N('Stop after this many rows'),
        userId: USER,
      },
      ['datasetKey', 'nameColumn'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_phone_lookup_jobs',
    scope: 'leads.read',
    description:
      'Phone lookup jobs: data set, status (awaiting_start, running, paused with the reason, done, stopped, failed), done / found / failed counts, next lookup time, and for a job that is not finished estimate {rows, secondsPerRow, rowsPerHour, perDay, minutes, days, quietNow, resumesAt, quietHours} for the rows still to do. Your own; owner/admin everyone.',
    inputSchema: obj({
      status: S('Only this status', {
        enum: [
          'awaiting_start',
          'running',
          'paused',
          'done',
          'stopped',
          'failed',
        ],
      }),
    }),
    annotations: READ,
  },
  {
    name: 'pause_phone_lookup',
    scope: 'leads.write',
    description:
      'Pause a phone lookup job (resume later with resume_phone_lookup). Your own; owner/admin any.',
    inputSchema: obj({ jobId: S('Lookup job id') }, ['jobId']),
    annotations: WRITE,
  },
  {
    name: 'resume_phone_lookup',
    scope: 'leads.write',
    description:
      'Resume a phone lookup job paused automatically (daily cap, quiet hours, browser offline). A job a person paused, Stop all paused, or a check-you-are-human page stopped resumes only by that person in their side panel or on the Browser hands page. Your own; owner/admin any.',
    inputSchema: obj({ jobId: S('Lookup job id') }, ['jobId']),
    annotations: WRITE,
  },
  {
    name: 'cancel_phone_lookup',
    scope: 'leads.write',
    description:
      'Stop a phone lookup job for good. Numbers already found stay in the data set. Your own; owner/admin any.',
    inputSchema: obj({ jobId: S('Lookup job id') }, ['jobId']),
    annotations: WRITE,
  },
];
