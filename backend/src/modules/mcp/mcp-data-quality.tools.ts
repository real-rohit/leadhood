/**
 * Data health over MCP (package S4): every check and every fix of the data health page, the controlled
 * lists (city, customer type, lead source) and their resolver, structured proposals from free text, and
 * the settings. Same rules as the REST API (data-quality.controller.ts): org from the connection, owner /
 * admin only (checked in the services). Dispatched by McpDataQualityExecutor.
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

export const DQ_CHECK_NAMES = [
  'duplicate_phone',
  'likely_duplicate_name_city',
  'no_phone',
  'city_not_normalised',
  'source_not_normalised',
  'sale_unlinked',
  'sale_no_value',
  'stage_without_activity',
  'name_not_a_name',
  'form_entry_deleted_lead',
];
const LIST = S('Which list: city, customer_type or lead_source', {
  enum: ['city', 'customer_type', 'lead_source'],
});
const ANY_LIST = S(
  'List key: city, customer_type, lead_source, or another list such as lost_reason',
);

export const MCP_DATA_QUALITY_TOOLS: McpToolDef[] = [
  {
    name: 'get_data_health',
    scope: 'leads.read',
    description:
      'Data health of the organization (owner / admin): total leads and, per check, how many rows need fixing and which fix each offers. Checks: duplicate_phone (same phone, different chats), likely_duplicate_name_city, no_phone, city_not_normalised, source_not_normalised, sale_unlinked, sale_no_value, stage_without_activity, form_entry_deleted_lead, name_not_a_name (the lead name is an email, a phone or a link; templates greet such a lead without a name). Also says whether merging duplicates is available yet.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'list_data_health_rows',
    scope: 'leads.read',
    description:
      'The rows of one data health check (leads, duplicate groups, sales or form entries) with what is needed to fix them.',
    inputSchema: {
      type: 'object',
      properties: {
        check: S('Check name', { enum: DQ_CHECK_NAMES }),
        limit: N('Rows (default 50, max 200)'),
        offset: N('Skip this many rows'),
      },
      required: ['check'],
    },
    annotations: READ,
  },
  {
    name: 'get_phone_variant_report',
    scope: 'leads.read',
    description:
      'Counts of stored lead phones the old phone matchers treated differently (8-9 digit numbers, platform ids, letters, foreign 10-digit numbers with +).',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'fix_stage_change_activity',
    scope: 'leads.write',
    description:
      'Write the missing stage-change activity for a lead whose stage moved without one (check stage_without_activity). Show the user the lead first and ask before you write.',
    inputSchema: {
      type: 'object',
      properties: { leadId: S('Lead id') },
      required: ['leadId'],
    },
    annotations: WRITE,
  },
  {
    name: 'relink_form_entry',
    scope: 'leads.write',
    description:
      'Point a form entry whose lead was deleted at the live lead with the same phone, or at the lead you give (check form_entry_deleted_lead). Show the user the entry and the lead and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        submissionId: S('Form entry id'),
        leadId: S(
          'Lead to link (optional; default the live lead with the same phone)',
        ),
      },
      required: ['submissionId'],
    },
    annotations: WRITE,
  },
  {
    name: 'merge_duplicate_leads',
    scope: 'leads.write',
    description:
      'Merge duplicate leads into the one to keep (chats, entries, sales and attributions move to it). Uses the lead merge of the sale-linking package; until that is available it answers that merging is not available yet. Show the user both leads and ask before you merge.',
    inputSchema: {
      type: 'object',
      properties: {
        keepLeadId: S('Lead to keep'),
        mergeLeadIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Leads to merge into it',
        },
      },
      required: ['keepLeadId', 'mergeLeadIds'],
    },
    annotations: DESTRUCTIVE,
  },
  {
    name: 'get_value_list',
    scope: 'leads.read',
    description:
      'Items of a controlled list (key, label, spelling variants, state / country, active / proposed / retired, how many leads have it).',
    inputSchema: {
      type: 'object',
      properties: { kind: ANY_LIST },
      required: ['kind'],
    },
    annotations: READ,
  },
  {
    name: 'save_value_list_item',
    scope: 'team.write',
    description:
      'Add or edit an item of a controlled list (owner / admin): label, spelling variants, state / region and two-letter country. Show the user the item and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: ANY_LIST,
        key: S('Item key (optional; made from the label)'),
        label: S('Proper name'),
        aliases: {
          type: 'array',
          items: { type: 'string' },
          description: 'Other spellings',
        },
        region: S('State / province (optional)'),
        country: S('Two-letter country code (optional)'),
      },
      required: ['kind', 'label'],
    },
    annotations: WRITE,
  },
  {
    name: 'set_value_list_item_status',
    scope: 'team.write',
    description:
      'Accept a proposed list item (active) or retire one (owner / admin). Ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: ANY_LIST,
        key: S('Item key'),
        status: S('active or retired', { enum: ['active', 'retired'] }),
      },
      required: ['kind', 'key', 'status'],
    },
    annotations: WRITE,
  },
  {
    name: 'propose_value_list_from_data',
    scope: 'team.write',
    description:
      "Group the organization's own typed values of a list by spelling and show which are not on the list yet. With apply=true they are added as proposed items for a person to accept (nothing else changes). Show the user the groups before apply.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: LIST,
        apply: B('Add the new groups as proposed items'),
        minCount: N('Only groups with at least this many leads (default 3)'),
      },
      required: ['kind'],
    },
    annotations: WRITE,
  },
  {
    name: 'normalise_lead_values',
    scope: 'team.write',
    description:
      "Map every lead's typed value of a list to the list (code first, one cheap AI call for leftovers when apply and useModel). Default is a dry run with counts only. apply=true writes the normalised values beside the lead (never the lead's own fields) and never overwrites a value a person set. Show the dry run and ask before apply; apply with useModel costs a little AI.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: LIST,
        apply: B('Write the values (default false = dry run)'),
        useModel: B('Allow the AI for leftovers (default true when applying)'),
        leadIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Only these leads (optional)',
        },
      },
      required: ['kind'],
    },
    annotations: WRITE,
  },
  {
    name: 'get_normalised_breakdown',
    scope: 'leads.read',
    description:
      'Report: leads per normalised value of a list, with how many were said, inferred or confirmed.',
    inputSchema: {
      type: 'object',
      properties: { kind: ANY_LIST },
      required: ['kind'],
    },
    annotations: READ,
  },
  {
    name: 'get_lead_normalised_values',
    scope: 'leads.read',
    description:
      "A lead's normalised values (city, customer type, lead source …) with the raw text and standing.",
    inputSchema: {
      type: 'object',
      properties: { leadId: S('Lead id') },
      required: ['leadId'],
    },
    annotations: READ,
  },
  {
    name: 'set_lead_normalised_value',
    scope: 'leads.write',
    description:
      "Set a lead's value of a list by hand (standing confirmed): an item key, or other with the text. Ask first.",
    inputSchema: {
      type: 'object',
      properties: {
        leadId: S('Lead id'),
        kind: ANY_LIST,
        itemKey: S('Item key (other = not on the list)'),
        otherText: S('The value when itemKey is other'),
      },
      required: ['leadId', 'kind'],
    },
    annotations: WRITE,
  },
  {
    name: 'list_structured_proposals',
    scope: 'leads.read',
    description:
      'Items found in free text (lead notes, call summaries, messages and voice notes in WhatsApp groups without a group action, bill photos) that look like a sale, payment, dispatch, visit or complaint, waiting for a person.',
    inputSchema: {
      type: 'object',
      properties: {
        status: S('pending (default), confirmed, rejected', {
          enum: ['pending', 'confirmed', 'rejected', 'failed'],
        }),
        kind: S('Only this kind', {
          enum: ['sale', 'payment', 'dispatch', 'visit', 'complaint'],
        }),
        limit: N('Rows (default 50)'),
        offset: N('Skip this many'),
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'run_structuring_job',
    scope: 'team.write',
    description:
      'Run the structuring job now. Default is a dry run with counts (callModel=true lets the dry run ask the AI so the counts show what would be proposed; that costs a little AI). apply=true stores the proposals for people to confirm; nothing is ever applied by the job. Ask before callModel or apply.',
    inputSchema: {
      type: 'object',
      properties: {
        apply: B('Store the proposals'),
        callModel: B('Dry run asks the AI too'),
      },
      required: [],
    },
    annotations: WRITE,
  },
  {
    name: 'confirm_structured_proposal',
    scope: 'leads.write',
    description:
      'Confirm a proposal (with edits): a sale is added to the sales ledger for the lead; a dispatch or payment with saleId sets that sale dispatched or paid; anything else becomes a note on the lead. Show the user the proposal and what will be written, and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        id: S('Proposal id'),
        leadId: S('Lead it belongs to (change it if the match is wrong)'),
        amount: N('Amount (optional)'),
        customerName: S('Customer name (optional)'),
        saleId: S('Sale to mark dispatched / paid (dispatch or payment)'),
        note: S('Note text instead of the summary (optional)'),
      },
      required: ['id'],
    },
    annotations: WRITE,
  },
  {
    name: 'reject_structured_proposal',
    scope: 'leads.write',
    description: 'Reject a proposal (nothing is written). Ask first.',
    inputSchema: {
      type: 'object',
      properties: { id: S('Proposal id') },
      required: ['id'],
    },
    annotations: WRITE,
  },
  {
    name: 'list_data_health_runs',
    scope: 'leads.read',
    description: 'Last resolver and structuring runs with counts and AI spend.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'get_data_health_settings',
    scope: 'leads.read',
    description:
      'Data health settings: nightly structuring job (off by default), look-back days, most texts per run, which sources it reads, photos of bills, AI for list leftovers, nightly resolver.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_data_health_settings',
    scope: 'team.write',
    description:
      'Change data health settings (owner / admin). Only the fields you send change. Show the user the change and ask first; switching on the job or photos costs AI.',
    inputSchema: {
      type: 'object',
      properties: {
        structuringJob: B('Nightly structuring job on'),
        structuringLookbackDays: N('Days back (1-30)'),
        structuringMaxItems: N('Most texts per run (10-2000)'),
        structuringSources: {
          type: 'object',
          description:
            'Sources: leadNotes, callSummaries, groupMessages, voiceNotes, photos (booleans)',
          properties: {
            leadNotes: B('Lead notes'),
            callSummaries: B('Call summaries'),
            groupMessages: B('Group messages'),
            voiceNotes: B('Voice notes'),
            photos: B('Photos of bills'),
          },
        },
        resolverUseModel: B('AI for list leftovers'),
        resolverNightly: B('Nightly resolver for new leads'),
      },
      required: [],
    },
    annotations: WRITE,
  },
];
