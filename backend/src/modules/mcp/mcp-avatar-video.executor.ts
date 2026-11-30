import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { AvatarRendersService } from '../video-studio/avatar/avatar-renders.service.js';
import { MCP_AVATAR_VIDEO_TOOLS } from './mcp-avatar-video.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_AVATAR_VIDEO_TOOLS.map((t) => t.name));
const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** Avatar videos over MCP — same service, permission and module switch as the web Video Studio. */
@Injectable()
export class McpAvatarVideoExecutor {
  constructor(private readonly renders: AvatarRendersService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (
      !hasEffectivePermission(
        actor.role,
        actor.grantedPermissions,
        Permission.MANAGE_MARKETING,
      )
    ) {
      throw new ForbiddenException(
        'Avatar videos need the marketing permission.',
      );
    }
    const org = actor.organizationId;
    switch (name) {
      case 'get_avatar_video_options':
        return this.renders.catalog(org);
      case 'create_avatar_video':
        return this.renders.create(org, actor.userId || null, {
          script: str(args.script) ?? '',
          avatarId: str(args.avatarId),
          backgroundId: str(args.backgroundId),
          aspect: str(args.aspect),
          quality: str(args.quality),
          voiceId: str(args.voiceId),
        });
      case 'get_avatar_video': {
        const id = str(args.id);
        if (!id || !/^[0-9a-f-]{36}$/i.test(id))
          throw new BadRequestException(
            'id is required (from create_avatar_video).',
          );
        return this.renders.get(org, id);
      }
      case 'list_avatar_videos':
        return this.renders.list(org);
      default:
        throw new BadRequestException(`Unknown avatar video tool: ${name}`);
    }
  }
}
