import { BadRequestException, Injectable } from '@nestjs/common';
import {
  DiscoveryRepairService,
  type RepairActor,
} from '../products/discovery/discovery-repair.service.js';
import { MCP_DISCOVERY_REPAIR_TOOLS } from './mcp-discovery-repair.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_DISCOVERY_REPAIR_TOOLS.map((t) => t.name));
const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** Discovery data repair over MCP: same service and owner / admin rule as the health panel. */
@Injectable()
export class McpDiscoveryRepairExecutor {
  constructor(private readonly repair: DiscoveryRepairService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private actor(a: McpActor): RepairActor {
    return { userId: a.userId || null, role: a.role };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const runId = () => {
      const id = str(args.runId);
      if (!id) throw new BadRequestException('runId is required');
      return id;
    };
    switch (name) {
      case 'get_discovery_data_report':
        return this.repair.dataReport(org);
      case 'estimate_product_reembed':
        return this.repair.estimateReembed(org);
      case 'start_product_reembed':
        if (args.confirm !== true)
          return {
            ...(await this.repair.estimateReembed(org)),
            started: false,
          };
        requireConfirm(args, name);
        return this.repair.startReembed(org, this.actor(actor), {
          confirm: true,
          perMinute: num(args.perMinute),
        });
      case 'list_product_reembed_runs':
        return this.repair.listRuns(org, num(args.limit) ?? 10);
      case 'stop_product_reembed':
        return this.repair.stopReembed(org, this.actor(actor), runId());
      case 'resume_product_reembed':
        requireConfirm(args, name);
        return this.repair.resumeReembed(org, this.actor(actor), runId());
      case 'purge_dead_product_vectors':
        if (args.confirm === true) requireConfirm(args, name);
        return this.repair.purgeDeadVectors(org, this.actor(actor), {
          confirm: args.confirm === true,
        });
      case 'fix_product_colours': {
        if (args.confirm === true) requireConfirm(args, name);
        const from = Array.isArray(args.from)
          ? args.from.filter((f): f is string => typeof f === 'string')
          : undefined;
        return this.repair.fixColours(org, this.actor(actor), {
          keep: str(args.keep),
          from,
          confirm: args.confirm === true,
        });
      }
    }
    throw new BadRequestException('Unknown tool');
  }
}
