import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MCP_ONBOARDING_AGENT_TOOLS } from './mcp-onboarding-agent.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_ONBOARDING_AGENT_TOOLS.map((t) => t.name));

/** Provider token of OnboardingAgentService (onboarding/agent), so this file never imports it. */
export const ONBOARDING_AGENT = 'ONBOARDING_AGENT';

type Action = {
  type: 'goto_step' | 'confirm' | 'cancel' | 'undo' | 'skip';
  step?: string;
  changeId?: string;
};

/** The part of OnboardingAgentService MCP uses. */
export interface OnboardingAgentPort {
  getSession(actor: McpActor, channel: 'mcp'): Promise<unknown>;
  turn(
    actor: McpActor,
    body: { text?: string; action?: Action; channel: 'mcp' },
  ): Promise<unknown>;
  answer(
    actor: McpActor,
    input: { step: string; field: string; value: string; channel: 'mcp' },
  ): Promise<unknown>;
}

/**
 * Agent-led onboarding over MCP. Writes inside run as this caller (McpExecutorService.call), so the
 * AI Employees v2 gate and the role checks decide each one, the same as the chat panel.
 */
@Injectable()
export class McpOnboardingAgentExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get agent(): OnboardingAgentPort {
    return this.moduleRef.get<OnboardingAgentPort>(ONBOARDING_AGENT, {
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
      case 'get_onboarding_session':
        return this.agent.getSession(actor, 'mcp');
      case 'send_onboarding_message': {
        const text = str('text');
        if (!text) throw new BadRequestException('text is required');
        return this.agent.turn(actor, { text, channel: 'mcp' });
      }
      case 'update_onboarding_answer': {
        const step = str('step');
        const field = str('field');
        if (!step || !field || typeof args.value !== 'string')
          throw new BadRequestException('step, field and value are required');
        return this.agent.answer(actor, {
          step,
          field,
          value: args.value,
          channel: 'mcp',
        });
      }
      case 'goto_onboarding_step': {
        const step = str('step');
        if (!step) throw new BadRequestException('step is required');
        return this.agent.turn(actor, {
          action: { type: 'goto_step', step },
          channel: 'mcp',
        });
      }
      case 'confirm_onboarding_change': {
        if (typeof args.confirm !== 'boolean')
          throw new BadRequestException('confirm (true / false) is required');
        return this.agent.turn(actor, {
          action: { type: args.confirm ? 'confirm' : 'cancel' },
          channel: 'mcp',
        });
      }
      case 'undo_onboarding_change': {
        const changeId = str('changeId');
        return this.agent.turn(actor, {
          action: { type: 'undo', ...(changeId ? { changeId } : {}) },
          channel: 'mcp',
        });
      }
      default:
        throw new BadRequestException(`Unknown onboarding tool: ${name}`);
    }
  }
}
