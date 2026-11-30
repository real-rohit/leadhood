/**
 * Experience ledger over MCP (chat brain v3 P1): read a lead's ledger timeline, read / change the
 * ledger settings. Same rules as the REST API (ledger.controller.ts): org from the connection, lead
 * visibility = the lead page's rule, settings changes owner / admin only. Dispatched by McpLedgerExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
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

export const MCP_LEDGER_TOOLS: McpToolDef[] = [
  {
    name: 'get_lead_ledger',
    scope: 'leads.read',
    description:
      "A lead's experience log, newest first: what happened, before anyone interpreted it. Event types: inbound_message, outbound_message, human_reply, owner_correction, tool_call, tool_result, guard_hit, outcome (stage_changed / won / lost / proforma_sent / proforma_accepted / proforma_paid…), handoff, takeover, classification, gate_decision, tombstone. Each event has who did it (actorKind customer / ai / staff / owner / system), sourceRef (the table and id of the real record; payloads hold references, not message text) and hashOk (false = the row changed after it was written). Page with nextBefore.",
    inputSchema: {
      type: 'object',
      properties: {
        leadId: S('Lead id'),
        types: {
          type: 'array',
          items: { type: 'string' },
          description: 'Only these event types (optional)',
        },
        actorKinds: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['customer', 'ai', 'staff', 'owner', 'system'],
          },
          description: 'Only events by these actors (optional)',
        },
        since: S('ISO date: events from this time (optional)'),
        until: S('ISO date: events up to this time (optional)'),
        before: S('Cursor: nextBefore from the last page (optional)'),
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Max events (default 50)',
        },
      },
      required: ['leadId'],
    },
    annotations: READ,
  },
  {
    name: 'get_ledger_settings',
    scope: 'reports.read',
    description:
      'Experience log settings for this organization: enabled (record replies by staff, owner corrections, tool calls, guard hits, outcomes, handoffs and takeovers; off by default), retentionMonths (default 24), archiveEnabled (nightly archive job, off; a dry run for now), and event counts for the last 30 days.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_ledger_settings',
    scope: 'team.write',
    description:
      'Change experience log settings (owner / admin). Only the fields given change. Show the user the current and new values and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: {
          type: 'boolean',
          description: 'Record the full experience log',
        },
        retentionMonths: {
          type: 'integer',
          minimum: 6,
          maximum: 120,
          description: 'Keep events this many months',
        },
        archiveEnabled: {
          type: 'boolean',
          description:
            'Nightly archive job (dry run until the archive is built)',
        },
      },
      required: [],
    },
    annotations: WRITE,
  },
];
