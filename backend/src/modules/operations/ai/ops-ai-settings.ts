import { eq, sql } from 'drizzle-orm';
import { organizations } from '../../../core/database/schema/organizations.js';

/**
 * AI-native operations settings, kept in organizations.settings.opsAi.
 * Only the MCP tool list size lives here. Reading group messages and photos into forms is done by the
 * group bot (block-bot/group-action.service.ts), which needs no switch.
 */
export type OpsAiSettings = {
  /** MCP tools/list for every client: 'full' (all tools) or 'compact' (core + find_tools/use_tool). */
  mcpToolMode: 'full' | 'compact';
};

export const OPS_AI_DEFAULTS: OpsAiSettings = {
  mcpToolMode: 'full',
};

export function normalizeOpsAi(raw: unknown): OpsAiSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    mcpToolMode: r.mcpToolMode === 'compact' ? 'compact' : 'full',
  };
}

type Db = { select: any; update: any };

export async function readOpsAi(db: Db, organizationId: string): Promise<OpsAiSettings> {
  const [row] = await db
    .select({ s: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return normalizeOpsAi((row?.s as Record<string, unknown> | null)?.opsAi);
}

export async function writeOpsAi(
  db: Db,
  organizationId: string,
  patch: Partial<OpsAiSettings>,
): Promise<OpsAiSettings> {
  const next = normalizeOpsAi({ ...(await readOpsAi(db, organizationId)), ...patch });
  await db
    .update(organizations)
    .set({
      settings: sql`coalesce(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ opsAi: next })}::jsonb`,
    })
    .where(eq(organizations.id, organizationId));
  return next;
}
