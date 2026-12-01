/**
 * Evolution fromMe webhooks echo CRM outbounds (holding, AI, follow-ups).
 * Those echoes must not be treated as a human agent reply. A real phone
 * reply right after a holding message is a different body and is not an echo.
 */

function outboundPlainText(content: string): string {
  const trimmed = (content || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown };
    if (parsed && typeof parsed.message === 'string') {
      return parsed.message.trim();
    }
  } catch {
    // plain text
  }
  return trimmed;
}

function normalizeForCompare(content: string): string {
  return outboundPlainText(content).replace(/\s+/g, ' ').trim().toLowerCase();
}

/** True when the device fromMe body is the CRM automated outbound coming back. */
export function fromMeLooksLikeCrmAutomatedEcho(
  fromMeContent: string,
  recentAutomatedContents: string[],
): boolean {
  const fromMe = normalizeForCompare(fromMeContent);
  if (!fromMe) return false;

  for (const crm of recentAutomatedContents) {
    const automated = normalizeForCompare(crm);
    if (!automated) continue;
    if (fromMe === automated) return true;
    if (fromMe.includes(automated) || automated.includes(fromMe)) return true;
    const prefixLen = 80;
    if (
      fromMe.length >= 20 &&
      automated.length >= 20 &&
      (fromMe.startsWith(automated.slice(0, prefixLen)) ||
        automated.startsWith(fromMe.slice(0, prefixLen)))
    ) {
      return true;
    }
  }
  return false;
}
