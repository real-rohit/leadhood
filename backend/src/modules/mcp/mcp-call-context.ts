/**
 * Per-call context of an MCP tool call (AI Employees v2 plan §4 "Identity"). `McpExecutorService.call()`
 * runs each tool inside it, so code deep in an executor (`requireConfirm`, the policy gate, nested
 * calls) knows who is calling and whether a person really approved this call.
 *
 * Two markers prove a person approved, because an AI's own `confirm: true` proves nothing:
 * - `approvedHoldId`: set by `withApprovedHold` only after the hold row was flipped to `executed`
 *   (`UPDATE ai_employee_holds SET status='executed' WHERE id=$1 AND status='approved'`), or after an
 *   equivalent one-shot server hold was consumed (the AI Agent's Confirm card, GETDEL).
 * - `humanActionBy`: set by `withHumanAction` in a controller path that handles a person's own tap.
 *
 * Markers are set by the CALLER around `executor.call(...)` and picked up by `call()`. Keep the
 * wrapper tight around the approved call: anything else run inside it inherits the approval.
 *
 * Pure file (node:async_hooks + the ai-employees contract): safe to import from anywhere.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  mcpClientLabel,
  type ActorChannel,
} from '../../shared/utils/actor-context.js';
import { TOOL_TIERS } from '../ai-employees/policy/tool-tiers.js';
import {
  isAiActorKind,
  resolveActorKind,
  type ActorKind,
  type McpCallContext,
  type PolicyActor,
  type Tier,
} from '../ai-employees/contracts.js';

/** Approval markers a caller sets for the next `executor.call()` (no actor yet). */
type PendingMarkers = Pick<McpCallContext, 'approvedHoldId' | 'humanActionBy'>;

const calls = new AsyncLocalStorage<McpCallContext>();
const pending = new AsyncLocalStorage<PendingMarkers>();

/** The context of the tool call running now, or null outside `McpExecutorService.call()`. */
export function currentMcpCallContext(): McpCallContext | null {
  return calls.getStore() ?? null;
}

/** Approval markers set by a caller for the call(s) it is about to make. */
export function pendingApprovalMarkers(): PendingMarkers {
  const outer = calls.getStore();
  const set = pending.getStore();
  return {
    approvedHoldId: set?.approvedHoldId ?? outer?.approvedHoldId,
    humanActionBy: set?.humanActionBy ?? outer?.humanActionBy,
  };
}

/**
 * The context `McpExecutorService.call()` runs a tool in: the actor, the approval markers its caller
 * set (a human-action marker counts only for that same member), and for a call made inside another
 * tool call, the outer employee step it belongs to.
 */
export function mcpCallContextFor(
  actor: PolicyActor,
  tool: string,
): McpCallContext {
  const outer = calls.getStore();
  const markers = pendingApprovalMarkers();
  const humanActionBy =
    markers.humanActionBy && markers.humanActionBy === actor.userId
      ? markers.humanActionBy
      : undefined;
  return {
    actor,
    tool,
    approvedHoldId: markers.approvedHoldId,
    humanActionBy,
    nested: !!outer,
    parentStep: outer ? (outer.parentStep ?? stepOf(outer)) : undefined,
  };
}

function stepOf(ctx: McpCallContext): McpCallContext['parentStep'] {
  const e = ctx.actor.employee;
  if (!e) return undefined;
  const tier: Tier = (ctx.tool ? TOOL_TIERS[ctx.tool]?.[0] : undefined) ?? 8;
  return { runId: e.runId, stepNo: e.stepNo, callIdx: e.callIdx ?? 0, tier };
}

/** What rows written inside the call say about how they were made (and which employee step). */
export function actorChannelFor(
  actor: PolicyActor & { clientType?: string },
): ActorChannel {
  const e = actor.employee;
  if (e) {
    return {
      via: 'mcp',
      client: 'AI Employee',
      employeeId: e.id,
      runId: e.runId,
      stepNo: e.stepNo,
      depth: e.depth,
    };
  }
  return actor.clientType === 'dashboard'
    ? { via: 'dashboard', client: null }
    : { via: 'mcp', client: mcpClientLabel(actor.clientType) };
}

/** Used by `McpExecutorService.call()` only. */
export function runWithMcpCallContext<T>(ctx: McpCallContext, fn: () => T): T {
  return calls.run(ctx, fn);
}

/**
 * Runs `fn` (an `executor.call(...)`) as approved by a server-held, one-shot approval that was just
 * consumed. Never call it with an id the model gave you.
 */
export function withApprovedHold<T>(holdId: string, fn: () => T): T {
  if (!holdId) throw new Error('withApprovedHold needs the consumed hold id');
  return pending.run({ ...pending.getStore(), approvedHoldId: holdId }, fn);
}

/**
 * Runs `fn` (an `executor.call(...)`) as a person's own tap: `userId` is the member who tapped.
 * Only for request handlers of a real UI action (a button press the server can see), never for a
 * model turn.
 */
export function withHumanAction<T>(userId: string, fn: () => T): T {
  if (!userId) throw new Error('withHumanAction needs the member who tapped');
  return pending.run({ ...pending.getStore(), humanActionBy: userId }, fn);
}

/**
 * Plan §4 "requireConfirm by kind": may this call run a confirm-guarded tool?
 * - human, super_admin, mcp_key: `args.confirm === true`, as today (mcp_key decision tools only
 *   make an owner card; that is the holds service's job).
 * - webmcp, dashboard, assistant, ai_employee, extension: `confirm` is ignored; an approved hold or
 *   a human-action marker is needed.
 * - system: no confirm.
 * Outside a call context (an executor used directly, e.g. in a spec) the old rule applies.
 */
export function confirmSatisfied(
  args: Record<string, unknown>,
  ctx: McpCallContext | null = currentMcpCallContext(),
): boolean {
  if (!ctx) return args.confirm === true;
  const kind = actorKindOf(ctx.actor);
  if (kind === 'system') return true;
  if (isAiActorKind(kind)) return !!(ctx.approvedHoldId || ctx.humanActionBy);
  return args.confirm === true;
}

export function actorKindOf(actor: PolicyActor): ActorKind {
  return resolveActorKind(actor);
}
