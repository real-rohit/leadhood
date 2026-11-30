import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MCP_PLAYBOOK_TOOLS } from './mcp-playbooks.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_PLAYBOOK_TOOLS.map((t) => t.name));

/** Provider token of PlaybookRunsService (browser-agent/playbooks), so this file never imports it. */
export const BROWSER_PLAYBOOK_RUNS = 'BROWSER_PLAYBOOK_RUNS';

/** The part of PlaybookRunsService MCP uses. */
export interface PlaybookRunsPort {
  list(actor: McpActor): Promise<unknown>;
  start(
    actor: McpActor,
    key: string,
    opts: { via: 'mcp'; userId?: string | null },
  ): Promise<unknown>;
  view(actor: McpActor, runId: string, opts: { via: 'mcp' }): Promise<unknown>;
  activeRunId(actor: McpActor, key: string): Promise<string | null>;
  doStep(
    actor: McpActor,
    runId: string,
    stepId: string,
    opts: {
      op: 'run' | 'done' | 'skip';
      input?: Record<string, unknown>;
      via: 'mcp';
    },
  ): Promise<unknown>;
  stop(actor: McpActor, runId: string): Promise<unknown>;
}

/**
 * Setup helpers over MCP. Every step runs as this caller, so the AI Employees v2 gate decides each
 * inner tool; secrets are refused (a person types them on the page); team steps from an AI become
 * owner holds (PlaybookRunsService).
 */
@Injectable()
export class McpPlaybooksExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get runs(): PlaybookRunsPort {
    return this.moduleRef.get<PlaybookRunsPort>(BROWSER_PLAYBOOK_RUNS, {
      strict: false,
    });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : '';
    switch (name) {
      case 'list_browser_playbooks':
        return this.runs.list(actor);
      case 'start_browser_playbook': {
        const key = str('key');
        if (!key) throw new BadRequestException('key is required');
        return this.runs.start(actor, key, {
          via: 'mcp',
          userId: str('userId') || null,
        });
      }
      case 'get_browser_playbook': {
        let runId = str('runId');
        if (!runId && str('key'))
          runId = (await this.runs.activeRunId(actor, str('key'))) ?? '';
        if (!runId)
          throw new NotFoundException(
            'No open run: give runId, or start it with start_browser_playbook',
          );
        return this.runs.view(actor, runId, { via: 'mcp' });
      }
      case 'do_browser_playbook_step': {
        const op = str('op');
        if (op !== 'run' && op !== 'done' && op !== 'skip')
          throw new BadRequestException('op must be run, done or skip');
        const runId = str('runId');
        const stepId = str('stepId');
        if (!runId || !stepId)
          throw new BadRequestException('runId and stepId are required');
        const input =
          args.input && typeof args.input === 'object'
            ? (args.input as Record<string, unknown>)
            : {};
        return this.runs.doStep(actor, runId, stepId, {
          op,
          input,
          via: 'mcp',
        });
      }
      case 'stop_browser_playbook': {
        const runId = str('runId');
        if (!runId) throw new BadRequestException('runId is required');
        return this.runs.stop(actor, runId);
      }
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
