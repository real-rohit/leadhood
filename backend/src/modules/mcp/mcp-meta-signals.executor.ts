import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MetaSignalHealthService } from '../meta-ads/meta-signal-health.service.js';
import { MCP_META_SIGNALS_TOOLS } from './mcp-meta-signals.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_META_SIGNALS_TOOLS.map((t) => t.name));
const READERS = new Set(['owner', 'admin', 'manager', 'super_admin']);
const OWNERS = new Set(['owner', 'admin', 'super_admin']);

/**
 * Meta signals over MCP (package M0): the same MetaSignalHealthService as the REST API, found via
 * ModuleRef (strict: false) so McpModule does not import MetaAdsModule. Same roles as REST.
 */
@Injectable()
export class McpMetaSignalsExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get health(): MetaSignalHealthService {
    return this.moduleRef.get(MetaSignalHealthService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const role = String(actor.role || '');
    switch (name) {
      case 'get_meta_signal_health':
        if (!READERS.has(role))
          throw new ForbiddenException(
            'Only an owner, admin or manager can see this',
          );
        return this.health.health(
          actor.organizationId,
          typeof args.days === 'number' ? args.days : 90,
        );
      case 'get_lead_meta_signals': {
        if (!READERS.has(role))
          throw new ForbiddenException(
            'Only an owner, admin or manager can see this',
          );
        const leadId =
          typeof args.leadId === 'string' ? args.leadId.trim() : '';
        if (!leadId) throw new BadRequestException('leadId must be a lead id');
        return this.health.forLead(actor.organizationId, leadId);
      }
      case 'catch_up_meta_signals':
        if (!OWNERS.has(role))
          throw new ForbiddenException(
            'Only an owner or admin can change this',
          );
        return this.health.catchUp(actor.organizationId, {
          dryRun: args.dryRun !== false,
        });
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
