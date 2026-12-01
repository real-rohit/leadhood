/**
 * Continuity blocks for the AI system prompt: purchase history + the template the customer received.
 */

import {
  formatCustomerReceivedPromptBlock,
  type LastOutboundTemplateContext,
} from './outbound-template-context.util.js';

export function formatPurchaseHistoryPromptBlock(
  purchases: Array<{
    summary?: string | null;
    value?: string | number | null;
    currency?: string | null;
    closedAt?: Date | string | null;
    products?: Array<{ name?: string | null; quantity?: number | null }> | null;
  }>,
): string {
  if (!purchases?.length) return '';

  const lines = [
    '[CUSTOMER]',
    'This is a returning customer with prior purchases.',
    '[PURCHASE_HISTORY]',
  ];
  for (const p of purchases) {
    const productNames =
      p.products
        ?.map((pr) =>
          pr?.name
            ? `${pr.name}${pr.quantity && pr.quantity > 1 ? ` x${pr.quantity}` : ''}`
            : null,
        )
        .filter(Boolean)
        .join(', ') || null;
    const label = p.summary || productNames || 'Prior purchase';
    const when = p.closedAt
      ? new Date(p.closedAt).toISOString().slice(0, 10)
      : 'unknown date';
    const value =
      p.value != null && p.value !== ''
        ? `${p.value} ${p.currency || 'INR'}`
        : '';
    lines.push(`- ${label} (${when}${value ? `, ${value}` : ''})`);
  }
  lines.push(
    'CRITICAL: Do NOT re-pitch or re-sell these already-purchased products/SKUs unless the customer explicitly asks for a reorder of the same item. Focus on their NEW requirement.',
  );
  return lines.join('\n');
}

export function buildContinuityPromptSections(params: {
  runtimeContext?: Record<string, any> | null;
  purchaseHistory?: Array<{
    summary?: string | null;
    value?: string | number | null;
    currency?: string | null;
    closedAt?: Date | string | null;
    products?: Array<{ name?: string | null; quantity?: number | null }> | null;
  }>;
}): string {
  const rc = params.runtimeContext || {};
  const parts: string[] = [];

  const purchaseBlock = formatPurchaseHistoryPromptBlock(
    params.purchaseHistory || [],
  );
  if (purchaseBlock) parts.push(purchaseBlock);

  const template = rc.lastOutboundTemplate as
    | LastOutboundTemplateContext
    | undefined;
  const received = formatCustomerReceivedPromptBlock(template);
  if (received) parts.push(received);

  return parts.filter(Boolean).join('\n\n');
}
