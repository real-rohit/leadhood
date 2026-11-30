/**
 * Distill outbound WhatsApp template sends into AI-facing context.
 * DoubleTick SENT webhooks store the rendered body under
 * message.templateMessage.body.text (see doubletick-payload.util.spec).
 */

export type LastOutboundTemplateContext = {
  templateName: string;
  templateLanguage: string | null;
  bodyText: string | null;
  sentAt: string | null;
  providerMessageId: string | null;
};

export function extractTemplateBodyFromRaw(
  raw: unknown,
): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const payload = raw as Record<string, any>;
  const message = payload.message || {};
  const templateMessage = message.templateMessage || payload.templateMessage || {};
  const body = templateMessage.body || message.body || payload.body;

  if (typeof body === 'string' && body.trim()) return body.trim();
  if (body && typeof body === 'object') {
    if (typeof body.text === 'string' && body.text.trim()) {
      return body.text.trim();
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      return body.content.trim();
    }
  }

  // Some providers put caption on header media
  const header = templateMessage.header || message.header;
  if (header && typeof header === 'object') {
    if (typeof header.text === 'string' && header.text.trim()) {
      return header.text.trim();
    }
    if (typeof header.caption === 'string' && header.caption.trim()) {
      return header.caption.trim();
    }
  }

  return null;
}

export function buildLastOutboundTemplateContext(input: {
  templateName: string;
  templateLanguage?: string | null;
  raw?: unknown;
  /** Direct body override (playground / when raw is unavailable). */
  bodyText?: string | null;
  sentAt?: Date | string | null;
  providerMessageId?: string | null;
}): LastOutboundTemplateContext {
  const sentAt =
    input.sentAt instanceof Date
      ? input.sentAt.toISOString()
      : typeof input.sentAt === 'string'
        ? input.sentAt
        : null;

  const bodyFromOverride =
    typeof input.bodyText === 'string' && input.bodyText.trim()
      ? input.bodyText.trim()
      : null;

  return {
    templateName: input.templateName,
    templateLanguage: input.templateLanguage ?? null,
    bodyText: bodyFromOverride ?? extractTemplateBodyFromRaw(input.raw),
    sentAt,
    providerMessageId: input.providerMessageId ?? null,
  };
}

export function formatCustomerReceivedPromptBlock(
  ctx: LastOutboundTemplateContext | null | undefined,
): string {
  if (!ctx?.templateName) return '';

  const lines = [
    '[CUSTOMER RECEIVED]',
    `Template name: ${ctx.templateName}`,
  ];
  if (ctx.templateLanguage) {
    lines.push(`Language: ${ctx.templateLanguage}`);
  }
  if (ctx.sentAt) {
    lines.push(`Sent at: ${ctx.sentAt}`);
  }
  if (ctx.bodyText) {
    lines.push('Exact message sent to the customer:');
    lines.push(ctx.bodyText);
  } else {
    lines.push(
      'Body text was not stored for this send — treat the template name and active process goals as the product/offer context the customer already saw.',
    );
  }
  lines.push(
    'CRITICAL: The customer is replying in context of THIS outbound message. Answer using this material/offer first. Do NOT restart generic marble-vs-granite discovery if the template already named a specific product.',
  );
  return lines.join('\n');
}
