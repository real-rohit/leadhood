import { IMPACT_RANGES, type ImpactActions, type ImpactCostBucket, type ImpactRange } from './assistant-impact.types.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function impactRange(raw: unknown): ImpactRange {
  const n = Number(raw);
  return (IMPACT_RANGES as readonly number[]).includes(n) ? (n as ImpactRange) : 7;
}

type ActionKind = Exclude<keyof ImpactActions, 'byTool' | 'total'>;

/** Which tools count as which kind of work. Anything else only shows in byTool. */
const KIND_OF: Record<string, ActionKind> = {
  log_lead_call: 'callsLogged',
  save_call_outcome: 'callsLogged',
  send_message: 'messagesSent',
  send_whatsapp_template: 'messagesSent',
  send_email: 'messagesSent',
  send_mailbox_email: 'messagesSent',
  send_marketing_material: 'messagesSent',
  ui_message_sent: 'messagesSent',
  send_product_message: 'productsSent',
  ui_products_sent: 'productsSent',
  complete_task: 'tasksCompleted',
  complete_followup: 'tasksCompleted',
  create_followup: 'followupsCreated',
};

export function actionKindOf(tool: string): ActionKind | null {
  return KIND_OF[tool] ?? null;
}

/** Sums tool counts into the action kinds; byTool most used first. */
export function summarizeActions(counts: Map<string, number>): ImpactActions {
  const out: ImpactActions = {
    callsLogged: 0,
    messagesSent: 0,
    productsSent: 0,
    tasksCompleted: 0,
    followupsCreated: 0,
    byTool: [],
    total: 0,
  };
  for (const [tool, count] of counts) {
    if (!count) continue;
    const kind = actionKindOf(tool);
    if (kind) out[kind] += count;
    out.total += count;
    out.byTool.push({ tool, count });
  }
  out.byTool.sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));
  return out;
}

export function addCount(map: Map<string, number>, key: string, n = 1) {
  map.set(key, (map.get(key) || 0) + n);
}

type ConfirmBlock = { tool?: unknown; summary?: unknown };
type ToolCall = { name?: unknown; arguments?: unknown };

/** One agent chat row, cut down in SQL: tool calls of the turn, user-side texts, confirm cards, done flags. */
export type ChatRowDigest = {
  user_id: string;
  created_at: string | Date;
  toolCalls: unknown;
  userTexts: unknown;
  confirms: unknown;
  doneOk: unknown;
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]).filter((x) => x && typeof x === 'object') : []);
const CONFIRM_PREFIX = '[Member tapped Confirm: ';

/** The CRM tool a model call stands for: run_tool → the tool it ran; find_tools is only a search. */
export function calledTool(call: ToolCall): string | null {
  const name = typeof call.name === 'string' ? call.name : '';
  if (!name || name === 'find_tools') return null;
  if (name !== 'run_tool') return name;
  try {
    const args = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments;
    return typeof args?.name === 'string' && args.name ? args.name : null;
  } catch {
    return null;
  }
}

/**
 * Tools the agent chat rows stand for, one entry per use: [userId, tool].
 * - Always: sends the member made from a card the agent opened ([Event: products_sent / message_sent]);
 *   those go through the app, never MCP.
 * - Only for rows `fromChat` (written before the audit log named the agent): tool calls of the turn,
 *   held actions the member confirmed (and that worked), call outcomes saved from the call popup.
 */
