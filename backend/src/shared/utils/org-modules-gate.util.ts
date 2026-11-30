import { eq } from 'drizzle-orm';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  isModuleOn,
  offGated,
  type OrgModuleDef,
} from '../../modules/admin/org-modules.registry.js';

/**
 * Module switches read on hot paths (every API call, every inbound message, every job). The org
 * settings are cached for a short time per process; a switch change clears the cache right away
 * on the process that made it, and the others catch up within TTL_MS.
 */
const TTL_MS = 30_000;
const cache = new Map<
  string,
  { at: number; settings: Record<string, unknown> }
>();

type Db = { select: (...args: any[]) => any };

export async function orgSettingsCached(
  db: Db,
  orgId: string,
): Promise<Record<string, unknown>> {
  const hit = cache.get(orgId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.settings;
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  const settings = ((org?.settings ?? {}) as Record<string, unknown>) || {};
  cache.set(orgId, { at: Date.now(), settings });
  if (cache.size > 5000) cache.delete(cache.keys().next().value as string);
  return settings;
}

/** Is a module on for this org? Unknown keys count as on. Never throws: a failed read counts as on. */
export async function orgModuleOn(
  db: Db,
  orgId: string | null | undefined,
  key: string,
): Promise<boolean> {
  if (!orgId) return true;
  try {
    return isModuleOn(await orgSettingsCached(db, orgId), key);
  } catch {
    return true;
  }
}

/** Gated modules that are off for this org (areas + Colony; business orgs: only Colony). */
export async function orgOffAreas(
  db: Db,
  orgId: string,
): Promise<OrgModuleDef[]> {
  try {
    return offGated(await orgSettingsCached(db, orgId));
  } catch {
    return [];
  }
}

export function clearOrgModulesCache(orgId?: string) {
  if (orgId) cache.delete(orgId);
  else cache.clear();
}
