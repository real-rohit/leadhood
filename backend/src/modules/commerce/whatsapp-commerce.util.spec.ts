import {
  buildCatalogMessage,
  buildProductMessage,
  cartOrderStatus,
  cartToProformaPicks,
  orderCurrency,
  orderSummaryText,
  orderTotal,
  parseWhatsAppOrder,
  readCommerceState,
  whatsappCatalogLink,
} from './whatsapp-commerce.util.js';
import { MetaCloudMessageNormalizer } from '../evolution/normalization/meta-cloud-message.normalizer.js';
import { catalogCurrency, catalogItem, productSetPayload, readCatalogState } from '../meta-ads/meta-catalog.service.js';
import {
  executeSendCatalogProducts,
  parseSendCatalogProductsArgs,
} from '../ai/services/orchestration-v2/tool-handlers/send-catalog-products.handler.js';

const orderMessage = {
  from: '919876543210',
  id: 'wamid.ORDER1',
  timestamp: '1760500000',
  type: 'order',
  order: {
    catalog_id: '1234567890',
    text: 'Deliver to Jaipur',
    product_items: [
      { product_retailer_id: 'p-1', quantity: 2, item_price: 120.5, currency: 'INR' },
      { product_retailer_id: 'p-2', quantity: '1', item_price: '300', currency: 'inr' },
      { product_retailer_id: 'p-1', quantity: 1, item_price: 120.5, currency: 'INR' },
      { product_retailer_id: '', quantity: 5 },
      { product_retailer_id: 'p-3', quantity: 0 },
    ],
  },
};

describe('WhatsApp product / catalog message payloads', () => {
  it('builds a single-product message for one product', () => {
    expect(buildProductMessage({ catalogId: 'cat1', products: [{ retailerId: 'p-1' }], body: ' Have a look ' })).toEqual({
      type: 'product',
      body: { text: 'Have a look' },
      action: { catalog_id: 'cat1', product_retailer_id: 'p-1' },
    });
  });

  it('builds a multi-product message grouped by section, with the header and body WhatsApp requires', () => {
    const msg: any = buildProductMessage({
      catalogId: 'cat1',
      products: [
        { retailerId: 'a', section: 'Marble' },
        { retailerId: 'b', section: 'Granite' },
        { retailerId: 'c', section: 'Marble' },
        { retailerId: 'a', section: 'Marble' },
        { retailerId: 'd' },
      ],
    });
    expect(msg.type).toBe('product_list');
    expect(msg.header).toEqual({ type: 'text', text: 'Our products' });
    expect(msg.body.text).toBeTruthy();
    expect(msg.action).toEqual({
      catalog_id: 'cat1',
      sections: [
        { title: 'Marble', product_items: [{ product_retailer_id: 'a' }, { product_retailer_id: 'c' }] },
        { title: 'Granite', product_items: [{ product_retailer_id: 'b' }] },
        { title: 'Products', product_items: [{ product_retailer_id: 'd' }] },
      ],
    });
  });

  it('keeps to 10 sections and refuses more than 30 products, no catalog or no product', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ retailerId: `p${i}`, section: `S${i}` }));
    const msg: any = buildProductMessage({ catalogId: 'c', products: many });
    expect(msg.action.sections).toHaveLength(10);
    expect(msg.action.sections[9].product_items).toHaveLength(5);
    expect(() => buildProductMessage({ catalogId: 'c', products: Array.from({ length: 31 }, (_, i) => ({ retailerId: `p${i}` })) })).toThrow(/at most 30/);
    expect(() => buildProductMessage({ catalogId: '', products: [{ retailerId: 'a' }] })).toThrow(/catalog/i);
    expect(() => buildProductMessage({ catalogId: 'c', products: [] })).toThrow(/at least one/);
  });

  it('builds a catalog message with an optional thumbnail product', () => {
    expect(buildCatalogMessage({ body: 'Our catalog', thumbnailRetailerId: 'p-1' })).toEqual({
      type: 'catalog_message',
      body: { text: 'Our catalog' },
      action: { name: 'catalog_message', parameters: { thumbnail_product_retailer_id: 'p-1' } },
    });
    expect((buildCatalogMessage({}) as any).action).toEqual({ name: 'catalog_message' });
  });

  it('reads the saved commerce state with safe defaults', () => {
    expect(readCommerceState(null)).toEqual({ catalogId: null, connected: false, cartEnabled: true, catalogVisible: true, connectedAt: null, lastError: null });
    expect(readCommerceState({ catalogId: 'c1', connected: true, cartEnabled: false })).toMatchObject({ catalogId: 'c1', connected: true, cartEnabled: false });
    expect(whatsappCatalogLink('+91 98765 43210')).toBe('https://wa.me/c/919876543210');
    expect(whatsappCatalogLink(null)).toBeNull();
  });
});

