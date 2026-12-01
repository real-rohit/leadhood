import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  CreativeLearningService,
  type CreativeActor,
} from '../meta-ads/creative-learning/creative-learning.service.js';
import { MCP_CREATIVE_LEARNING_TOOLS } from './mcp-creative-learning.tools.js';
import { requirePersonDecision, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CREATIVE_LEARNING_TOOLS.map((t) => t.name));
const PERSON_DECISIONS = new Set([
  'accept_meta_creative_proposal',
  'set_meta_creative_tag',
]);

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * Creative learning over MCP (package M3): the same CreativeLearningService as REST, found via
 * ModuleRef (strict: false) so McpModule does not import the module. Roles checked in the service.
 */
@Injectable()
export class McpCreativeLearningExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get svc(): CreativeLearningService {
    return this.moduleRef.get(CreativeLearningService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (PERSON_DECISIONS.has(name)) requirePersonDecision(name);
    const org = actor.organizationId;
    const who: CreativeActor = {
      userId: actor.userId ?? null,
      role: String(actor.role || ''),
      source: 'mcp',
    };
    switch (name) {
      case 'get_meta_creative_learning':
        return this.svc.overview(org, who, {
          days: typeof args.days === 'number' ? args.days : undefined,
        });
      case 'get_meta_creative':
        if (!s(args.adId)) throw new BadRequestException('adId is required');
        return this.svc.creative(org, who, s(args.adId));
      case 'get_meta_creative_report':
        return this.svc.latestReport(org, who);
      case 'run_meta_creative_report':
        return this.svc.runReport(org, who, { sync: args.sync !== false });
      case 'sync_meta_creatives':
        return this.svc.runSync(org, who);
      case 'set_meta_creative_tag':
        return this.svc.setTag(
          org,
          who,
          s(args.adId),
          s(args.key),
          s(args.value) || null,
          s(args.productId) || null,
        );
      case 'list_meta_creative_proposals':
        return this.svc.listProposals(org, who, s(args.status) || undefined);
      case 'accept_meta_creative_proposal':
        if (args.confirm !== true)
          throw new BadRequestException(
            'Show the proposal to the owner first, then call again with confirm true',
          );
        return this.svc.accept(org, who, s(args.id), {
          headline:
            typeof args.headline === 'string' ? args.headline : undefined,
          primaryText:
            typeof args.primaryText === 'string' ? args.primaryText : undefined,
        });
      case 'dismiss_meta_creative_proposal':
        return this.svc.dismiss(org, who, s(args.id), s(args.note) || null);
      case 'get_meta_creative_settings':
        return this.svc.getSettings(org, who);
      case 'update_meta_creative_settings':
        return this.svc.updateSettings(org, who, args ?? {});
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
