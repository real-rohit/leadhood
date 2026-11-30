import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AiEvalService,
  type EvalActor,
  type StartEvalInput,
} from '../ai-eval/ai-eval.service.js';
import { DiscoveryEvalService } from '../ai-eval/discovery/discovery-eval.service.js';
import {
  DISCOVERY_TOOL_NAMES,
  dispatchDiscoveryTool,
} from './mcp-discovery-eval.tools.js';
import { MCP_AI_EVAL_TOOLS } from './mcp-ai-eval.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_AI_EVAL_TOOLS.map((t) => t.name));
const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** AI test results over MCP: the same AiEvalService and owner / admin rule as the web page. */
@Injectable()
export class McpAiEvalExecutor {
  constructor(
    private readonly evals: AiEvalService,
    private readonly discovery: DiscoveryEvalService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private actor(a: McpActor): EvalActor {
    return { userId: a.userId || null, role: a.role, via: 'mcp' };
  }

  private runInput(args: Record<string, unknown>): StartEvalInput {
    return {
      replyPath: str(args.replyPath),
      patterns: Array.isArray(args.patterns)
        ? args.patterns.filter((p): p is string => typeof p === 'string')
        : undefined,
      limit: num(args.limit),
      repeats: num(args.repeats),
      budgetUsd: num(args.budgetUsd),
      note: str(args.note),
    };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (DISCOVERY_TOOL_NAMES.has(name))
      return dispatchDiscoveryTool(this.discovery, actor, name, args);
    const org = actor.organizationId;
    switch (name) {
      case 'get_ai_eval_overview':
        return this.evals.overview(this.actor(actor));
      case 'estimate_ai_eval_run':
        return this.evals.estimate(org, this.runInput(args));
      case 'start_ai_eval_run':
        requireConfirm(args, name);
        return this.evals.start(org, this.actor(actor), this.runInput(args));
      case 'list_ai_eval_runs':
        return this.evals.list(org, num(args.limit));
      case 'get_ai_eval_run': {
        const id = str(args.id);
        if (!id) throw new BadRequestException('id is required');
        return this.evals.get(org, id, {
          pattern: str(args.pattern),
          includeResults: args.includeResults !== false,
        });
      }
      case 'cancel_ai_eval_run': {
        const id = str(args.id);
        if (!id) throw new BadRequestException('id is required');
        return this.evals.cancel(org, this.actor(actor), id);
      }
    }
    throw new BadRequestException('Unknown tool');
  }
}
