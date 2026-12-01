/**
 * The channel a request acts through when it is not the app itself — e.g. an
 * MCP client such as Claude acting with a member's key. Set once at the
 * channel's entry point (`runWithActorChannel`); writes deep in services read
 * it so records say how a change was made without threading a parameter
 * through every call. Outside any context → null (the app's own UI/jobs).
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export type ActorChannel = {
  /** Short channel key stored with records, e.g. 'mcp'. */
  via: string;
  /** Client on that channel, e.g. 'Claude'. */
  client: string | null;
  /**
   * AI Employees v2: set when an employee's run step is the cause, so every row written and every
   * job queued inside it can be stamped (`created_by_employee_id`, domain event cause, usage logs).
   */
  employeeId?: string;
  runId?: string;
  stepNo?: number;
  /** Hops from a human or schedule cause. */
  depth?: number;
};

const storage = new AsyncLocalStorage<ActorChannel>();

export function currentActorChannel(): ActorChannel | null {
  return storage.getStore() ?? null;
}

export function runWithActorChannel<T>(channel: ActorChannel, fn: () => T): T {
  return storage.run(channel, fn);
}

/** Display name for an MCP client type ('claude' → 'Claude'). */
export function mcpClientLabel(clientType?: string | null): string {
  const raw = (clientType || '').trim();
  if (!raw || raw === 'custom') return 'AI assistant';
  if (raw === 'chatgpt') return 'ChatGPT';
  if (raw === 'webmcp') return 'Browser AI';
  if (raw === 'assistant') return 'AI Agent';
  if (raw === 'capture') return 'Leadhood Capture';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}
