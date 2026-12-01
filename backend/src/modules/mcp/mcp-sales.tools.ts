/**
 * Sales ledger over MCP (package S1): list, totals, one sale, a lead's / customer's sales, add / edit /
 * cancel, link to a lead, confirm or dismiss "mark Won", settings, which forms record a sale. Same
 * rules as the REST API (sales.controller.ts): org from the connection, visibility = the lead list's
 * rule, settings and form mappings owner / admin. Dispatched by McpSalesExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'number',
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

const STATUS = ['booked', 'dispatched', 'paid', 'cancelled'];
const SOURCE = ['form_entry', 'proforma', 'trade_deal', 'manual', 'import'];

const FILTERS = {
  from: S('From sale date YYYY-MM-DD (optional)'),
  to: S('To sale date YYYY-MM-DD (optional)'),
  status: S('Only this status (default: all but cancelled)', { enum: STATUS }),
  source: S('Only sales from this source', { enum: SOURCE }),
  link: S('linked = has a lead, unlinked = waits to be linked', {
    enum: ['linked', 'unlinked'],
  }),
  salespersonId: S('Only this salesperson (member id)'),
  customerId: S('Only this customer id'),
  leadId: S('Only this lead id'),
  family: S('Only this product family'),
  leadSource: S('Only leads from this source (meta_ad, whatsapp, indiamart…)'),
  winState: S('proposed = waiting for a person to mark the lead Won', {
    enum: ['none', 'proposed', 'applied', 'dismissed'],
  }),
  valueStanding: S(
    'exact / estimated / missing value, or to_confirm = estimated or missing',
    { enum: ['exact', 'estimated', 'missing', 'to_confirm'] },
  ),
  q: S('Search customer, phone, lead, item or note'),
};

const ITEM = {
  type: 'object',
  properties: {
    productId: S('Catalog product id (optional)'),
    name: S('Product or lot name'),
    lotRef: S('Lot / block / batch reference'),
    family: S('Product family (category)'),
    quantity: N('Quantity'),
    unit: S('Unit, e.g. sqft, pcs, kg'),
    rate: N('Rate per unit'),
    amount: N('Line amount (else quantity × rate)'),
  },
};

const SALE_FIELDS = {
  leadId: S('Lead id (leave out for an unlinked sale)'),
  saleDate: S('Sale date YYYY-MM-DD (default today)'),
  value: N('Sale value (else the sum of the items)'),
  valueEstimated: {
    type: 'boolean',
    description: 'The value is an estimate, not the agreed amount',
  },
  currency: S('Three-letter code, default the org currency'),
  items: { type: 'array', items: ITEM, description: 'What was sold' },
  salespersonId: S('Member id of the salesperson'),
  status: S('booked, dispatched, paid or cancelled', { enum: STATUS }),
  customerName: S('Customer name as written (for a sale without a lead)'),
  customerPhone: S('Customer phone (for a sale without a lead)'),
  city: S('City'),
  notes: S('Notes'),
};

export const MCP_SALES_TOOLS: McpToolDef[] = [
  {
    name: 'list_sales',
    scope: 'leads.read',
    description:
      'Sales from the sales ledger (one row per sale), newest first, with totals: total value, how many have no value, how many are unlinked (no lead yet). Each sale has value, valueStanding (exact / estimated / missing), items, salesperson, status (booked / dispatched / paid / cancelled), source (form_entry / proforma / trade_deal / manual / import) and winState (proposed = a person should confirm "mark Won"). Members see the sales of the leads they can see.',
    inputSchema: {
      type: 'object',
      properties: {
        ...FILTERS,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Max rows (default 50)',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'Skip rows (paging)',
        },
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'get_sales_totals',
    scope: 'leads.read',
    description:
      'Sales totals grouped by period (day / week / month), salesperson, customer, product family or lead source: count, value, paid, and how many have a missing or estimated value. Same filters as list_sales.',
    inputSchema: {
      type: 'object',
      properties: {
        groupBy: S('What to group by', {
          enum: ['period', 'salesperson', 'customer', 'family', 'leadSource'],
        }),
        period: S('For groupBy period', { enum: ['day', 'week', 'month'] }),
        ...FILTERS,
      },
      required: ['groupBy'],
    },
    annotations: READ,
  },
  {
    name: 'get_sale',
    scope: 'leads.read',
    description:
      'One sale with its lead and its source record (the proforma, trade deal or form entry it came from).',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id') },
      required: ['saleId'],
    },
    annotations: READ,
  },
  {
    name: 'get_lead_sales',
    scope: 'leads.read',
    description: "A lead's sales (this deal), newest first, with totals.",
    inputSchema: {
      type: 'object',
      properties: { leadId: S('Lead id') },
      required: ['leadId'],
    },
    annotations: READ,
  },
  {
    name: 'get_customer_sales',
    scope: 'leads.read',
    description:
      "A customer's sales over all their deals, newest first, with totals.",
    inputSchema: {
      type: 'object',
      properties: { customerId: S('Customer id') },
      required: ['customerId'],
    },
    annotations: READ,
  },
  {
    name: 'record_sale',
    scope: 'leads.write',
    description:
      'Add a sale by hand. With a lead: the lead gets a "mark Won" proposal (or is marked Won when the owner turned on auto-Won), a repeat sale on an already-won deal opens a new deal on the same customer, and the lead value follows the sales. Without a lead the sale is kept as unlinked. Show the user the sale (customer, items, value, date) and ask before you save.',
    inputSchema: { type: 'object', properties: SALE_FIELDS, required: [] },
    annotations: WRITE,
  },
  {
    name: 'update_sale',
    scope: 'leads.write',
    description:
      'Change a sale. Only the fields given change; changed fields are kept when the source record syncs again. Show the user the current and new values and ask first.',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id'), ...SALE_FIELDS },
      required: ['saleId'],
    },
    annotations: WRITE,
  },
  {
    name: 'cancel_sale',
    scope: 'leads.write',
    description:
      'Cancel a sale (kept, no longer counted). Show the user the sale and ask first.',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id'), reason: S('Why (optional)') },
      required: ['saleId'],
    },
    annotations: { ...WRITE, destructiveHint: true },
  },
  {
    name: 'link_sale_to_lead',
    scope: 'leads.write',
    description:
      'Link an unlinked sale (or move a sale) to a lead. Find the lead with search_leads first, show the user the sale and the lead, and ask before linking.',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id'), leadId: S('Lead id') },
      required: ['saleId', 'leadId'],
    },
    annotations: WRITE,
  },
  {
    name: 'confirm_sale_won',
    scope: 'leads.write',
    description:
      'Confirm the "mark Won" proposal of a sale: the lead moves to Won, the customer and purchase history are updated. Ask the user first.',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id') },
      required: ['saleId'],
    },
    annotations: WRITE,
  },
  {
    name: 'dismiss_sale_won',
    scope: 'leads.write',
    description:
      'Dismiss the "mark Won" proposal of a sale (the lead stays where it is). Ask the user first.',
    inputSchema: {
      type: 'object',
      properties: { saleId: S('Sale id') },
      required: ['saleId'],
    },
    annotations: WRITE,
  },
  {
    name: 'get_sales_settings',
    scope: 'leads.read',
    description:
      'Sales ledger settings: moduleOn (off by default), autoMarkWon (a linked sale marks the lead Won by itself; off = a person confirms), repeatSaleGapDays (a sale this many days after the last one on a won deal opens a new deal; default 30), defaultCurrency, wonNoticeOn (tell the owner when a sale marks a lead Won or proposes it; default on), wonNoticeTo (owner | owner_admins), wonNoticeChannel (inapp | inapp_whatsapp = also WhatsApp from the default notifier number when one is set). Sales within 10 minutes go out as one message; each sale is told once.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_sales_settings',
    scope: 'team.write',
    description:
      'Change sales ledger settings (owner / admin). Only the fields given change. Show the user the current and new values and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        moduleOn: {
          type: 'boolean',
          description: 'Turn the sales ledger on or off',
        },
        autoMarkWon: {
          type: 'boolean',
          description: 'A linked sale marks the lead Won by itself',
        },
        repeatSaleGapDays: {
          type: 'integer',
          minimum: 1,
          maximum: 365,
          description: 'Days between sales that make a repeat sale',
        },
        defaultCurrency: S('Three-letter currency code'),
        wonNoticeOn: {
          type: 'boolean',
          description:
            'Tell the owner when a sale marks a lead Won (or waits for Confirm Won)',
        },
        wonNoticeTo: {
          type: 'string',
          enum: ['owner', 'owner_admins'],
          description: 'Who gets the Won notice',
        },
        wonNoticeChannel: {
          type: 'string',
          enum: ['inapp', 'inapp_whatsapp'],
          description:
            'In-app only, or in-app plus WhatsApp from the default notifier number',
        },
      },
      required: [],
    },
    annotations: WRITE,
  },
  {
    name: 'list_sale_forms',
    scope: 'leads.read',
    description:
      'Forms of the organization: whether each "records a sale", its sale mapping (which question holds customerName, phone, product, lotRef, family, quantity, unit, rate, amount, date, salesperson, city, notes; status for new entries) and its questions (key, label).',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_sale_form_mapping',
    scope: 'team.write',
    description:
      'Mark a form as "records a sale" (or not) and set which question holds each part of the sale (owner / admin). Mapping values are question keys from list_sale_forms. New entries of the form then become sales. Show the user the mapping and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        formId: S('Form id'),
        recordsSale: {
          type: 'boolean',
          description: 'Entries of this form are sales',
        },
        mapping: {
          type: 'object',
          description:
            'Question keys: customerName, phone, product, lotRef, family, quantity, unit, rate, amount, date, salesperson, city, notes; fixedUnit (text); status (booked / dispatched / paid)',
        },
      },
      required: ['formId'],
    },
    annotations: WRITE,
  },
];
