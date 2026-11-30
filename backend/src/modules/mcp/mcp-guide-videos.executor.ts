import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { GuideVideosService } from '../guide-videos/guide-videos.service.js';
import {
  MCP_GUIDE_VIDEO_ADMIN_TOOLS,
  MCP_GUIDE_VIDEO_TOOLS,
} from './mcp-guide-videos.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_GUIDE_VIDEO_TOOLS.map((t) => t.name));
export const GUIDE_VIDEO_ADMIN_TOOL_NAMES = new Set(MCP_GUIDE_VIDEO_ADMIN_TOOLS.map((t) => t.name));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function videoId(args: Record<string, unknown>): string {
  const id = typeof args.videoId === 'string' ? args.videoId.trim() : '';
  if (!UUID.test(id)) throw new BadRequestException('videoId is not valid');
  return id;
}

/** Only the guide fields (never confirm / videoId) go to the service parser. */
function fields(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of [
    'featureKey',
    'platform',
    'language',
    'title',
    'description',
    'chapter',
    'sortOrder',
    'durationSeconds',
    'videoKey',
    'videoUrl',
    'posterKey',
    'posterUrl',
  ]) {
    if (args[k] !== undefined) out[k] = args[k];
  }
  return out;
}

/** Guide videos over MCP: same service and Super Admin rule as the web Guide videos screen. */
@Injectable()
export class McpGuideVideosExecutor {
  constructor(private readonly guides: GuideVideosService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private async assertSuperAdmin(actor: McpActor) {
    // Unlocked through the Super Admin gate: already re-checked on this request by McpAuthService.
    if (actor.superAdmin && actor.superAdminElevationId) return;
    try {
      await this.guides.requireSuperAdmin(actor.userId);
    } catch {
      throw new ForbiddenException('Only Leadhood super admins can do this.');
    }
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (GUIDE_VIDEO_ADMIN_TOOL_NAMES.has(name)) await this.assertSuperAdmin(actor);
    switch (name) {
      case 'list_guide_videos': {
        if (args.all === true) {
          await this.assertSuperAdmin(actor);
          return this.guides.listAll({
            featureKey: args.featureKey,
            platform: args.platform,
            language: args.language,
          });
        }
        if (typeof args.featureKey === 'string' && args.featureKey.trim()) {
          return this.guides.listForFeature(args.featureKey, args.platform, args.language);
        }
        return this.guides.availableFeatures(args.platform);
      }
      case 'create_guide_video_upload':
        return this.guides.createUpload(actor.userId, {
          kind: args.kind,
          platform: args.platform,
          contentType: args.contentType,
          sizeBytes: args.sizeBytes,
        });
      case 'add_guide_video':
        requireConfirm(args, name);
        return this.guides.create(actor.userId, fields(args));
      case 'update_guide_video':
        requireConfirm(args, name);
        return this.guides.update(videoId(args), fields(args));
      case 'reorder_guide_videos':
        return this.guides.reorder({ items: args.items });
      case 'delete_guide_video':
        requireConfirm(args, name);
        return this.guides.remove(videoId(args));
      default:
        throw new BadRequestException('Unknown guide video tool');
    }
  }
}
