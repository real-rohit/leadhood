import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { hasMcpScope } from './mcp.constants.js';
import type { McpActor } from './mcp-tool.util.js';

/** ChatGPT rejects a tool if annotations contain fields outside the MCP 2025-03-26 hints. */
function publicAnnotations(
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
    idempotentHint?: boolean;
  },
) {
  if (!annotations) return undefined;
  const out: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
    idempotentHint?: boolean;
  } = {};
  if (annotations.readOnlyHint !== undefined) {
    out.readOnlyHint = annotations.readOnlyHint;
  }
  if (annotations.destructiveHint !== undefined) {
    out.destructiveHint = annotations.destructiveHint;
  }
  if (annotations.openWorldHint !== undefined) {
    out.openWorldHint = annotations.openWorldHint;
  }
  if (annotations.idempotentHint !== undefined) {
    out.idempotentHint = annotations.idempotentHint;
  }
  return Object.keys(out).length ? out : undefined;
}

export function listMcpToolsForActor(actor: McpActor) {
  return MCP_TOOLS.filter(
    (t) => !t.scope || hasMcpScope(actor.scopes, t.scope),
  ).map((t) => {
    const annotations = publicAnnotations(t.annotations);
    return {
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      ...(annotations && { annotations }),
    };
  });
}
