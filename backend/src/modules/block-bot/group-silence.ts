import { and, eq } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import { whatsappGroups } from '../../core/database/schema/whatsapp_groups.js';

/**
 * Shadow mode (actionConfig.silent): the group agent still reads the group and saves what it
 * finds, but never posts anything there — no confirmations, questions, progress or files.
 * Every bot send in a group asks this first. Cached 30 s; a settings save clears the group.
 */
const cache = new Map<string, { silent: boolean; at: number }>();
const TTL_MS = 30_000;

const key = (providerInstanceId: string, groupJid: string) => `${providerInstanceId}|${groupJid}`;

export async function isGroupSilent(
  db: DatabaseService,
  providerInstanceId: string,
  groupJid: string,
): Promise<boolean> {
  const k = key(providerInstanceId, groupJid);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.silent;
  let silent = false;
  try {
    const [row] = await db.db
      .select({ actionConfig: whatsappGroups.actionConfig })
      .from(whatsappGroups)
      .where(and(eq(whatsappGroups.providerInstanceId, providerInstanceId), eq(whatsappGroups.groupJid, groupJid)))
      .limit(1);
    const cfg = (row?.actionConfig || {}) as Record<string, unknown>;
    silent = cfg.silent === true;
  } catch {
    silent = false;
  }
  cache.set(k, { silent, at: Date.now() });
  return silent;
}

export function forgetGroupSilence(providerInstanceId: string, groupJid: string): void {
  cache.delete(key(providerInstanceId, groupJid));
}
