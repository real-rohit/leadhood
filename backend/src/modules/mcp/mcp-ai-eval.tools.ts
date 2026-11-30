/**
 * AI test results over MCP (dispatched by McpAiEvalExecutor): the golden-set evaluation of the
 * sales chat (chat brain v3, P0), same service and rules as the web page "AI test results".
 */
import { MCP_DISCOVERY_EVAL_TOOLS } from './mcp-discovery-eval.tools.js';
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};

const PATTERNS =
  'form_question | skipped_question | repeat_reply | typo_as_product | forgets_context | followup_ignores_chat | handoff_loses_context | language_flip | slow_reply | staff_takeover | labelled_mistake';
const RUN_ARGS = {
  replyPath: S(
    "Which reply path to score: recorded (default, the replies today's chat really sent) | replay_draft (today's prompt drafted again now) | another id from get_ai_eval_overview",
  ),
  patterns: {
    type: 'array',
    items: { type: 'string' },
    description: `Only these failure patterns: ${PATTERNS}`,
  },
  limit: N(
    'At most this many scenarios, spread over the patterns (a cheaper smaller run)',
  ),
  repeats: N('Times each scenario is scored (1-5, default 3)'),
  budgetUsd: N(
    'Stop when the run has spent this much, USD (0.5-25, default 10)',
  ),
};

export const MCP_AI_EVAL_TOOLS: McpToolDef[] = [
  {
    name: 'get_ai_eval_overview',
    scope: 'ai.read',
    description:
      'AI test results: the golden test set the sales chat is scored on (version, number of scenarios per failure pattern, where they came from), the reply paths that can be scored, the grader model and the cost limits (25 USD per run and per day). Also says whether you may start a run (owner / admin).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'estimate_ai_eval_run',
    scope: 'ai.read',
    description:
      'Estimate what an AI test run would cost before starting it: scenarios, attempts, reply cost and grader cost in USD. Spends nothing.',
    inputSchema: obj(RUN_ARGS),
    annotations: READ,
  },
  {
    name: 'start_ai_eval_run',
    scope: 'ai.write',
    description:
      'Owner / admin only: start an AI test run. It scores a reply path on the golden test set, each scenario several times, with Claude Sonnet 5.5 as grader, and spends real AI money (stops at budgetUsd). Call estimate_ai_eval_run first, show the cost and get a yes, then call this with confirm=true. Returns the run id; read it with get_ai_eval_run.',
    inputSchema: obj({
      ...RUN_ARGS,
      note: S('Why this run (shown in the list)'),
      confirm: B('true after the person said yes to the cost'),
    }),
    annotations: WRITE,
  },
  {
    name: 'list_ai_eval_runs',
    scope: 'ai.read',
    description:
      'AI test runs, newest first: reply path, status (running | done | stopped_budget | cancelled | failed), score 0-100, pass-all-attempts rate, hard-limit failures (must be 0 before a new version goes live), cost and the score per failure pattern.',
    inputSchema: obj({ limit: N('Max runs (default 30)') }),
    annotations: READ,
  },
  {
    name: 'get_ai_eval_run',
    scope: 'ai.read',
    description:
      'One AI test run with its summary (score per pattern and per rubric item) and, unless includeResults=false, every scored attempt: the customer message, the reply, the must-do / must-not checks, hard-limit failures and the grader note. Filter with pattern.',
    inputSchema: obj(
      {
        id: S('Run id from list_ai_eval_runs'),
        pattern: S(`Only results of this pattern: ${PATTERNS}`),
        includeResults: B('Include every attempt (default true)'),
      },
      ['id'],
    ),
    annotations: READ,
  },
  {
    name: 'cancel_ai_eval_run',
    scope: 'ai.write',
    description:
      'Owner / admin only: stop a running AI test run after the attempts already started. Ask before you stop it.',
    inputSchema: obj({ id: S('Run id') }, ['id']),
    annotations: WRITE,
  },
  // Product search tests (D6): same page, "Product search tests" tab.
  ...MCP_DISCOVERY_EVAL_TOOLS,
];
