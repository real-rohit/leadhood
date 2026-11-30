import { toWhatsAppText } from '../../../shared/utils/chat-formatting.util.js';
import { stripAiFooter } from './ai-footer.util.js';

/**
 * Text as WhatsApp shows it, for comparing a saved CRM outbound with its phone echo: markdown
 * turned into WhatsApp formatting (the provider sends it that way), the AI footer taken off,
 * line endings and spaces evened out.
 */
export function echoCompareText(text: string | null | undefined): string {
  return stripAiFooter(toWhatsAppText(String(text ?? '')))
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

function sameText(a: unknown, echo: string): boolean {
  return typeof a === 'string' && echoCompareText(a) === echo;
}

/**
 * Is `echoContent` (a fromMe webhook body) the echo of the saved CRM message `crmContent`?
 * The saved message is plain text or the JSON outbound payload ({message, images, documents}).
 */
export function isEchoOfCrmMessage(crmContent: string | null | undefined, echoContent: string | null | undefined): boolean {
  const raw = String(crmContent ?? '');
  const echoRaw = String(echoContent ?? '');
  const echo = echoCompareText(echoRaw);
  if (raw === echoRaw || (echo && echoCompareText(raw) === echo)) return true;

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object') return false;
  if (echo && sameText(parsed.message, echo)) return true;
  const placeholder = (p: string) => echoRaw === '' || echoRaw === p;
  if (Array.isArray(parsed.images)) {
    for (const img of parsed.images) {
      if ((echo && sameText(img?.caption, echo)) || placeholder('[Image]')) return true;
    }
  }
  if (Array.isArray(parsed.documents)) {
    for (const doc of parsed.documents) {
      if (
        (echo && (sameText(doc?.fileName, echo) || sameText(doc?.caption, echo))) ||
        placeholder('[Document]')
      ) {
        return true;
      }
    }
  }
  return false;
}
