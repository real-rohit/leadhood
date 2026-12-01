import { BadRequestException, Injectable } from '@nestjs/common';
import {
  DiscoveryMediaService,
  type MediaActor,
} from '../products/discovery-v2/media/discovery-media.service.js';
import { parseTestBody } from '../products/discovery-v2/media/media-input.util.js';
import { ProductVideoIndexService } from '../products/discovery-v2/media/product-video-index.service.js';
import { MCP_DISCOVERY_MEDIA_TOOLS } from './mcp-discovery-media.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_DISCOVERY_MEDIA_TOOLS.map((t) => t.name));
const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** Photo / voice note / video search over MCP: the same services and owner / admin rules as the web. */
@Injectable()
export class McpDiscoveryMediaExecutor {
  constructor(
    private readonly media: DiscoveryMediaService,
    private readonly videos: ProductVideoIndexService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private actor(a: McpActor): MediaActor {
    return { userId: a.userId || null, role: a.role, via: 'mcp' };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const who = this.actor(actor);
    switch (name) {
      case 'get_discovery_media_settings':
        return this.media.getSettings(org);
      case 'update_discovery_media_settings': {
        const { confirm: _c, ...patch } = args;
        if (patch.enabled === true) requireConfirm(args, name);
        return this.media.updateSettings(org, who, patch);
      }
      case 'test_media_product_search':
        return this.media.testMedia({
          organizationId: org,
          ...parseTestBody(args),
        });
      case 'estimate_product_video_index':
        return this.videos.estimate(org, {
          onlyMissing: args.onlyMissing === true,
          limit: num(args.limit),
        });
      case 'start_product_video_index':
        if (args.dryRun !== true) requireConfirm(args, name);
        return this.videos.start(org, who, {
          dryRun: args.dryRun === true,
          budgetUsd: num(args.budgetUsd),
          onlyMissing: args.onlyMissing === true,
          limit: num(args.limit),
          productIds: Array.isArray(args.productIds)
            ? args.productIds.filter((x): x is string => typeof x === 'string')
            : undefined,
        });
      case 'get_product_video_index': {
        const id = str(args.id);
        return id ? this.videos.get(org, id) : this.videos.list(org);
      }
      case 'control_product_video_index': {
        const id = str(args.id);
        if (!id)
          throw new BadRequestException(
            'A required field is missing (see the tool description).',
          );
        if (args.action === 'pause') return this.videos.pause(org, who, id);
        if (args.action === 'resume') return this.videos.resume(org, who, id);
        if (args.action === 'cancel') return this.videos.cancel(org, who, id);
        throw new BadRequestException('action must be pause, resume or cancel');
      }
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
