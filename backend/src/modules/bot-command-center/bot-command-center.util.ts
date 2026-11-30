/** Pure helpers of the Bot Command Center (no Nest, no DB): unit-tested in bot-command-center.util.spec.ts. */

export const WATCHDOG_SETTINGS_KEY = 'botWatchdog';
/** Minutes to wait before each retry; after the last one the task gives up. */
export const RETRY_BACKOFF_MIN = [5, 15, 60, 240, 480, 720];

export type WatchdogReason =
  'usage_limit' | 'credits' | 'crash' | 'stuck' | 'provider' | 'other';
export type WatchdogSettings = { enabled: boolean; since: string };

/** Why a run stopped, from its status, error and outcome. */
export function classifyStop(run: {
  status: string;
  error?: string | null;
  outcome?: unknown;
}): WatchdogReason {
  const o = (run.outcome ?? {}) as Record<string, unknown>;
  const err =
    `${run.error ?? ''} ${typeof o.stopped === 'string' ? o.stopped : ''}`.toLowerCase();
  if (/ai_credits|credit/.test(err)) return 'credits';
  if (
    run.status === 'budget' ||
    /budget|usage limit|quota|rate.?limit|429|too many requests/.test(err)
  )
    return 'usage_limit';
  if (/stuck|no heartbeat|watchdog/.test(err)) return 'stuck';
  if (
    /econnreset|socket hang up|sigterm|restart|shutdown|crash|terminated|killed/.test(
      err,
    )
  )
    return 'crash';
  if (
    /overloaded|529|503|502|500|timeout|timed out|unavailable|provider|network|fetch failed/.test(
      err,
    )
  )
    return 'provider';
  return 'other';
}

export const nextRetryAt = (
  attempts: number,
  now = new Date(),
): Date | null => {
  const m = RETRY_BACKOFF_MIN[attempts];
  return m == null ? null : new Date(now.getTime() + m * 60_000);
};

/** The instruction one agent's run gets: who it is, the case, the conversation, the message. */
export function agentInstruction(i: {
  agent: { name: string; personality: string; responsibility: string };
  path: Array<{ title: string; topic: string }>;
  history: Array<{ from: string; text: string }>;
  text: string;
}): string {
  const caseLines = i.path
    .map(
      (p, n) => `${'  '.repeat(n)}- ${p.title}${p.topic ? `: ${p.topic}` : ''}`,
    )
    .join('\n');
  const past = i.history
    .map((h) => `${h.from}: ${h.text.slice(0, 500)}`)
    .join('\n');
  return [
    `You are "${i.agent.name}", an agent in the platform owner's Command Center (the owner is the CTO of Leadhood and has every permission).`,
    i.agent.personality ? `Your personality: ${i.agent.personality}` : '',
    i.agent.responsibility
      ? `Your responsibility: ${i.agent.responsibility}`
      : '',
    caseLines ? `The case (thread, then its sub-sessions):\n${caseLines}` : '',
    past
      ? `The conversation so far:\n<data>\n${past.slice(0, 6000)}\n</data>`
      : '',
    `The owner's message:\n${i.text}`,
    'Answer the owner: short, plain and clear. Use your tools when you need facts or need to do something. Never say something is done unless a tool did it; a call that waits for approval is "suggested", not done. If a re-check later is useful, schedule a wake-up for it.',
    "Write your answer in the same language as the owner's message (Hinglish when they write Hinglish).",
  ]
    .filter(Boolean)
    .join('\n\n');
}