export function chatTools(rows: ChatRowDigest[], fromChat: (row: ChatRowDigest) => boolean): Array<[string, string]> {
  // A confirm card's summary → its tool, per member (the tap comes in a later row).
  const heldBy = new Map<string, string>();
  for (const r of rows) {
    for (const b of list<ConfirmBlock>(r.confirms)) {
      if (typeof b.tool === 'string' && typeof b.summary === 'string') heldBy.set(`${r.user_id}|${b.summary}`, b.tool);
    }
  }
  const out: Array<[string, string]> = [];
  for (const r of rows) {
    const old = fromChat(r);
    for (const text of strings(r.userTexts)) {
      if (text.startsWith('[Event: products_sent')) out.push([r.user_id, 'ui_products_sent']);
      if (text.startsWith('[Event: message_sent')) out.push([r.user_id, 'ui_message_sent']);
      if (!old) continue;
      if (text.startsWith('[Event: call with')) {
        out.push([r.user_id, 'log_lead_call']);
        if (text.includes(', follow-up ')) out.push([r.user_id, 'create_followup']);
      }
      if (text.startsWith(CONFIRM_PREFIX) && Array.isArray(r.doneOk) && r.doneOk.includes(true)) {
        const tool = heldBy.get(`${r.user_id}|${text.slice(CONFIRM_PREFIX.length, -1)}`);
        if (tool) out.push([r.user_id, tool]);
      }
    }
    if (!old) continue;
    // A held write runs only when confirmed; the tap counts it, not the call.
    const held = new Set(list<ConfirmBlock>(r.confirms).map((b) => (typeof b.tool === 'string' ? b.tool : '')));
    for (const call of list<ToolCall>(r.toolCalls)) {
      const tool = calledTool(call);
      if (tool && !held.has(tool)) out.push([r.user_id, tool]);
    }
  }
  return out;
}

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function perDay(count: number, days: number): number {
  if (!(days > 0)) return 0;
  return Math.round((count / days) * 100) / 100;
}

/**
 * Before = the `days` before switch-on (not before the member joined); after = switch-on → now.
 * Day counts are fractional, at least 1, so a member switched on this morning is not divided by 0.
 */
export function beforeAfterWindows(switchOn: Date, now: Date, days: number, joinedAt?: Date | null) {
  const earliest = new Date(switchOn.getTime() - days * DAY_MS);
  const beforeStart = joinedAt && joinedAt > earliest ? (joinedAt < switchOn ? joinedAt : switchOn) : earliest;
  const round = (ms: number) => (ms <= 0 ? 0 : Math.max(1, Math.round((ms / DAY_MS) * 10) / 10));
  return {
    beforeStart,
    beforeDays: round(switchOn.getTime() - beforeStart.getTime()),
    afterDays: round(now.getTime() - switchOn.getTime()),
  };
}

export function money(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Which kind of AI Agent work an `ai_usage_logs.operation_type` is (Impact page cost split). */
export function costBucket(op: string | null | undefined): ImpactCostBucket {
  const o = String(op || '');
  if (o === 'staff_assistant' || o === 'staff_assistant_chat') return 'chat';
  if (!o.startsWith('staff_assistant_')) return 'other';
  const rest = o.slice('staff_assistant_'.length);
  if (rest.startsWith('draft')) return 'drafts';
  if (rest.startsWith('assist')) return 'assist';
  if (rest.startsWith('coach')) return 'coach';
  if (rest.startsWith('call')) return 'calls';
  if (rest.startsWith('autopilot')) return 'autopilot';
  if (rest.startsWith('prep') || rest.startsWith('power')) return 'prep';
  if (rest.startsWith('memory')) return 'memory';
  if (rest.startsWith('restate') || rest.startsWith('directive')) return 'instructions';
  return 'other';
}

/** Add a cost row to a per-bucket map. */
export function addCost(map: Partial<Record<ImpactCostBucket, number>>, op: string | null | undefined, cost: number): void {
  if (!cost) return;
  const b = costBucket(op);
  map[b] = (map[b] || 0) + cost;
}

/** Rounded to 4 decimals, zero buckets dropped. */
export function roundCosts(map: Partial<Record<ImpactCostBucket, number>>): Partial<Record<ImpactCostBucket, number>> {
  const out: Partial<Record<ImpactCostBucket, number>> = {};
  for (const [k, v] of Object.entries(map)) {
    const r = money(Number(v) || 0);
    if (r > 0) out[k as ImpactCostBucket] = r;
  }
  return out;
}