describe('WhatsApp order messages', () => {
  it('parses an order: same product merged, broken lines dropped, currency upper-cased', () => {
    const order = parseWhatsAppOrder(orderMessage)!;
    expect(order.catalogId).toBe('1234567890');
    expect(order.text).toBe('Deliver to Jaipur');
    expect(order.items).toEqual([
      { retailerId: 'p-1', quantity: 3, unitPrice: 120.5, currency: 'INR' },
      { retailerId: 'p-2', quantity: 1, unitPrice: 300, currency: 'INR' },
    ]);
    expect(orderTotal(order.items)).toBe(661.5);
    expect(orderCurrency(order.items)).toBe('INR');
    expect(orderCurrency([{ currency: 'INR' }, { currency: 'USD' }])).toBeNull();
  });

  it('returns null for anything that is not a usable order', () => {
    expect(parseWhatsAppOrder({ type: 'text', text: { body: 'hi' } })).toBeNull();
    expect(parseWhatsAppOrder({ type: 'order', order: { product_items: [] } })).toBeNull();
    expect(parseWhatsAppOrder(null)).toBeNull();
  });

  it('writes the chat text, with product names when known', () => {
    const order = parseWhatsAppOrder(orderMessage)!;
    expect(orderSummaryText(order)).toBe('Order placed from the catalog: 4 items\nTotal: INR 661.50\nNote: Deliver to Jaipur');
    expect(orderSummaryText(order, new Map([['p-1', 'Makrana White']]))).toBe(
      'Order placed from the catalog: 4 items\n- 3 x Makrana White (INR 120.50 each)\n- 1 x Product (INR 300.00 each)\nTotal: INR 661.50\nNote: Deliver to Jaipur',
    );
  });

  it('normalizer: an order becomes a customer text message that carries the order', () => {
    const [msg] = new MetaCloudMessageNormalizer().normalize({
      metadata: { phone_number_id: '111' },
      contacts: [{ wa_id: '919876543210', profile: { name: 'Ravi' } }],
      messages: [orderMessage],
    });
    expect(msg.type).toBe('text');
    expect(msg.content).toContain('Order placed from the catalog: 4 items');
    expect(msg.fromMe).toBe(false);
    expect((msg.extraMetadata as any).order.items).toHaveLength(2);
  });

  it('normalizer: other messages carry no order', () => {
    const [msg] = new MetaCloudMessageNormalizer().normalize({
      metadata: { phone_number_id: '111' },
      messages: [{ from: '91', id: 'wamid.T', timestamp: '1760500000', type: 'text', text: { body: 'hi' } }],
    });
    expect(msg.extraMetadata).toBeUndefined();
  });
});

describe('cart → proforma invoice', () => {
  const item = (o: Partial<Parameters<typeof cartToProformaPicks>[0][number]>) => ({
    retailerId: 'r',
    productId: null,
    name: 'Item',
    quantity: 1,
    unitPrice: null,
    currency: null,
    ...o,
  });

  it('maps cart lines to PI picks: same product merged, zero quantity dropped, order rate kept as fallback', () => {
    expect(
      cartToProformaPicks([
        item({ retailerId: 'p1', productId: 'p1', name: 'Makrana White', quantity: 2, unitPrice: 120, unit: 'sq ft' }),
        item({ retailerId: 'p1', productId: 'p1', name: 'Makrana White', quantity: 3, unitPrice: 120 }),
        item({ retailerId: 'old-9', name: 'Old item', quantity: 1, unitPrice: 50 }),
        item({ retailerId: 'p2', productId: 'p2', quantity: 0 }),
      ]),
    ).toEqual([
      { productId: 'p1', description: 'Makrana White', quantity: 5, unit: 'sq ft', rate: 120 },
      { productId: null, description: 'Old item', quantity: 1, rate: 50 },
    ]);
    expect(cartToProformaPicks(undefined as any)).toEqual([]);
  });

  it('derives the order status from the cart and its PI', () => {
    const pi = (status: string, received = 0) => ({ status, grandTotal: '1000', receivedTotal: String(received) });
    expect(cartOrderStatus({ status: 'open' })).toBe('new');
    expect(cartOrderStatus({ status: 'cancelled' }, pi('draft'))).toBe('cancelled');
    expect(cartOrderStatus({ status: 'converted' }, pi('draft'))).toBe('proforma_draft');
    expect(cartOrderStatus({ status: 'converted' }, pi('pending_approval'))).toBe('waiting_approval');
    expect(cartOrderStatus({ status: 'converted' }, pi('approved'))).toBe('proforma_ready');
    expect(cartOrderStatus({ status: 'converted' }, pi('viewed'))).toBe('proforma_sent');
    expect(cartOrderStatus({ status: 'converted' }, pi('accepted'))).toBe('accepted');
    expect(cartOrderStatus({ status: 'converted' }, pi('sent', 400))).toBe('part_paid');
    expect(cartOrderStatus({ status: 'converted' }, pi('accepted', 1000))).toBe('paid');
    expect(cartOrderStatus({ status: 'converted' }, pi('rejected'))).toBe('closed');
    // The PI was deleted: the order is back to "new".
    expect(cartOrderStatus({ status: 'converted' }, null)).toBe('new');
  });
});

