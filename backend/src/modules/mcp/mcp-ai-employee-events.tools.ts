/**
 * AI Employees v2, P2 "Wakes up when…" (docs/ai-agent/ai-employees-v2-api.md): event subscriptions,
 * the 7-day test and its replay report. Same service and permissions as REST
 * `assistant/employee-events/*` (SubscriptionsService). Reads: owner, admin and the people the
 * employee reports to; changes: owner and admin. All of it needs the aiEmployeesV2 module on.
 * Dispatched by McpAiEmployeeEventsExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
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
const DELETE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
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

const SUB = S('Subscription id (from list_ai_employee_subscriptions)');

export const MCP_AI_EMPLOYEE_EVENT_TOOLS: McpToolDef[] = [
  tool(
    'list_ai_employee_event_types',
    'reports.read',
    'Event types an AI employee can wake up on, with what each means, whether it is emitted yet (P2 types are; P4 types are listed but not emitted), and the filter keys each allows. Also the dispatcher limits: debounce 90 s, max wait 300 s, 30 runs a day per subscription, 20 event runs an hour per employee, events two hops deep from an employee are dropped.',
    obj({}),
    READ,
  ),
  tool(
    'list_ai_employee_subscriptions',
    'reports.read',
    'What wakes one AI employee ("Wakes up when…"): each subscription with its event type, filter, instruction, debounce / max wait / daily cap, status (draft, live, paused + why), the last 7-day test summary, triggers in the last 24 h and runs in the last 7 days.',
    obj({ employeeId: S('AI employee id (from list_ai_employees)') }, [
      'employeeId',
    ]),
    READ,
  ),
  tool(
    'save_ai_employee_subscription',
    'team.write',
    'Create a subscription (give employeeId) or change one (give subscriptionId; only the fields you give change). A new one starts as a draft. Changing the event type, filter or timing of a live one puts it back to draft until it is tested again. Owner or admin. Show the owner the event, filter and instruction first and wait for a yes.',
    obj({
      employeeId: S('AI employee id, to create a new subscription'),
      subscriptionId: SUB,
      eventType: S(
        'One of the emitted types from list_ai_employee_event_types, e.g. lead.stage_changed',
      ),
      filter: {
        type: 'object',
        description:
          'Only events matching every key wake it. A value is "equals", a list is "one of". Keys per type are in list_ai_employee_event_types, e.g. {"toStageKind": "won"} or {"source": ["indiamart", "meta_ads"]}. Empty = every event of the type.',
      },
      instruction: S(
        'What the employee should do when woken, in plain words, e.g. "Check the lead and plan the first call for its owner"',
      ),
      debounceSec: N(
        'Wait this long after the last event about the same lead before waking (10–3600, default 90)',
      ),
      maxWaitSec: N(
        'Never wait longer than this after the first event (at least debounceSec, at most 21600; default 300)',
      ),
      dailyCap: N('At most this many wake-ups a day (1–100, default 30)'),
    }),
    WRITE,
  ),
  tool(
    'delete_ai_employee_subscription',
    'team.write',
    'Delete a subscription; its waiting wake-ups are cancelled. Owner or admin. Confirm with the owner first.',
    obj(
      {
        subscriptionId: SUB,
        confirm: {
          type: 'boolean',
          description: 'true once the owner said yes',
        },
      },
      ['subscriptionId'],
    ),
    DELETE,
  ),
  tool(
    'test_ai_employee_subscription',
    'team.write',
    "The 7-day test: replays the last 7 days of this organization's events of the subscription's type through the same rules the dispatcher uses (filter, own-event and depth guard, debounce, daily and hourly caps) and saves the report. A dry run: nothing is sent, no AI is called, no cost. Returns how many times it would have woken the employee, per day, events merged by the debounce or skipped by caps, and up to 30 samples. Required before go-live. Owner or admin.",
    obj({ subscriptionId: SUB }, ['subscriptionId']),
    WRITE,
  ),
  tool(
    'get_ai_employee_subscription_replay',
    'reports.read',
    'The last 7-day test report of a subscription (see test_ai_employee_subscription), or null if it was never tested.',
    obj({ subscriptionId: SUB }, ['subscriptionId']),
    READ,
  ),
  tool(
    'set_ai_employee_subscription_status',
    'team.write',
    'Make a subscription live (it must have a 7-day test report) or pause it (waiting wake-ups are cancelled). A subscription the storm guard paused (firing 3× its usual rate) is resumed the same way. Owner or admin. Show the owner the test report and wait for a yes before going live.',
    obj(
      {
        subscriptionId: SUB,
        status: S('live or paused', { enum: ['live', 'paused'] }),
        confirm: {
          type: 'boolean',
          description: 'true once the owner said yes (needed for live)',
        },
      },
      ['subscriptionId', 'status'],
    ),
    WRITE,
  ),
];
