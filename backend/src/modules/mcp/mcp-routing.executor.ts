import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  LeadRoutingService,
  type LeadRoutingRuleInput,
} from '../leads/routing/lead-routing.service.js';
import { MCP_ROUTING_TOOLS } from './mcp-routing.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_ROUTING_TOOLS.map((t) => t.name));
const MANAGERS = ['owner', 'admin', 'manager', 'super_admin'];

/** Lead Routing Rules over MCP — same service and role rule as the web Settings page. */
@Injectable()
export class McpRoutingExecutor {
  constructor(private readonly routing: LeadRoutingService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!MANAGERS.includes((actor.role || '').toLowerCase())) {
      throw new ForbiddenException(
        'Lead routing rules are for owners, admins and managers.',
      );
    }
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' && (args[k] as string).trim()
        ? (args[k] as string).trim()
        : undefined;
    switch (name) {
      case 'list_routing_rules':
        return this.routing.list(org);
      case 'get_routing_rule':
        return this.routing.get(org, str('ruleId')!);
      case 'preview_routing_rule':
        return this.routing.preview(org, {
          whenFilter: this.filterArg(args.whenFilter),
          unlessFilter: this.filterArg(args.unlessFilter),
        });
      case 'create_routing_rule':
        return this.routing.create(org, actor.userId, this.ruleInput(args));
      case 'update_routing_rule':
        return this.routing.update(org, str('ruleId')!, this.ruleInput(args));
      case 'reorder_routing_rules':
        return this.routing.reorder(
          org,
          Array.isArray(args.ruleIds) ? args.ruleIds.map(String) : [],
        );
      case 'delete_routing_rule':
        requireConfirm(args, 'delete_routing_rule');
        return this.routing.remove(org, str('ruleId')!);
      case 'test_routing_rule':
        return this.routing.explain(
          org,
          str('leadId')!,
          str('trigger') === 'escalated'
            ? 'escalated'
            : str('trigger') === 'stage_changed'
              ? 'stage_changed'
              : str('trigger') === 'ad_hot_lead'
                ? 'ad_hot_lead'
                : 'lead_created',
        );
      case 'get_routing_rule_hits':
        return this.routing.hits(
          org,
          str('ruleId')!,
          typeof args.limit === 'number' ? args.limit : 20,
        );
      default:
        throw new ForbiddenException(`Unknown routing tool ${name}`);
    }
  }

  /** filters may arrive as an object (AI filter spec) — the service wants it as JSON text. */
  private filterArg(raw: unknown): Record<string, unknown> | undefined {
    if (raw == null) return undefined;
    if (typeof raw === 'string') {
      try {
        return this.filterArg(JSON.parse(raw));
      } catch {
        return undefined;
      }
    }
    if (typeof raw !== 'object') return undefined;
    const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
    if (out.filters && typeof out.filters === 'object') {
      const spec = out.filters as Record<string, unknown>;
      // Accept the whole ai_filter_leads result ({filterSpec}) or just the spec.
      out.filters = JSON.stringify(
        spec.filterSpec ? spec.filterSpec : spec,
      );
    }
    return out;
  }

  private ruleInput(args: Record<string, unknown>): LeadRoutingRuleInput {
    const input: LeadRoutingRuleInput = {};
    if (typeof args.name === 'string') input.name = args.name;
    if (typeof args.enabled === 'boolean') input.enabled = args.enabled;
    if (Array.isArray(args.triggers)) input.triggers = args.triggers.map(String);
    if (args.whenFilter !== undefined) input.whenFilter = this.filterArg(args.whenFilter) ?? {};
    if (args.unlessFilter !== undefined) input.unlessFilter = this.filterArg(args.unlessFilter) ?? {};
    if (args.schedule && typeof args.schedule === 'object') {
      input.schedule = args.schedule as LeadRoutingRuleInput['schedule'];
    }
    if (Array.isArray(args.assignUserIds) || typeof args.strategy === 'string') {
      input.assign = {
        userIds: Array.isArray(args.assignUserIds) ? args.assignUserIds.map(String) : undefined,
        strategy: typeof args.strategy === 'string' ? args.strategy : undefined,
      };
    }
    if (typeof args.overrideOwner === 'boolean') input.overrideOwner = args.overrideOwner;
    return input;
  }
}
