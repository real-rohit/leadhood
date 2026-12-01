import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MetaEngineService, type EngineActor } from '../meta-engine/meta-engine.service.js';
import { MCP_META_ENGINE_TOOLS } from './mcp-meta-engine.tools.js';
import { requirePersonDecision, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_META_ENGINE_TOOLS.map((t) => t.name));
const PERSON_DECISIONS = new Set(['approve_meta_engine_proposal', 'undo_meta_engine_change', 'update_meta_engine_settings']);
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * Meta engine over MCP (package M4): the same MetaEngineService as REST, found via ModuleRef
 * (strict: false) so McpModule does not import the module. Roles checked in the service.
 */
@Injectable()
export class McpMetaEngineExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get svc(): MetaEngineService {
    return this.moduleRef.get(MetaEngineService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (PERSON_DECISIONS.has(name)) requirePersonDecision(name);
    const org = actor.organizationId;
    const who: EngineActor = { userId: actor.userId ?? null, role: String(actor.role || ''), source: 'mcp' };
    switch (name) {
      case 'get_meta_engine_report':
        return this.svc.report(org, who);
      case 'list_meta_engine_runs':
        return this.svc.runs(org, who, typeof args.limit === 'number' ? args.limit : 20);
      case 'get_meta_engine_run':
        return this.svc.getRun(org, who, s(args.runId));
      case 'list_meta_engine_proposals':
        return this.svc.proposals(org, who);
      case 'approve_meta_engine_proposal':
        if (args.confirm !== true) throw new BadRequestException('Show the proposal to the owner first, then call again with confirm true');
        return this.svc.approve(org, who, s(args.proposalId));
      case 'reject_meta_engine_proposal':
        return this.svc.reject(org, who, s(args.proposalId), s(args.note) || null);
      case 'get_meta_engine_settings':
        return this.svc.getSettings(org, who);
      case 'update_meta_engine_settings':
        return this.svc.updateSettings(org, who, args ?? {});
      case 'run_meta_engine':
        return this.svc.run(org, who, { dryRun: args.dryRun !== false, trigger: 'mcp' });
      case 'undo_meta_engine_change':
        if (args.confirm !== true) throw new BadRequestException('Show the change to the owner first, then call again with confirm true');
        return this.svc.undo(org, who, s(args.changeId));
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
