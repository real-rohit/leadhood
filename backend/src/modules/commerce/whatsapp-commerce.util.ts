/**
 * Pure helpers for "catalog + order in chat" (Meta 360 WS6): the WhatsApp Cloud API payloads for
 * product / product-list / catalog messages, reading an inbound `order` message, and turning a cart
 * into proforma invoice lines. No database, no network.
 */
import type { LeadCartItem } from '../../core/database/schema/commerce.js';
import type { WhatsAppOrder, WhatsAppOrderLine } from '../../shared/events/commerce.event.js';

/** WhatsApp limits for interactive commerce messages. */
export const MAX_PRODUCTS_PER_MESSAGE = 30;
export const MAX_SECTIONS_PER_MESSAGE = 10;
const BODY_MAX = 1024;
const HEADER_MAX = 60;
const FOOTER_MAX = 60;
const SECTION_TITLE_MAX = 24;

const clip = (s: string | null | undefined, max: number) => String(s ?? '').trim().slice(0, max);

/** What one connected WhatsApp Cloud API number knows about its catalog (whatsapp_instances.metadata.commerce). */
export interface WhatsAppCommerceState {
  /** The Meta catalog linked to this number's WhatsApp Business Account. */
  catalogId: string | null;
  connected: boolean;
  /** Customers can add products to a cart and place an order. */
  cartEnabled: boolean;
  /** The catalog shows on the business profile. */
  catalogVisible: boolean;
  connectedAt: string | null;
  lastError: string | null;
}

export function readCommerceState(raw: unknown): WhatsAppCommerceState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<WhatsAppCommerceState>;
  return {
    catalogId: typeof r.catalogId === 'string' && r.catalogId ? r.catalogId : null,
    connected: r.connected === true,
    cartEnabled: r.cartEnabled !== false,
    catalogVisible: r.catalogVisible !== false,
    connectedAt: typeof r.connectedAt === 'string' ? r.connectedAt : null,
    lastError: typeof r.lastError === 'string' && r.lastError ? r.lastError : null,
  };
}

export interface ProductMessageInput {
  catalogId: string;
  /** Products to show; with sections, the section a product belongs to. */
  products: Array<{ retailerId: string; section?: string | null }>;
  body?: string | null;
  header?: string | null;
  footer?: string | null;
}

/**
 * The `interactive` object for one product (single-product message) or several (multi-product
 * message, at most 30 products in at most 10 sections). Throws a readable error when nothing can be sent.
 */