describe('Meta catalog payloads', () => {
  const p = { id: 'p1', name: 'Alaska Granite', description: null, basePrice: '110' };

  it('takes the price currency from the product, else the org, and never guesses one', () => {
    expect(catalogItem({ ...p, currency: 'usd' }, 'https://img', 'https://x', 'SRS', 'INR')).toMatchObject({ price: '110.00 USD' });
    expect(catalogItem(p, 'https://img', 'https://x', 'SRS', 'AED')).toMatchObject({ price: '110.00 AED' });
    expect(catalogItem(p, 'https://img', 'https://x', 'SRS')).toBeNull();
    expect(catalogCurrency('rupees')).toBeNull();
  });

  it('sends availability and the category from the CRM product', () => {
    expect(catalogItem({ ...p, currency: 'INR', isActive: false, category: ' Granite ' }, 'https://img', 'https://x', 'SRS')).toMatchObject({
      availability: 'out of stock',
      product_type: 'Granite',
    });
    const active = catalogItem({ ...p, currency: 'INR', isActive: true }, 'https://img', 'https://x', 'SRS')!;
    expect(active.availability).toBe('in stock');
    expect(active).not.toHaveProperty('product_type');
  });

  it('builds one product set per category, filtered on product_type', () => {
    expect(productSetPayload(' Granite ')).toEqual({ name: 'Granite', filter: { product_type: { i_contains: 'Granite' } } });
  });

  it('reads old saved catalog state without the new keys', () => {
    expect(readCatalogState({ enabled: true, catalogId: 'c', synced: 4 })).toMatchObject({
      enabled: true,
      catalogId: 'c',
      synced: 4,
      outOfStock: 0,
      currencies: [],
      sets: {},
      setsError: null,
    });
    expect(readCatalogState({ sets: { cat1: { id: 's1', name: 'Granite', products: 3 }, bad: { name: 'x' } } }).sets).toEqual({
      cat1: { id: 's1', name: 'Granite', products: 3 },
    });
  });
});

describe('chat AI send_catalog_products tool', () => {
  it('reads the arguments: unique ids, at most 10, broken JSON = nothing', () => {
    expect(parseSendCatalogProductsArgs(JSON.stringify({ productIds: ['a', 'a', ' b ', 3], text: ' See these ' }))).toEqual({ productIds: ['a', 'b'], text: 'See these' });
    expect(parseSendCatalogProductsArgs(JSON.stringify({ productIds: Array.from({ length: 15 }, (_, i) => `p${i}`) })).productIds).toHaveLength(10);
    expect(parseSendCatalogProductsArgs('{oops')).toEqual({ productIds: [], text: '' });
  });

  it('sends as the AI and tells the model what happened; errors come back as text', async () => {
    const send = jest.fn().mockResolvedValue({ ok: true, products: 2 });
    const ok = await executeSendCatalogProducts({ commerce: { send } as any }, { organizationId: 'o', conversationId: 'c' }, JSON.stringify({ productIds: ['a', 'b'] }));
    expect(send).toHaveBeenCalledWith('o', 'ai', { conversationId: 'c', productIds: ['a', 'b'], body: undefined });
    expect(ok).toMatchObject({ success: true });
    const none = await executeSendCatalogProducts({ commerce: { send } as any }, { organizationId: 'o', conversationId: 'c' }, '{}');
    expect(none).toEqual({ success: false, error: 'Pass productIds from search_products.' });
    send.mockRejectedValueOnce(new Error('The customer has not written in the last 24 hours'));
    const failed = await executeSendCatalogProducts({ commerce: { send } as any }, { organizationId: 'o', conversationId: 'c' }, JSON.stringify({ productIds: ['a'] }));
    expect(failed).toEqual({ success: false, error: 'The customer has not written in the last 24 hours' });
  });
});
