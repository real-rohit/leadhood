/**
 * Teach product search over MCP (dispatched by McpSearchFeedbackExecutor; chat brain v3, package D5).
 * Same service and permissions as the feedback buttons in the inbox and the Search corrections page.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const IDS = (description: string) => ({
  type: 'array',
  items: { type: 'string' },
  description,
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

export const MCP_SEARCH_FEEDBACK_TOOLS: McpToolDef[] = [
  {
    name: 'get_product_search_feedback',
    scope: 'products.read',
    description:
      'For one chat: every AI reply that came from a product search (engine v2), with what the customer asked for, the answer type, the lots shown (name, photo) and any feedback already given (right / wrong with the right lot / we do not have this / not a product request, who gave it). Use the searchId with give_product_search_feedback. Only while engine v2 and search teaching are on; agents see only their own chats.',
    inputSchema: obj({ conversationId: S('The chat (conversation id)') }, [
      'conversationId',
    ]),
    annotations: READ,
  },
  {
    name: 'give_product_search_feedback',
    scope: 'products.write',
    description:
      'Tell product search whether a suggestion was right. verdict: right (the shown lot was right; correctProductId = which shown lot, default the first) | wrong (it is another lot: correctProductId required, from search_products) | not_have (the business does not have what was asked: makes a not-stocked draft) | not_request (the customer was not asking for a product). What it changes: request ↔ lot pairs for ranking, an alias draft when the customer used a name, a not-stocked draft, an optional card fix (attributeFix { productId, key, value }) for the truth-card review queue, and a test case. From the owner / admin (setting) it applies at once; from others it waits in the corrections queue. SHOW the person what you will send first. Undo with undo_product_search_feedback.',
    inputSchema: obj(
      {
        searchId: S('From get_product_search_feedback'),
        verdict: S('right | wrong | not_have | not_request', {
          enum: ['right', 'wrong', 'not_have', 'not_request'],
        }),
        correctProductId: S(
          'wrong: the right product id; right: which shown lot',
        ),
        wrongProductIds: IDS(
          'wrong / not_have: which shown lots were wrong (default all shown except the right one)',
        ),
        note: S('Optional note'),
        attributeFix: {
          type: 'object',
          description:
            'Optional: a wrong value on a card ({ productId, key, value })',
          properties: {
            productId: S('Product id'),
            key: S('Attribute key'),
            value: S('The right value'),
          },
        },
      },
      ['searchId', 'verdict'],
    ),
    annotations: WRITE,
  },
  {
    name: 'undo_product_search_feedback',
    scope: 'products.write',
    description:
      'Undo feedback you gave (within the undo time; the owner or an admin any time). Takes back its pairs, drafts and test case.',
    inputSchema: obj({ feedbackId: S('Feedback id') }, ['feedbackId']),
    annotations: WRITE,
  },
  {
    name: 'list_product_search_corrections',
    scope: 'products.read',
    description:
      'The search corrections queue: proposals from feedback, from automatic signals (a team member sent another product right after the AI, the customer said "not this" or asked again, a shown lot led to a visit / proforma / sale, with counts) and from owner teaching. Each has kind (pair | alias | not_stocked | truth_value | miss | evidence), status (pending | approved | rejected | undone), the chat context, the products, and for approved ones "what changed because of this" (searches the correction step changed since). Owner, admin and manager.',
    inputSchema: obj({
      status: S('pending | approved | rejected | undone', {
        enum: ['pending', 'approved', 'rejected', 'undone'],
      }),
      kind: S('pair | alias | not_stocked | truth_value | miss | evidence', {
        enum: [
          'pair',
          'alias',
          'not_stocked',
          'truth_value',
          'miss',
          'evidence',
        ],
      }),
      origin: S('feedback | signal | teach', {
        enum: ['feedback', 'signal', 'teach'],
      }),
      limit: N('Max rows (default 30, max 100)'),
      offset: N('Skip rows'),
    }),
    annotations: READ,
  },
  {
    name: 'decide_product_search_correction',
    scope: 'products.write',
    description:
      'Approve or reject search corrections (owner / admin, a person must approve: AI confirms do not count). id for one (optional edit: correctProductId for another right lot, alias / name for other words, value for another card value) or ids for many at once. Approving activates its pairs, approves its catalog-knowledge draft or confirms its card value, and adds a permanent test case. SHOW the person the list first. confirm: true required.',
    inputSchema: obj(
      {
        id: S('One proposal'),
        ids: IDS('Several proposals (bulk)'),
        decision: S('approve | reject', { enum: ['approve', 'reject'] }),
        note: S('Optional note'),
        edit: {
          type: 'object',
          description: 'Approve with a change',
          properties: {
            correctProductId: S('Another right lot'),
            alias: S('Other alias words'),
            name: S('Other not-stocked name'),
            value: S('Another card value'),
          },
        },
        confirm: B('true after the person agreed'),
      },
      ['decision'],
    ),
    annotations: WRITE,
  },
  {
    name: 'teach_product_search',
    scope: 'products.write',
    description:
      'Teach product search in words. mode show: "when someone asks <request>, show <products>" (request ↔ lot pairs); mode means: "<request> means these lots" (also an alias draft). Same approvals as feedback: from the owner / admin it applies at once, from managers it waits in the corrections queue. Product ids from search_products. SHOW the person first.',
    inputSchema: obj(
      {
        mode: S('show | means', { enum: ['show', 'means'] }),
        request: S('What the customer asks for, in their words'),
        productIds: IDS('Up to 5 product ids'),
        note: S('Optional note'),
      },
      ['mode', 'request', 'productIds'],
    ),
    annotations: WRITE,
  },
  {
    name: 'get_product_search_learning',
    scope: 'products.read',
    description:
      'What product search learned: feedback counts by verdict, proposals pending / approved / rejected (pending by kind), active right / wrong pairs, how many searches the correction step changed, new test cases, and the list of approved items of the period (default 7 days, the weekly summary).',
    inputSchema: obj({ days: N('Period in days (default 7, max 90)') }),
    annotations: READ,
  },
  {
    name: 'get_product_search_feedback_settings',
    scope: 'products.read',
    description:
      'Search teaching settings: enabled (needs engine v2 on), whoMayGive (everyone | managers | owner_admin), autoApplyRoles (feedback from these roles applies without approval; default owner, admin), useCorrections (approved pairs change results), autoSignals (propose corrections from the chat and outcomes), undoSeconds; plus what you may do.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_product_search_feedback_settings',
    scope: 'products.write',
    description:
      'Change search teaching settings (owner / admin; only the fields you send change). SHOW the person the change first. confirm: true required.',
    inputSchema: obj({
      enabled: B('Buttons, recording and the correction step'),
      whoMayGive: S('everyone | managers | owner_admin', {
        enum: ['everyone', 'managers', 'owner_admin'],
      }),
      autoApplyRoles: IDS(
        'Roles whose feedback applies at once: owner, admin, manager, agent',
      ),
      useCorrections: B('Approved pairs change search results'),
      autoSignals: B('Propose corrections automatically'),
      undoSeconds: N('Undo time, 10 to 3600 seconds'),
      confirm: B('true after the person agreed'),
    }),
    annotations: WRITE,
  },
];
