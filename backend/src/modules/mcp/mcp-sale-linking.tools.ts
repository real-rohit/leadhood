/**
 * Link every sale over MCP (package S2): unlinked sales with candidates, find the customer again,
 * link, create the customer, "not a customer sale", backfill proposals and bulk approve, lead merge
 * (preview, merge, undo, history), settings. Same rules as the REST API (sale-linking.controller.ts):
 * org from the connection, visibility = the lead list's rule, proposals and settings owner / admin,
 * merges owner / admin / manager. Dispatched by McpSaleLinkingExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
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
const DESTRUCTIVE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
};
const BAND = ['high', 'medium', 'low'];

export const MCP_SALE_LINKING_TOOLS: McpToolDef[] = [
  {
    name: 'list_unlinked_sales',
    scope: 'leads.read',
    description:
      'Sales not linked to a lead yet, each with its candidate leads (confidence 0-1 and the reasons in plain words). Only sales and candidates the user may see. Also returns the total for a count badge.',
    inputSchema: {
      type: 'object',
      properties: {
        q: S('Search customer, phone, item or note'),
        band: S('Only sales whose best candidate is in this band', {
          enum: [...BAND, 'none'],
        }),
        limit: N('Max rows (default 50, max 200)'),
        offset: N('Skip rows'),
      },
    },
    annotations: READ,
  },
  {
    name: 'get_sale_link_candidates',
    scope: 'leads.read',
    description:
      'Run the matcher again for one unlinked sale and return its candidate leads with confidence and reasons. useAi=true allows one cheap model call to break a tie between close candidates. Never links by itself.',
    inputSchema: {
      type: 'object',
      properties: {
        saleId: S('Sale id'),
        useAi: B('Allow the AI tie-break (costs a little)'),
      },
      required: ['saleId'],
    },
    annotations: READ,
  },
  {
    name: 'link_unlinked_sale',
    scope: 'leads.write',
    description:
      'Link an unlinked sale to one of its candidate leads (or any lead found with search_leads). The lead becomes Won or gets a "mark Won" proposal, a repeat sale opens a new deal. Show the user the sale and the lead first and ask before linking.',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id'), leadId: S('Lead id') },
      required: ['saleId', 'leadId'],
    },
    annotations: WRITE,
  },
  {
    name: 'create_customer_for_sale',
    scope: 'leads.write',
    description:
      'None of the candidates is the customer: create a new lead for this sale (name / phone / city from the sale unless given) and link the sale to it. Ask the user first.',
    inputSchema: {
      type: 'object',
      properties: {
        saleId: S('Sale id'),
        name: S('Customer name (default: as written on the sale)'),
        phone: S('Customer phone (optional)'),
        city: S('City (optional)'),
      },
      required: ['saleId'],
    },
    annotations: WRITE,
  },
  {
    name: 'mark_sale_not_customer_sale',
    scope: 'leads.write',
    description:
      'Dismiss an unlinked sale as "not a customer sale" (stock transfer, sample, test entry): the sale is cancelled and leaves the list and the totals. Show the user the sale and ask first.',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id'), reason: S('Why (optional)') },
      required: ['saleId'],
    },
    annotations: DESTRUCTIVE,
  },
  {
    name: 'list_sale_link_proposals',
    scope: 'leads.read',
    description:
      'Owner / admin: link proposals (origin backfill = old sales and old sale-form entries) with their best lead, confidence band and reasons, plus counts per band.',
    inputSchema: {
      type: 'object',
      properties: {
        origin: S('live, backfill or group', {
          enum: ['live', 'backfill', 'group'],
        }),
        band: S('high, medium, low or none', { enum: [...BAND, 'none'] }),
        status: S('open (default), linked, dismissed, not_sale', {
          enum: ['open', 'linked', 'dismissed', 'not_sale'],
        }),
        limit: N('Max rows (default 50, max 200)'),
        offset: N('Skip rows'),
      },
    },
    annotations: READ,
  },
  {
    name: 'run_sale_link_backfill',
    scope: 'team.write',
    description:
      'Owner / admin: run the matcher over old unlinked sales and old entries of sale forms. dryRun=true (default) only counts by confidence band; dryRun=false writes proposals for approval. Never links anything by itself. No AI cost.',
    inputSchema: {
      type: 'object',
      properties: {
        dryRun: B('Only count (default true)'),
        formIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Only these forms (optional)',
        },
      },
    },
    annotations: WRITE,
  },
  {
    name: 'approve_sale_link_proposals',
    scope: 'team.write',
    description:
      'Owner / admin: approve link proposals by ids, or every open proposal of a band (e.g. band high, origin backfill). A sale is linked to its best lead; an old form entry is first imported as its sale. Leads become Won and customers are updated. Show the user the list and the count and ask before approving.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Proposal ids',
        },
        band: S('Approve every open proposal of this band', { enum: BAND }),
        origin: S('Only proposals of this origin', {
          enum: ['live', 'backfill', 'group'],
        }),
        leadOverrides: {
          type: 'object',
          description:
            'Proposal id → lead id to link instead of the best candidate',
        },
      },
    },
    annotations: WRITE,
  },
  {
    name: 'reject_sale_link_proposal',
    scope: 'team.write',
    description:
      'Owner / admin: decline one link proposal (the sale stays unlinked; an old entry is not imported).',
    inputSchema: {
      type: 'object',
      properties: { proposalId: S('Proposal id') },
      required: ['proposalId'],
    },
    annotations: WRITE,
  },
  {
    name: 'preview_lead_merge',
    scope: 'leads.read',
    description:
      'Before merging two leads of the same person: what would move from the merged lead to the survivor (rows per table: chats, form entries, sales, proformas, ad attributions, activities, notes, follow-ups, tasks, memory facts…).',
    inputSchema: {
      type: 'object',
      properties: {
        survivorLeadId: S('The lead that stays'),
        mergedLeadId: S('The lead that is merged into it and removed'),
      },
      required: ['survivorLeadId', 'mergedLeadId'],
    },
    annotations: READ,
  },
  {
    name: 'merge_leads',
    scope: 'leads.write',
    description:
      'Owner / admin / manager: merge two leads of the same person. Everything on the merged lead moves to the survivor and the merged lead is removed; an undo record is kept (undo_lead_merge). Run preview_lead_merge, show the user both leads and the counts, and ask first. Never merge on your own.',
    inputSchema: {
      type: 'object',
      properties: {
        survivorLeadId: S('The lead that stays'),
        mergedLeadId: S('The lead that is merged into it and removed'),
        reason: S('Why (optional)'),
      },
      required: ['survivorLeadId', 'mergedLeadId'],
    },
    annotations: DESTRUCTIVE,
  },
  {
    name: 'undo_lead_merge',
    scope: 'leads.write',
    description:
      'Owner / admin / manager: undo a lead merge (rows go back, the merged lead returns). Ask the user first.',
    inputSchema: {
      type: 'object',
      properties: {
        mergeId: S('Merge id from list_lead_merges or merge_leads'),
      },
      required: ['mergeId'],
    },
    annotations: WRITE,
  },
  {
    name: 'list_lead_merges',
    scope: 'leads.read',
    description:
      'Owner / admin / manager: recent lead merges (optionally for one lead) with how many rows moved and whether undone.',
    inputSchema: {
      type: 'object',
      properties: { leadId: S('Only merges of this lead (optional)') },
    },
    annotations: READ,
  },
  {
    name: 'get_sale_linking_settings',
    scope: 'leads.read',
    description:
      'Sale linking settings: autoLinkAt (link by itself at or above), suggestAt (likely match), autoLinkMargin, aiTieBreak, askInGroup, senderIsSalesperson.',
    inputSchema: { type: 'object', properties: {} },
    annotations: READ,
  },
  {
    name: 'update_sale_linking_settings',
    scope: 'team.write',
    description:
      'Owner / admin: change sale linking settings (only the given ones). Show the change and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        autoLinkAt: N(
          '0.6 to 0.99: link by itself at or above this confidence',
        ),
        suggestAt: N('0.2 to 0.95: show as a likely match at or above this'),
        autoLinkMargin: N(
          '0 to 0.5: the best must beat the second by this much',
        ),
        aiTieBreak: B('One cheap model call when two candidates are too close'),
        askInGroup: B('The group bot asks once for the customer when not sure'),
        senderIsSalesperson: B(
          'The group bot fills an empty salesperson question with the sender',
        ),
      },
    },
    annotations: WRITE,
  },
];
