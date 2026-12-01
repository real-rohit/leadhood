/**
 * Product search tests over MCP (D6). The tools sit next to the chat test tools (mcp-ai-eval.tools.ts
 * spreads this list; McpAiEvalExecutor hands these names to dispatchDiscoveryTool), with the same
 * service and owner / admin rule as the "Product search tests" tab of the AI test results page.
 */
import { BadRequestException } from '@nestjs/common';
import type { McpToolDef } from './mcp-tools.catalog.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';
import { DISCOVERY_FAMILIES } from '../ai-eval/discovery/discovery-eval.types.js';
import type {
  DiscoveryEvalService,
  StartDiscoveryInput,
} from '../ai-eval/discovery/discovery-eval.service.js';

const S = (description: string) => ({ type: 'string', description });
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

const FAMILIES = DISCOVERY_FAMILIES.join(' | ');
const RUN_ARGS = {
  engine: S(
    'Which search engine to score: today (default, the live engine) | another id from get_product_search_test_overview',
  ),
  families: {
    type: 'array',
    items: { type: 'string' },
    description: `Only these case families: ${FAMILIES}`,
  },
  modality: S('Only text | photo | voice cases'),
  minConfidence: S(
    'Only cases whose label confidence is at least high | medium | low',
  ),
  limit: N('At most this many cases, spread over the families (a quicker run)'),
  budgetUsd: N('Stop when the run has spent this much, USD (0.1-5, default 2)'),
};

export const MCP_DISCOVERY_EVAL_TOOLS: McpToolDef[] = [
  {
    name: 'get_product_search_test_overview',
    scope: 'ai.read',
    description:
      'Product search tests: the discovery test set the product search is scored on (real customer requests: named stones, misspellings, colour, budget, use, thickness / finish, stones we do not stock, photos, voice notes, multi-turn), cases per family, how sure each label is, the engines that can be scored and the scoring rules. Also says whether you may start a run (owner / admin).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'estimate_product_search_test_run',
    scope: 'ai.read',
    description:
      'Estimate what a product search test run would cost (query embeddings and photo checks, USD) before starting it. Spends nothing.',
    inputSchema: obj(RUN_ARGS),
    annotations: READ,
  },
  {
    name: 'start_product_search_test_run',
    scope: 'ai.write',
    description:
      'Owner / admin only: run the product search test set through a search engine. Nothing is sent to any customer; it spends a little AI money (stops at budgetUsd). Call estimate_product_search_test_run first, show the cost and get a yes, then call this with confirm=true. Returns the run id; read it with get_product_search_test_run.',
    inputSchema: obj({
      ...RUN_ARGS,
      note: S('Why this run (shown in the list)'),
      confirm: B('true after the person said yes to the cost'),
    }),
    annotations: WRITE,
  },
  {
    name: 'list_product_search_test_runs',
    scope: 'ai.read',
    description:
      'Product search test runs, newest first: engine, status, score 0-100, right product first and in the top 3, wrong substitutions (offered something as the asked product when we do not have it), correct "we do not have it", must-have violations (colour, stone type, budget, thickness), photo cases apart, latency and cost.',
    inputSchema: obj({ limit: N('Max runs (default 30)') }),
    annotations: READ,
  },
  {
    name: 'get_product_search_test_run',
    scope: 'ai.read',
    description:
      'One product search test run: the summary (by family, photo kind, text / photo / voice, worst families) and, unless includeResults=false, every case: what the customer asked, the right answer, what the engine returned and which checks failed. Filter with family, or onlyFailed=true.',
    inputSchema: obj(
      {
        id: S('Run id from list_product_search_test_runs'),
        family: S(`Only cases of this family: ${FAMILIES}`),
        onlyFailed: B('Only cases that did not score 100'),
        includeResults: B('Include every case (default true)'),
      },
      ['id'],
    ),
    annotations: READ,
  },
  {
    name: 'cancel_product_search_test_run',
    scope: 'ai.write',
    description:
      'Owner / admin only: stop a running product search test run after the cases already started. Ask before you stop it.',
    inputSchema: obj({ id: S('Run id') }, ['id']),
    annotations: WRITE,
  },
];

export const DISCOVERY_TOOL_NAMES = new Set(
  MCP_DISCOVERY_EVAL_TOOLS.map((t) => t.name),
);

const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

function runInput(args: Record<string, unknown>): StartDiscoveryInput {
  const conf = str(args.minConfidence);
  return {
    engine: str(args.engine),
    families: Array.isArray(args.families)
      ? args.families.filter((f): f is string => typeof f === 'string')
      : undefined,
    modality: str(args.modality),
    minConfidence:
      conf === 'high' || conf === 'medium' || conf === 'low' ? conf : undefined,
    limit: num(args.limit),
    budgetUsd: num(args.budgetUsd),
    note: str(args.note),
  };
}

export async function dispatchDiscoveryTool(
  evals: DiscoveryEvalService,
  actor: McpActor,
  name: string,
  args: Record<string, unknown>,
) {
  const org = actor.organizationId;
  const who = {
    userId: actor.userId || null,
    role: actor.role,
    via: 'mcp' as const,
  };
  switch (name) {
    case 'get_product_search_test_overview':
      return evals.overview(who);
    case 'estimate_product_search_test_run':
      return evals.estimate(org, runInput(args));
    case 'start_product_search_test_run':
      requireConfirm(args, name);
      return evals.start(org, who, runInput(args));
    case 'list_product_search_test_runs':
      return evals.list(org, num(args.limit));
    case 'get_product_search_test_run': {
      const id = str(args.id);
      if (!id) throw new BadRequestException('id is required');
      return evals.get(org, id, {
        family: str(args.family),
        onlyFailed: args.onlyFailed === true,
        includeResults: args.includeResults !== false,
      });
    }
    case 'cancel_product_search_test_run': {
      const id = str(args.id);
      if (!id) throw new BadRequestException('id is required');
      return evals.cancel(org, who, id);
    }
  }
  throw new BadRequestException('Unknown tool');
}