export function buildProductMessage(input: ProductMessageInput): Record<string, unknown> {
  const catalogId = clip(input.catalogId, 64);
  if (!catalogId) throw new Error('No Meta catalog is connected to this WhatsApp number');
  const seen = new Set<string>();
  const products = input.products.filter((p) => {
    const id = clip(p?.retailerId, 100);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (!products.length) throw new Error('Pick at least one product');
  if (products.length > MAX_PRODUCTS_PER_MESSAGE) {
    throw new Error(`WhatsApp shows at most ${MAX_PRODUCTS_PER_MESSAGE} products in one message`);
  }
  const body = clip(input.body, BODY_MAX);
  const footer = clip(input.footer, FOOTER_MAX);

  if (products.length === 1) {
    return {
      type: 'product',
      ...(body ? { body: { text: body } } : {}),
      ...(footer ? { footer: { text: footer } } : {}),
      action: { catalog_id: catalogId, product_retailer_id: clip(products[0].retailerId, 100) },
    };
  }

  // Sections in first-seen order; products past the 10th section go into the last one.
  const sections: Array<{ title: string; product_items: Array<{ product_retailer_id: string }> }> = [];
  const index = new Map<string, number>();
  for (const p of products) {
    const title = clip(p.section, SECTION_TITLE_MAX) || 'Products';
    let at = index.get(title);
    if (at === undefined) {
      if (sections.length < MAX_SECTIONS_PER_MESSAGE) {
        at = sections.length;
        sections.push({ title, product_items: [] });
        index.set(title, at);
      } else {
        at = sections.length - 1;
      }
    }
    sections[at].product_items.push({ product_retailer_id: clip(p.retailerId, 100) });
  }
  return {
    type: 'product_list',
    // Multi-product messages need a text header and a body.
    header: { type: 'text', text: clip(input.header, HEADER_MAX) || 'Our products' },
    body: { text: body || 'Tap a product to see its details.' },
    ...(footer ? { footer: { text: footer } } : {}),
    action: { catalog_id: catalogId, sections },
  };
}

/** The `interactive` object for a catalog message (a "View catalog" button that opens the whole catalog). */
export function buildCatalogMessage(input: {
  body?: string | null;
  footer?: string | null;
  /** Product whose photo is the message thumbnail. */
  thumbnailRetailerId?: string | null;
}): Record<string, unknown> {
  const footer = clip(input.footer, FOOTER_MAX);
  const thumb = clip(input.thumbnailRetailerId, 100);
  return {
    type: 'catalog_message',
    body: { text: clip(input.body, BODY_MAX) || 'See our full catalog here.' },
    ...(footer ? { footer: { text: footer } } : {}),
    action: {
      name: 'catalog_message',
      ...(thumb ? { parameters: { thumbnail_product_retailer_id: thumb } } : {}),
    },
  };
}

/** Cloud API inbound `order` message → the order (null when it is not a usable order). */
export function parseWhatsAppOrder(msg: any): WhatsAppOrder | null {
  if (!msg || msg.type !== 'order' || !msg.order || typeof msg.order !== 'object') return null;
  const raw = Array.isArray(msg.order.product_items) ? msg.order.product_items : [];
  const merged = new Map<string, WhatsAppOrderLine>();
  for (const it of raw) {
    const retailerId = clip(it?.product_retailer_id, 100);
    const quantity = Number(it?.quantity);
    if (!retailerId || !Number.isFinite(quantity) || quantity <= 0) continue;
    const price = Number(it?.item_price);
    const line: WhatsAppOrderLine = {
      retailerId,
      quantity,
      unitPrice: Number.isFinite(price) && price >= 0 ? price : null,
      currency: clip(it?.currency, 8).toUpperCase() || null,
    };
    const prev = merged.get(retailerId);
    if (prev) prev.quantity += quantity;
    else merged.set(retailerId, line);
  }
  if (!merged.size) return null;
  return {
    catalogId: clip(msg.order.catalog_id, 64) || null,
    text: clip(msg.order.text, 1000),
    items: [...merged.values()],
  };
}

export function orderTotal(items: Array<{ quantity: number; unitPrice: number | null }>): number {
  const sum = items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0);
  return Math.round(sum * 100) / 100;
}

/** One currency for the whole order, or null when lines disagree / carry none. */
export function orderCurrency(items: Array<{ currency: string | null }>): string | null {
  const set = new Set(items.map((i) => i.currency).filter((c): c is string => !!c));
  return set.size === 1 ? [...set][0] : null;
}

const money = (n: number, currency: string | null) => `${currency ? `${currency} ` : ''}${n.toFixed(2)}`;

/** Chat text for an order. With `names` (retailer id → product name) each line is listed. */
export function orderSummaryText(order: WhatsAppOrder, names?: Map<string, string>): string {
  const count = order.items.reduce((s, i) => s + i.quantity, 0);
  const currency = orderCurrency(order.items);
  const total = orderTotal(order.items);
  const lines = [`Order placed from the catalog: ${count} ${count === 1 ? 'item' : 'items'}`];
  if (names) {
    for (const i of order.items) {
      const name = names.get(i.retailerId) || 'Product';
      lines.push(`- ${i.quantity} x ${name}${i.unitPrice != null ? ` (${money(i.unitPrice, i.currency)} each)` : ''}`);
    }
  }
  if (total > 0) lines.push(`Total: ${money(total, currency)}`);
  if (order.text) lines.push(`Note: ${order.text}`);
  return lines.join('\n');
}

/** A pick the proforma service turns into one PI line. */
export interface CartProformaPick {
  productId: string | null;
  description: string;
  quantity: number;
  unit?: string;
  /** Used only when the product is no longer in the CRM (else the CRM catalog rate is taken). */
  rate: number | null;
}

/** Cart lines → PI picks: same product merged into one line, zero / broken quantities left out. */
export function cartToProformaPicks(items: LeadCartItem[]): CartProformaPick[] {
  const out = new Map<string, CartProformaPick>();
  for (const i of Array.isArray(items) ? items : []) {
    const quantity = Number(i?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    const key = i.productId || (i.retailerId ? `r:${i.retailerId}` : `n:${i.name}`);
    const prev = out.get(key);
    if (prev) {
      prev.quantity += quantity;
      continue;
    }
    out.set(key, {
      productId: i.productId || null,
      description: clip(i.name, 300) || 'Product',
      quantity,
      ...(i.unit ? { unit: clip(i.unit, 30) } : {}),
      rate: i.unitPrice != null && Number.isFinite(Number(i.unitPrice)) ? Number(i.unitPrice) : null,
    });
  }
  return [...out.values()];
}

/** Where an order stands, from its cart and the proforma invoice made from it. */
export type CartOrderStatus =
  | 'new'
  | 'cancelled'
  | 'proforma_draft'
  | 'waiting_approval'
  | 'proforma_ready'
  | 'proforma_sent'
  | 'accepted'
  | 'part_paid'
  | 'paid'
  | 'closed';

export function cartOrderStatus(
  cart: { status: string },
  pi?: { status: string; grandTotal: string | number | null; receivedTotal: string | number | null } | null,
): CartOrderStatus {
  if (cart.status === 'cancelled') return 'cancelled';
  if (!pi) return 'new';
  const total = Number(pi.grandTotal) || 0;
  const received = Number(pi.receivedTotal) || 0;
  if (['rejected', 'expired', 'cancelled'].includes(pi.status)) return 'closed';
  if (received > 0 && total > 0 && received >= total - 0.005) return 'paid';
  if (received > 0) return 'part_paid';
  switch (pi.status) {
    case 'draft':
      return 'proforma_draft';
    case 'pending_approval':
      return 'waiting_approval';
    case 'approved':
      return 'proforma_ready';
    case 'sent':
    case 'viewed':
      return 'proforma_sent';
    case 'accepted':
      return 'accepted';
    default:
      return 'proforma_draft';
  }
}

/** Link a business can put in posts and bios: opens the number's WhatsApp catalog. */
export function whatsappCatalogLink(phoneNumber: string | null | undefined): string | null {
  const digits = String(phoneNumber ?? '').replace(/\D/g, '');
  return digits ? `https://wa.me/c/${digits}` : null;
}
