import { ForbiddenException } from '@nestjs/common';
import { hasMcpScope } from './mcp.constants.js';
import { confirmSatisfied, currentMcpCallContext } from './mcp-call-context.js';
import {
  isAiActorKind,
  policyBlockedResult,
  resolveActorKind,
  type ActorKind,
  type EmployeeActorInfo,
  type PolicyDecision,
} from '../ai-employees/contracts.js';

export type McpActor = {
  organizationId: string;
  userId: string;
  role: string;
  /** Per-member grants on top of the role (organization_memberships.permissions). */
  grantedPermissions?: string[];
  scopes: string[];
  apiKeyId: string;
  clientType?: string;
  /** The org the connection was made in (the default for tool calls). */
  homeOrganizationId?: string;
  /** The connection may act in the user's other orgs (owner/admin there). */
  allOrganizations?: boolean;
  /** Leadhood Super Admin connection: reaches every live org and acts as owner where not a member. */
  superAdmin?: boolean;
  /** Super Admin rights come from the PIN / OTP gate (not the account); every call is audited. */
  superAdminElevationId?: string;
  /** This call acts in an org through Super Admin reach (not a membership); logged as such. */
  viaSuperAdmin?: boolean;
  /**
   * Who is calling (AI Employees v2). Set at the entry point; when absent, `resolveActorKind`
   * (ai-employees/contracts.ts) derives it from `clientType`.
   */
  kind?: ActorKind;
  /** Set for kind `ai_employee`: the employee, its run and step. `userId` is then the sponsor. */
  employee?: EmployeeActorInfo;
};

export function assertMcpScope(actor: McpActor, scope: string): void {
  if (!hasMcpScope(actor.scopes, scope)) {
    throw new ForbiddenException(
      `MCP token missing scope "${scope}". Update Live Connect permissions.`,
    );
  }
}

/**
 * Guard for destructive / irreversible tools. Who may satisfy it depends on the caller's kind
 * (AI Employees v2 plan §4, `confirmSatisfied`): people and MCP keys pass `confirm: true`; for an AI
 * kind (WebMCP, dashboard, AI Agent, AI employee, extension) `confirm` is ignored and the call needs
 * a person's approval recorded by the server (`withApprovedHold` / `withHumanAction`).
 */
export function requireConfirm(
  args: Record<string, unknown>,
  action: string,
): void {
  const ctx = currentMcpCallContext();
  if (confirmSatisfied(args, ctx)) return;
  if (ctx && isAiActorKind(resolveActorKind(ctx.actor))) {
    throw new ForbiddenException(
      `"${action}" needs a person to approve it in Leadhood. A confirm from the AI does not count.`,
    );
  }
  throw new ForbiddenException(
    `Destructive action "${action}" requires confirm=true.`,
  );
}

/** True when this call comes from an AI kind (WebMCP, dashboard, AI Agent, AI employee, extension). */
export function isAiCaller(): boolean {
  const ctx = currentMcpCallContext();
  return !!ctx && isAiActorKind(resolveActorKind(ctx.actor));
}

/**
 * Decisions only a person makes (approving, rejecting or rolling back an AI rule): an AI kind is
 * refused unless the server recorded a person's own tap or an approved hold for this call. People
 * and MCP keys (the owner's own connection) pass.
 */
export function requirePersonDecision(action: string): void {
  const ctx = currentMcpCallContext();
  if (!ctx || !isAiActorKind(resolveActorKind(ctx.actor))) return;
  if (ctx.approvedHoldId || ctx.humanActionBy) return;
  throw new ForbiddenException(
    `"${action}" is the owner's decision. An AI cannot approve, reject or roll back AI rules: open AI Brain → pending in Leadhood.`,
  );
}

export function asStructuredObject(data: unknown): Record<string, unknown> {
  if (data == null) return { ok: true, data: null };
  if (Array.isArray(data)) return { items: data };
  if (typeof data === 'object') return data as Record<string, unknown>;
  return { value: data };
}

export function jsonToolResult(
  data: unknown,
  maxChars = 140000,
  opts?: { maxStringLength?: number },
): {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
} {
  const maxStringLength = opts?.maxStringLength ?? 8000;
  let structured: Record<string, unknown> = { ok: true, data: null };
  try {
    structured = asStructuredObject(JSON.parse(JSON.stringify(data)));
  } catch {
    structured = asStructuredObject(data);
  }
  let text: string;
  try {
    text = JSON.stringify(structured, (_, value) => {
      if (
        typeof value === 'string' &&
        maxStringLength > 0 &&
        value.length > maxStringLength
      ) {
        return `${value.slice(0, maxStringLength)}…[truncated]`;
      }
      return value;
    });
  } catch {
    text = String(data);
  }
  if (text.length > maxChars) {
    text = `${text.slice(0, maxChars)}…[truncated]`;
  }
  return { content: [{ type: 'text', text }], structuredContent: structured };
}

export function errorToolResult(message: string) {
  const structured = { error: message };
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(structured) }],
    structuredContent: structured,
    isError: true,
  };
}

/**
 * A result that carries a picture: `{ image: { mimeType, base64 }, ...rest }` becomes the rest as
 * JSON text plus an MCP image block (the base64 never goes into the text or structuredContent).
 */
export function imageToolResult(data: unknown): {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  >;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
} {
  const { image, images, ...rest } = (data ?? {}) as {
    image?: { mimeType?: string; base64?: string };
    /** Several pictures (batch read), in the same order as the result's items. */
    images?: Array<{ mimeType?: string; base64?: string }>;
  } & Record<string, unknown>;
  const base = jsonToolResult(rest);
  const pics = [image, ...(images ?? [])].filter(
    (p): p is { mimeType?: string; base64: string } => !!p?.base64,
  );
  if (!pics.length) return base;
  return {
    content: [
      ...base.content,
      ...pics.map((p) => ({
        type: 'image' as const,
        data: p.base64,
        mimeType: p.mimeType || 'image/jpeg',
      })),
    ],
    structuredContent: base.structuredContent,
  };
}

/** A call the AI Employees v2 policy gate denied or parked for approval. */
export function policyBlockedToolResult(
  decision: Exclude<PolicyDecision, { outcome: 'allow' }>,
  tool: string,
) {
  const structured: Record<string, unknown> = {
    ...policyBlockedResult(decision, tool),
  };
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(structured) }],
    structuredContent: structured,
    isError: true,
  };
}

export function pick<T extends Record<string, any>>(
  row: T | null | undefined,
  keys: (keyof T)[],
): Record<string, unknown> | null {
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (row[key] !== undefined) out[String(key)] = row[key];
  }
  return out;
}
