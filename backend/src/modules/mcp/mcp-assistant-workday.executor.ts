import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AssistantCoachingService } from '../assistant/assistant-coaching.service.js';
import { AssistantContextService } from '../assistant/assistant-context.service.js';
import { AssistantPowerHourService } from '../assistant/assistant-power-hour.service.js';
import { CALL_OUTCOMES, type CallOutcome } from '../assistant/assistant.types.js';
import { MCP_ASSISTANT_WORKDAY_TOOLS } from './mcp-assistant-workday.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_ASSISTANT_WORKDAY_TOOLS.map((t) => t.name));
const WEEK = /^\d{4}-W\d{2}$/;

/** Power Hour + weekly coaching over MCP — same services and AI Agent gate as the web API. */
@Injectable()
export class McpAssistantWorkdayExecutor {
  constructor(
    private readonly powerHour: AssistantPowerHourService,
    private readonly coaching: AssistantCoachingService,
    private readonly context: AssistantContextService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const member = await this.context.member(actor.organizationId, actor.userId);
    if (!member?.aiAgent || member.blocked) throw new ForbiddenException('AI Agent is off for you');
    const v = { organizationId: actor.organizationId, userId: actor.userId, role: (actor.role || '').toLowerCase() };
    const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
    const week = WEEK.test(str('week')) ? str('week') : undefined;
    switch (name) {
      case 'start_agent_power_hour':
        return this.powerHour.start(v, typeof args.minutes === 'number' ? args.minutes : undefined);
      case 'get_agent_power_hour':
        return this.powerHour.current(v);
      case 'log_agent_power_hour_call': {
        if (args.skip === true) return this.powerHour.skip(v, str('sessionId'), str('leadId'));
        const outcome = str('outcome') as CallOutcome;
        if (!CALL_OUTCOMES.includes(outcome)) throw new BadRequestException(`outcome must be one of ${CALL_OUTCOMES.join(', ')}`);
        return this.powerHour.logCall(v, str('sessionId'), str('leadId'), outcome);
      }
      case 'end_agent_power_hour':
        return this.powerHour.end(v, str('sessionId'));
      case 'get_agent_coaching':
        return this.coaching.digest(v, week);
      case 'share_agent_coaching':
        return this.coaching.share(v, week);
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
