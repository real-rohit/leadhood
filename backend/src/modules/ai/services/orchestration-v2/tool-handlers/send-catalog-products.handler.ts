/**
 * `send_catalog_products` tool (AI setting aiSendCatalogProducts, default off; only offered on a
 * WhatsApp Cloud API chat whose number has the Meta catalog connected): the chat AI sends products
 * as WhatsApp product cards the customer can add to a cart and order. The AI picks products from
 * search_products only; prices come from the catalog, never from the AI.
 */
import type { WhatsappCommerceService } from '../../../../commerce/whatsapp-commerce.service.js';

export interface SendCatalogProductsDeps {
  commerce: Pick<WhatsappCommerceService, 'send'>;
}

export interface SendCatalogProductsContext {
  organizationId: string;
  conversationId: string;
}

export type SendCatalogProductsResult =
  | { success: true; message: string }
  | { success: false; error: string };

/** At most this many cards per AI turn (WhatsApp allows 30; a chat reply should stay short). */
export const AI_MAX_CATALOG_PRODUCTS = 10;

export function parseSendCatalogProductsArgs(json: string | undefined): { productIds: string[]; text: string } {
  let args: any = {};
  try {
    args = JSON.parse(json || '{}');
  } catch {
    args = {};
  }
  const productIds: string[] = Array.isArray(args?.productIds)
    ? [...new Set<string>(args.productIds.filter((x: unknown) => typeof x === 'string' && x.trim()).map((x: string) => x.trim()))]
    : [];
  const text = typeof args?.text === 'string' ? args.text.trim().slice(0, 600) : '';
  return { productIds: productIds.slice(0, AI_MAX_CATALOG_PRODUCTS), text };
}

export async function executeSendCatalogProducts(
  deps: SendCatalogProductsDeps,
  ctx: SendCatalogProductsContext,
  toolArgumentsJson: string | undefined,
): Promise<SendCatalogProductsResult> {
  try {
    const { productIds, text } = parseSendCatalogProductsArgs(toolArgumentsJson);
    if (!productIds.length) return { success: false, error: 'Pass productIds from search_products.' };
    const sent = await deps.commerce.send(ctx.organizationId, 'ai', {
      conversationId: ctx.conversationId,
      productIds,
      body: text || undefined,
    });
    return {
      success: true,
      message: `${sent.products} product ${sent.products === 1 ? 'card' : 'cards'} sent. The customer can add to cart and place the order in WhatsApp; our team then makes the invoice. Write one short line about them; do not repeat prices or paste links.`,
    };
  } catch (e: any) {
    return { success: false, error: e?.message || 'send_catalog_products failed' };
  }
}
