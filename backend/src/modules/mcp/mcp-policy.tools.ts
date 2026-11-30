/**
 * Sales limits over MCP (chat brain v3 P3, modules/policy): discount limit, price floor, concession steps,
 * hand-over rule, promises not allowed, data not to share; a preview of what the AI would offer; history of
 * every change. Same rules as the REST API (policy.controller.ts): org from the connection, owner / admin
 * change, managers read. Dispatched by McpPolicyExecutor.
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

const SCOPE = {
  productId: S('Only for this product (id from search_products); optional'),
  productFamily: S(
    'Only for this product family = category slug or name (list_categories); optional',
  ),
  customerType: S(
    'Only for this customer type = segment slug (list_customer_types); optional',
  ),
};

const NEGOTIATION_FIELDS = {
  discountLimitPercent: N(
    'Most the AI may give by itself, % off list price (0-90). 0 = no discount',
    { minimum: 0, maximum: 90 },
  ),
  floorMinPrice: N(
    'Never quote below this price per unit (optional; null clears it)',
  ),
  floorMaxPercentBelowList: N(
    'Never more than this % below list price, whatever the limit says (optional; null clears it)',
  ),
  floorUnit: S('Unit of the floor price, e.g. "sq ft" (display only)'),
  steps: {
    type: 'array',
    items: { type: 'number', minimum: 0, maximum: 100 },
    description:
      "Concession steps: share of the limit (0-100) the AI may reach on the customer's 1st, 2nd, 3rd… ask; never going down; the last repeats. Default [0, 35, 65, 100] = nothing on the first ask, a third of the room on the second…",
  },
  fullLimitNeedsTrade: B(
    'Give the full limit only when the customer offers something in return (bigger quantity, quick confirmation, advance). Default true',
  ),
  pushesPastLimit: {
    type: 'integer',
    minimum: 1,
    maximum: 5,
    description:
      'Hand over to a person when the customer asks past the limit this many times (default 2)',
  },
  belowFloorAsk: B(
    'Hand over at once when the customer names a price below the floor (default true)',
  ),
};

export const MCP_POLICY_TOOLS: McpToolDef[] = [
  {
    name: 'get_sales_limits',
    scope: 'ai.read',
    description:
      "The business's sales limits for the new chat brain (v3): discount limit, price floor, concession steps, hand-over rule, promises not allowed, data not to share, each with where it comes from (policy = saved here, legacy = today's negotiation / pricing rules, default) and every saved policy with its version, author and time. Code computes every offer from these and blocks any reply below them. Owner, admin or manager.",
    inputSchema: { type: 'object', properties: { ...SCOPE } },
    annotations: READ,
  },
  {
    name: 'update_sales_limits',
    scope: 'ai.write',
    description:
      'Change the discount limit, price floor, concession steps and hand-over rule in one call (for the whole business, or one product / family / customer type). Only fields you pass change; each changed kind gets a new version with you as author. Owner or admin only. Show the owner the change and a preview_negotiation first, and save only after they agree.',
    inputSchema: {
      type: 'object',
      properties: {
        ...NEGOTIATION_FIELDS,
        ...SCOPE,
        note: S('Why it changed (kept with the version)'),
      },
    },
    annotations: WRITE,
  },
  {
    name: 'set_sales_policy',
    scope: 'ai.write',
    description:
      'Set one policy kind for one scope. kind + value: price_floor {minPrice, maxPercentBelowList, unit}; discount_limit {maxPercent}; concession_schedule {steps, fullLimitNeedsTrade}; handover_conditions {pushesPastLimit, belowFloorAsk}; promises_not_allowed {items: ["lifetime warranty", …]}; data_not_shared {items: ["owner\'s mobile number", …]}. A list replaces the whole list (read it first with get_sales_limits). Writes a new version. Owner or admin only; show the change first.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: S('Policy kind', {
          enum: [
            'price_floor',
            'discount_limit',
            'concession_schedule',
            'promises_not_allowed',
            'data_not_shared',
            'handover_conditions',
          ],
        }),
        value: {
          type: 'object',
          description: 'The value for that kind (see the description)',
        },
        ...SCOPE,
        note: S('Why it changed'),
      },
      required: ['kind', 'value'],
    },
    annotations: WRITE,
  },
  {
    name: 'switch_off_sales_policy',
    scope: 'ai.write',
    description:
      'Switch off a product / family / customer-type policy so the wider one applies again (the business-wide limit cannot be switched off, only changed). policyId from get_sales_limits. Owner or admin only; confirm with the owner first.',
    inputSchema: {
      type: 'object',
      properties: { policyId: S('Policy id') },
      required: ['policyId'],
    },
    annotations: WRITE,
  },
  {
    name: 'get_sales_policy_history',
    scope: 'ai.read',
    description:
      'Every version of one policy, newest first: value, who changed it (web / mcp / import), when and why. policyId from get_sales_limits.',
    inputSchema: {
      type: 'object',
      properties: {
        policyId: S('Policy id'),
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: ['policyId'],
    },
    annotations: READ,
  },
  {
    name: 'explain_sales_limit',
    scope: 'ai.read',
    description:
      'Which discount limit applies to one product (and optionally a customer type), and where it comes from: product > category (product family) > customer type > whole business, else legacy negotiation rules, else default. Returns the limit %, the lowest price that limit allows on the list price, the floor and the concession steps, each with its source. Uses the same resolver as the chat gate. Nothing is written. Owner, admin or manager.',
    inputSchema: {
      type: 'object',
      properties: {
        productId: S('Product id (search_products); its category is read from the product'),
        productFamily: S(
          'Category slug or name (list_categories), when you ask about a category without a product',
        ),
        customerType: S('Customer type = segment slug (list_customer_types); optional'),
      },
    },
    annotations: READ,
  },
  {
    name: 'preview_negotiation',
    scope: 'ai.read',
    description:
      'What the AI would offer, ask by ask ("customer asks 10% → AI holds; asks again → offers ₹193…"), for a list price, with the saved limits or with values you pass (not saved). Shows hold / offer / accept / hand_over and the reason for each step. Nothing is written.',
    inputSchema: {
      type: 'object',
      properties: {
        listPrice: N('List price per unit', { exclusiveMinimum: 0 }),
        asksPercent: {
          type: 'array',
          items: { type: 'number' },
          description:
            "The customer's asks in order, % off list (default 5, 10, 10, 20, 20)",
        },
        tradeOffered: B('The customer offers something in return on every ask'),
        ...NEGOTIATION_FIELDS,
      },
      required: ['listPrice'],
    },
    annotations: READ,
  },
  {
    name: 'import_sales_limits',
    scope: 'ai.write',
    description:
      "Copy today's negotiation rules (max discount) and pricing-rule floors into the sales limits as version 1 (author: import). Skips anything already saved; the old rules stay as they are. Owner or admin only.",
    inputSchema: { type: 'object', properties: {} },
    annotations: WRITE,
  },
];
