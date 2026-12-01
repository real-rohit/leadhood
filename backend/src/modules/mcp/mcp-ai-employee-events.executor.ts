import { BadRequestException, Injectable } from '@nestjs/common';
import { SubscriptionsService } from '../ai-employees/events/subscriptions.service.js';
import { MCP_AI_EMPLOYEE_EVENT_TOOLS } from './mcp-ai-employee-events.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_AI_EMPLOYEE_EVENT_TOOLS.map((t) => t.name));
const FIELDS = [
  'eventType',
  'filter',
  'instruction',
  'debounceSec',
  'maxWaitSec',
  'dailyCap',
] as const;

/** "Wakes up when…" over MCP: the same SubscriptionsService and permissions as the REST routes. */
@Injectable()
export class McpAiEmployeeEventsExecutor {
  constructor(private readonly subs: SubscriptionsService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: (actor.role || '').toLowerCase(),
    };
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : '';
    switch (name) {
      case 'list_ai_employee_event_types':
        return this.subs.eventTypes();
      case 'list_ai_employee_subscriptions':
        return this.subs.list(v, str('employeeId'));
      case 'save_ai_employee_subscription': {
        // Only the fields that were sent (a partial update never wipes saved fields).
        const patch = Object.fromEntries(
          FIELDS.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]),
        );
        if (str('subscriptionId'))
          return this.subs.save(v, {
            ...patch,
            subscriptionId: str('subscriptionId'),
          });
        if (!str('employeeId'))
          throw new BadRequestException(
            'Give employeeId to create a subscription, or subscriptionId to change one',
          );
        return this.subs.save(v, { ...patch, employeeId: str('employeeId') });
      }
      case 'delete_ai_employee_subscription':
        requireConfirm(args, 'delete_ai_employee_subscription');
        return this.subs.remove(v, str('subscriptionId'));
      case 'test_ai_employee_subscription':
        return this.subs.test(v, str('subscriptionId'));
      case 'get_ai_employee_subscription_replay':
        return this.subs.replay(v, str('subscriptionId'));
      case 'set_ai_employee_subscription_status':
        if (str('status') === 'live')
          requireConfirm(args, 'set_ai_employee_subscription_status');
        return this.subs.setStatus(v, str('subscriptionId'), str('status'));
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
