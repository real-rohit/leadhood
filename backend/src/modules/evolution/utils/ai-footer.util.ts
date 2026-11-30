/**
 * "powered by ventaiq.ai" line under every message the AI sends to a customer (Super Admin module
 * switch `aiFooter`, on by default). Added at send time only: the saved message, the inbox and the
 * AI's chat history never contain it.
 */
const LINE = '────────────';

/** WhatsApp formatting (italic + bold); other channels get plain text. */
export const AI_FOOTER_WHATSAPP = `${LINE}\n_powered by *ventaiq.ai*_`;
export const AI_FOOTER_PLAIN = `${LINE}\npowered by ventaiq.ai`;

/** Footers sent before the move to ventaiq.ai: echoes of those messages are still stripped. */
const OLD_FOOTERS = [`${LINE}\n_powered by *ventaiq.si*_`, `${LINE}\npowered by ventaiq.si`];

export function aiFooterFor(channel: string | null | undefined): string {
  return !channel || channel === 'whatsapp' ? AI_FOOTER_WHATSAPP : AI_FOOTER_PLAIN;
}

/** Text with the footer under it. Empty text stays empty; a text that already ends with it is left as is. */
export function withAiFooter(text: string | null | undefined, footer: string): string {
  const body = (text ?? '').replace(/\s+$/, '');
  if (!body.trim() || !footer) return text ?? '';
  if (body.endsWith(footer)) return body;
  return `${body}\n\n${footer}`;
}

/** Takes the footer back off (e.g. a phone echo of a sent message). */
export function stripAiFooter(text: string): string {
  if (!text) return text;
  for (const footer of [AI_FOOTER_WHATSAPP, AI_FOOTER_PLAIN, ...OLD_FOOTERS]) {
    const trimmed = text.replace(/\s+$/, '');
    if (trimmed.endsWith(footer)) return trimmed.slice(0, -footer.length).replace(/\s+$/, '');
  }
  return text;
}
