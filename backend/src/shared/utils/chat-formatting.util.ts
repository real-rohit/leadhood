/**
 * The AI sometimes writes Markdown ("**bold**", "### Title", "[label](url)"). WhatsApp has its own
 * formatting (*bold*, _italic_) and Instagram / Messenger have none, so outgoing text is converted
 * just before it is sent.
 */

const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;

/** Markdown → WhatsApp formatting. */
export function toWhatsAppText(text: string): string {
  if (!text) return text;
  return text
    .replace(LINK, '$1: $2')
    .replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, '*$1*')
    .replace(/\*\*(\S(?:[^*\n]*?\S)?)\*\*/g, '*$1*')
    .replace(/__(\S(?:[^_\n]*?\S)?)__/g, '_$1_');
}

/** Markdown → plain text (channels without formatting). */
export function toPlainChatText(text: string): string {
  if (!text) return text;
  return text
    .replace(LINK, '$1: $2')
    .replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, '$1')
    .replace(/\*\*(\S(?:[^*\n]*?\S)?)\*\*/g, '$1')
    .replace(/__(\S(?:[^_\n]*?\S)?)__/g, '$1');
}
