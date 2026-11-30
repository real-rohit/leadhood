/**
 * Agent reports and call sync tools (the Agent reports and Calls pages): lead assignment report,
 * the queue of call-log problems members reported from the phone app, and the daily phone-vs-CRM
 * call drift. Same services and team scoping as /agent-reports/*. Dispatched by McpCallReportsExecutor.
 *
 * Pure catalogue file (no services).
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

export const MCP_CALL_REPORTS_TOOLS: McpToolDef[] = [
  {
    name: 'get_lead_assignment_report',
    scope: 'reports.read',
    description:
      'Leads assigned per member in a date range (max 90 days): how many each member got, by source and stage, and who assigned them. Agents see only their own; a manager sees their team; owner/admin everyone (or one member with agentId).',
    inputSchema: obj(
      {
        from: S('YYYY-MM-DD or ISO'),
        to: S('YYYY-MM-DD or ISO'),
        agentId: S('Only this member (optional)'),
      },
      ['from', 'to'],
    ),
    annotations: READ,
  },
  {
    name: 'list_call_sync_reports',
    scope: 'calls.read',
    description:
      "Call-log problems members reported from the phone app (a call that did not match a lead, wrong number, wrong lead): phone, call time, the member's reason and note, corrected lead or phone, status and resolution. status: open (default) | resolved | dismissed | all. Agents see only what they reported; a manager sees their team; owner/admin everyone (or one member with agentId).",
    inputSchema: obj({
      status: S('open | resolved | dismissed | all', {
        enum: ['open', 'resolved', 'dismissed', 'all'],
      }),
      agentId: S('Only reports from this member (optional)'),
      limit: N('1–300, default 100'),
    }),
    annotations: READ,
  },
  {
    name: 'resolve_call_sync_report',
    scope: 'leads.write',
    description:
      'Close (resolved), dismiss or reopen (open) one call-log problem report (id from list_call_sync_reports), with an optional note. Owner, admin or manager (a manager only for their team). Show the report and the new status to the user first.',
    inputSchema: obj(
      {
        reportId: S('Report id'),
        status: S('resolved | dismissed | open', {
          enum: ['resolved', 'dismissed', 'open'],
        }),
        resolutionNote: S('Note (optional, max 500 characters)'),
      },
      ['reportId', 'status'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_call_reconciliation',
    scope: 'calls.read',
    description:
      'Per member for one day (org time zone): calls dialled on the phone vs calls saved in Leadhood, and the gap. date YYYY-MM-DD, default yesterday. Owner, admin or manager. Read-only (the nightly owner alert is not sent from here).',
    inputSchema: obj({ date: S('YYYY-MM-DD (default yesterday)') }),
    annotations: READ,
  },
];
