/**
 * In-process signals for orders made in chat (Meta 360 WS6). The WhatsApp inbound pipeline raises
 * the event on the global EventEmitter2; the commerce module listens (no module import between them).
 */

/** One line of a WhatsApp order: the catalog's product id, how many, and the catalog price. */
export interface WhatsAppOrderLine {
  retailerId: string;
  quantity: number;
  unitPrice: number | null;
  currency: string | null;
}

export interface WhatsAppOrder {
  catalogId: string | null;
  /** What the customer typed with the order. */
  text: string;
  items: WhatsAppOrderLine[];
}

/** A customer pressed "Place order" in the WhatsApp catalog / product message and the message is saved. */
export const WHATSAPP_ORDER_RECEIVED_EVENT = 'whatsapp.order.received';

export interface WhatsAppOrderReceivedEvent {
  organizationId: string;
  conversationId: string;
  leadId?: string | null;
  /** CRM message row of the order. */
  messageId: string;
  /** WhatsApp message id (one cart per order message). */
  providerMessageId: string;
  order: WhatsAppOrder;
}
