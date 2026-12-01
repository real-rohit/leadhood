/**
 * Catalog + order in chat (Meta 360 WS6): WhatsApp catalog link per Cloud API number, product /
 * catalog messages, carts on leads and cart → draft proforma invoice.
 * Dispatched by McpCommerceExecutor (mcp-commerce.executor.ts). Same permissions as the app.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const ITEMS = {
  type: 'array',
  description: 'Cart lines [{productId (Leadhood product UUID), quantity, unit?}]. Name and price come from the Leadhood product.',
  items: { type: 'object' },
};

export const MCP_COMMERCE_TOOLS: McpToolDef[] = [
  tool(
    'get_whatsapp_commerce',
    'inbox.read',
    'WhatsApp catalog status: the org\'s Meta catalog id and every WhatsApp Cloud API number with connected (catalog linked to its WhatsApp Business Account), cartEnabled, catalogVisible, lastError and shopLink (a wa.me link that opens the number\'s catalog, for posts and bios). With conversationId it also says whether product messages can be sent in that chat now (available + reason).',
    obj({ conversationId: S('Chat UUID to check (optional)') }),
    READ,
  ),
  tool(
    'update_whatsapp_commerce',
    'meta.write',
    'Owner/admin: connect the org\'s Meta catalog to a WhatsApp Cloud API number (connect=true; also changes cartEnabled / catalogVisible when already connected) or take it off (connect=false). The catalog comes from the product catalog sync (update_meta_catalog). instanceId from get_whatsapp_commerce.',
    obj(
      {
        instanceId: S('WhatsApp number UUID (numbers[].instanceId)'),
        connect: B('true = connect / update, false = disconnect'),
        cartEnabled: B('Customers can add to cart and place an order (default on)'),
        catalogVisible: B('Catalog shows on the WhatsApp business profile (default on)'),
      },
      ['instanceId', 'connect'],
    ),
    WRITE,
  ),
  tool(
    'send_catalog_message',
    'inbox.write',
    'Send WhatsApp catalog products into a chat as the calling user: 1 productId = single-product message, 2-30 = multi-product message (grouped by category), catalog=true (no productIds) = "View catalog" message. The customer can add to cart and place an order, which comes back as a cart on the lead (list_lead_carts). Works only on a WhatsApp Cloud API number with the catalog connected and while the customer\'s 24-hour window is open; products must be in the Meta catalog (synced, with photo and price). For a plain caption + photos on any number use send_product_message.',
    obj(
      {
        conversationId: S('Chat UUID'),
        productIds: { type: 'array', description: 'Leadhood product UUIDs (1-30)', items: { type: 'string' } },
        catalog: B('Send the whole-catalog message instead of picked products'),
        body: S('Message text (max 1024 characters)'),
        header: S('Header of a multi-product message (max 60 characters)'),
        footer: S('Small footer line (max 60 characters)'),
      },
      ['conversationId'],
    ),
    WRITE,
  ),
  tool(
    'list_lead_carts',
    'leads.read',
    'Carts (orders from chat) of one lead, or the newest carts the caller may see. Each: items [{name, quantity, unitPrice, currency, productId}], total, note, source (whatsapp_order | manual), status (open | converted | cancelled), orderStatus (new, proforma_draft, waiting_approval, proforma_ready, proforma_sent, accepted, part_paid, paid, closed, cancelled) and its proforma {id, number, status, grandTotal, received}.',
    obj({ leadId: S('Only this lead'), status: S('open | converted | cancelled'), limit: N('Max 200') }),
    READ,
  ),
  tool('get_lead_cart', 'leads.read', 'One cart with its lines, order status and proforma invoice.', obj({ cartId: S('Cart UUID') }, ['cartId']), READ),
  tool(
    'create_lead_cart',
    'leads.write',
    'Make a cart on a lead by hand from Leadhood products (what the customer said they want), to turn into a proforma invoice later.',
    obj({ leadId: S('Lead UUID'), items: ITEMS, note: S('Note (size, finish, delivery city...)') }, ['leadId', 'items']),
    WRITE,
  ),
  tool(
    'update_lead_cart',
    'leads.write',
    'Change an open cart: send the whole items list to replace the lines, note to change the note, status=cancelled to drop it or status=open to reopen a cancelled one. A cart that already became a proforma invoice cannot be changed.',
    obj({ cartId: S('Cart UUID'), items: ITEMS, note: S('Note'), status: S('open | cancelled') }, ['cartId']),
    WRITE,
  ),
  tool(
    'convert_cart_to_proforma',
    'leads.write',
    'Make a DRAFT proforma invoice on the lead from a cart: buyer and terms from the lead and template, lines from the cart at Leadhood catalog rates. Nothing is sent. Next: get_proforma to check, generate_proforma (number + PDF, approval rules apply), send_proforma, then add_proforma_payment when money arrives (that also reports the Purchase to Meta for ad leads).',
    obj({ cartId: S('Cart UUID'), templateId: S('PI template UUID (default template if omitted)') }, ['cartId']),
    WRITE,
  ),
];
