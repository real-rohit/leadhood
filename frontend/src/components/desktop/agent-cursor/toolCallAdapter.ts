/**
 * Seam to the real agent: an agent tool call → cursor steps.
 *
 * Today the agent works through tools on the server (POST /assistant/chat/stream sends a `step`
 * frame per tool: `{ id, tool, label, status }`, see components/assistant/stream.ts) and the
 * browser AI calls the same tools through WebMCP (components/webmcp/WebMcpBridge.tsx →
 * POST webmcp/tools/:name). Neither touches the screen: the work is done by the API.
 *
 * "Agent takes control" is the *visible* replay of that work. `toolCallToSteps()` maps a tool call
 * to the screen steps a person would take for it, and `followAgentStream()` wraps the stream
 * handlers so each `running` step is shown as it happens. The data change itself still goes
 * through the tool (one source of truth, same permissions); the cursor only shows where it lands.
 *
 * Phase 2 (backend, not in this change): send the tool's `args` on the `step` frame (today it has
 * only `tool` + `label`), and for WebMCP wrap `runTool()` so `execute(input)` calls
 * `agentCursor.run(toolCallToSteps({ tool: name, args: input }))` before the API call.
 * Tools without a recipe below return [] and run silently, as today.
 */
import type { AssistantStep } from '@/services/assistant.service';
import type { ChatStreamHandlers } from '@/components/assistant/stream';
import type { AgentStep } from './types';
import type { AgentCursorController } from './engine';

export type ToolCall = { tool: string; args?: Record<string, unknown>; label?: string };

type Recipe = (args: Record<string, unknown>, call: ToolCall) => AgentStep[];

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Targets that do not depend on the language: `data-agent-target` hooks the shell's apps can add. */
const T = {
  leadSearch: '[data-agent-target="leads-search"], input[type="search"]',
  taskTab: (seg: string) => `[data-agent-target="tasks-${seg}"]`,
};

const RECIPES: Record<string, Recipe> = {
  search_leads: (a, call) => {
    const q = str(a.query) ?? str(a.search) ?? str(a.city);
    return [
      { kind: 'openApp', text: 'leads', say: call.label },
      ...(q ? [{ kind: 'type', target: T.leadSearch, text: q, ms: 8000 } as AgentStep] : []),
    ];
  },
  get_lead: (a, call) => {
    const name = str(a.name);
    return [
      { kind: 'openApp', text: 'leads', say: call.label },
      ...(name ? [{ kind: 'click', target: { text: name }, ms: 8000 } as AgentStep] : []),
    ];
  },
  list_tasks: (a, call) => {
    const seg = str(a.segment) ?? (a.dueToday ? 'today' : undefined);
    return [
      { kind: 'openApp', text: 'tasks', say: call.label },
      ...(seg ? [{ kind: 'click', target: T.taskTab(seg), ms: 8000 } as AgentStep] : []),
    ];
  },
  get_task_board: (_a, call) => [{ kind: 'openApp', text: 'tasks', say: call.label }],
  list_followups: (_a, call) => [{ kind: 'openApp', text: 'followups', say: call.label }],
  get_recent_conversations: (_a, call) => [{ kind: 'openApp', text: 'inbox', say: call.label }],
  search_products: (_a, call) => [{ kind: 'openApp', text: 'products', say: call.label }],
};

/** Screen steps for one tool call ([] when the tool has no visible recipe). */
export function toolCallToSteps(call: ToolCall): AgentStep[] {
  const recipe = RECIPES[call.tool];
  return recipe ? recipe(call.args ?? {}, call) : [];
}

export function hasRecipe(tool: string): boolean {
  return tool in RECIPES;
}

/** A stream `step` frame → steps (only when it starts running). */
export function assistantStepToSteps(step: AssistantStep & { args?: Record<string, unknown> }): AgentStep[] {
  if (step.status !== 'running') return [];
  return toolCallToSteps({ tool: step.tool, args: step.args, label: step.label });
}

/**
 * Wraps chatStream handlers: each running tool step is queued on the cursor, in order, while the
 * original handlers keep working. Usage (phase 2, the desktop agent window):
 *   chatStream(body, followAgentStream(agentCursor, handlers), signal)
 */
export function followAgentStream(cursor: AgentCursorController, handlers: ChatStreamHandlers = {}): ChatStreamHandlers {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    ...handlers,
    onStep: (step) => {
      handlers.onStep?.(step);
      const steps = assistantStepToSteps(step);
      if (steps.length) queue = queue.then(() => cursor.run(steps)).catch(() => undefined);
    },
  };
}
