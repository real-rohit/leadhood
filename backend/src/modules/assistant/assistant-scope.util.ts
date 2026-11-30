/**
 * Which leads a member may see through the AI Agent: their team scope, plus leads a boss
 * instruction gave them; owner / admin see every lead of the org. Same rule as
 * AssistantAgentService.visibleLeadIds (the hub may point at this helper).
 */
import { canAccessAssignedUser, resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import type { McpActor } from '../mcp/mcp-tool.util.js';
import { webMcpScopesForRole } from '../mcp/webmcp.util.js';
import type { AssistantContextService } from './assistant-context.service.js';
import { canDirect, type AssistantDirectivesService } from './assistant-directives.service.js';

export type ScopeViewer = { organizationId: string; userId: string; role: string; permissions?: string[] };

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function visibleLeadIdsFor(
  db: unknown,
  context: Pick<AssistantContextService, 'leadOwners'>,
  directives: Pick<AssistantDirectivesService, 'directiveLeadIds'>,
  viewer: ScopeViewer,
  ids: string[],
): Promise<Set<string>> {
  const clean = [...new Set(ids.filter((x) => UUID_RE.test(x || '')))];
  if (!clean.length) return new Set();
  const owners = await context.leadOwners(viewer.organizationId, clean);
  if (canDirect(viewer.role)) return new Set(owners.keys());
  const scope = await resolveTeamDataScope(db as never, viewer.organizationId, { userId: viewer.userId, role: viewer.role });
  const given = new Set(await directives.directiveLeadIds(viewer.organizationId, viewer.userId, viewer.role));
  return new Set(
    [...owners.entries()]
      .filter(([id, owner]) => given.has(id) || canAccessAssignedUser(scope, owner))
      .map(([id]) => id),
  );
}

/** The member as an MCP actor (same as the agent's turns and WebMCP). */
export function mcpActorFor(viewer: ScopeViewer): McpActor {
  return {
    organizationId: viewer.organizationId,
    userId: viewer.userId,
    role: viewer.role,
    grantedPermissions: viewer.permissions ?? [],
    scopes: webMcpScopesForRole(viewer.role, true),
    apiKeyId: '',
    clientType: 'assistant',
    kind: 'assistant',
  };
}
