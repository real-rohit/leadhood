import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MetaAudiencesService } from '../meta-ads/meta-audiences.service.js';
import { MCP_META_AUDIENCES_TOOLS } from './mcp-meta-audiences.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_META_AUDIENCES_TOOLS.map((t) => t.name));
const OWNERS = new Set(['owner', 'admin', 'super_admin']);

/**
 * Meta audiences over MCP (package M2): the same MetaAudiencesService as the REST API, found via ModuleRef
 * (strict: false) so McpModule does not import MetaAdsModule. Same roles as REST: reads for any member,
 * dry run / settings / sync / ad-set change for owner or admin.
 */
@Injectable()
export class McpMetaAudiencesExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get audiences(): MetaAudiencesService {
    return this.moduleRef.get(MetaAudiencesService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private owner(actor: McpActor, message: string) {
    if (!OWNERS.has(String(actor.role || '')))
      throw new ForbiddenException(message);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    switch (name) {
      case 'get_meta_audiences':
        return this.audiences.status(org);
      case 'get_meta_campaign_audiences':
        return this.audiences.campaignAudiences(org);
      case 'dry_run_meta_audiences':
        this.owner(actor, 'Only an owner or admin can run this');
        return this.audiences.dryRun(org, 'dry_run');
      case 'update_meta_audiences':
        this.owner(actor, 'Only an owner or admin can change Meta audiences');
        return this.audiences.updateSettings(org, args, actor.userId ?? null);
      case 'sync_meta_audiences':
        this.owner(actor, 'Only an owner or admin can sync Meta audiences');
        if (args.confirm !== true)
          throw new BadRequestException(
            'Confirm with the owner first (confirm: true)',
          );
        return this.audiences.syncNow(org, 'mcp');
      case 'exclude_meta_audience_in_ad_sets':
        this.owner(actor, 'Only an owner or admin can change ad sets');
        if (args.confirm !== true)
          throw new BadRequestException(
            'Confirm with the owner first (confirm: true)',
          );
        return this.audiences.excludeInActiveAdSets(org);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
