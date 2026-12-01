/**
 * Group hand-off between organizations (owner 2026-11-21).
 *
 * One WhatsApp number can sit in another business's groups (the Leadhood group number is in most
 * Shree Ram Stone / Stone eXpert groups). `organizations.settings.whatsappGroupHandoff.orgIds`
 * lists the organizations those groups belong to: a group that one of them already has (same
 * group JID, through its own number) is left to that organization — this one does not list it and
 * does not save its messages. Groups this organization gave a job (an AI action) stay here.
 */
export const GROUP_HANDOFF_SETTINGS_KEY = 'whatsappGroupHandoff';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Organization ids this org hands its shared groups to (valid UUIDs, never itself, no repeats). */
export function groupHandoffOrgIds(
  settings: unknown,
  selfOrgId: string,
): string[] {
  const block =
    settings && typeof settings === 'object'
      ? (settings as Record<string, unknown>)[GROUP_HANDOFF_SETTINGS_KEY]
      : null;
  const raw =
    block && typeof block === 'object'
      ? (block as Record<string, unknown>).orgIds
      : null;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const id = String(v || '').trim();
    if (!UUID_RE.test(id) || id === selfOrgId || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** A group with its own AI action (form, products, support…) is kept even when shared. */
export function groupHasOwnAction(actionConfig: unknown): boolean {
  if (!actionConfig || typeof actionConfig !== 'object') return false;
  const type = (actionConfig as Record<string, unknown>).type;
  return typeof type === 'string' && type !== '' && type !== 'none';
}
