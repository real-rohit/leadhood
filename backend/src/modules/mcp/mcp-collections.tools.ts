/**
 * Payment collection (AI employee "Payment Collector"): money owed on accepted proformas, a ready
 * reminder with a UPI pay link, and an offline GSTIN check. All reads: nothing is sent or saved here;
 * sending goes through send_message (and the AI employee gate). Dispatched by McpCollectionsExecutor
 * (mcp-collections.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};

export const MCP_COLLECTIONS_TOOLS: McpToolDef[] = [
  {
    name: 'get_payment_dues',
    scope: 'leads.read',
    description:
      'Money customers owe (agents: only their leads): accepted proformas with a balance, oldest first, each with customer, phone, lead, PI number, total, received, balance, days since accepted and age bucket (0-7, 8-30, 31-60, 60+); totals per currency and bucket. Also `waiting`: quotes sent but not accepted yet (chase acceptance, not payment). Reads the latest 1000 proformas. Use draft_payment_reminder for the message, add_proforma_payment when money comes in.',
    inputSchema: {
      type: 'object',
      properties: {
        minAgeDays: N('Only dues at least this many days old (default 0)'),
        limit: N('Max rows per list (default 50, max 200)'),
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'draft_payment_reminder',
    scope: 'leads.read',
    description:
      "A ready payment reminder for one proforma: English text with the pending amount, a UPI pay link (upi://pay opens any UPI app with the amount filled; needs a UPI ID on a seller bank account in Settings → Proforma, INR only), bank details and the buyer link. Nothing is sent: show it, then send with send_message on the lead's chat (AI employees: the owner approves).",
    inputSchema: {
      type: 'object',
      properties: {
        proformaId: S('Proforma UUID (from get_payment_dues)'),
        tone: {
          type: 'string',
          enum: ['gentle', 'firm'],
          description:
            'gentle (default) for a first reminder, firm when it is long overdue',
        },
        amount: N(
          'Ask for this amount instead of the whole balance (e.g. the advance)',
        ),
      },
      required: ['proformaId'],
    },
    annotations: READ,
  },
  {
    name: 'check_gstin',
    scope: 'leads.read',
    description:
      'Check a GSTIN offline: format and check digit, state (code + name) and the PAN inside it. Does not call the GST portal, so it cannot say the GSTIN is active. Use before putting a buyer GSTIN on a proforma.',
    inputSchema: {
      type: 'object',
      properties: { gstin: S('15-character GSTIN') },
      required: ['gstin'],
    },
    annotations: READ,
  },
];
