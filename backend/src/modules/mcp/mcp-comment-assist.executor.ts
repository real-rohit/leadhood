import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { CommentAssistService } from '../social/comment-assist/comment-assist.service.js';
import { argText } from '../social/comment-assist/comment-assist.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MCP_COMMENT_ASSIST_TOOLS } from './mcp-comment-assist.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_COMMENT_ASSIST_TOOLS.map((t) => t.name));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Comment queue over MCP: same service and permission (marketing) as Social Media → Comment queue. */
@Injectable()
export class McpCommentAssistExecutor {
  constructor(private readonly assist: CommentAssistService) {}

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
        'The comment queue needs the marketing permission.',
      );
    }
    const org = actor.organizationId;
    const id = () => {
      const v = argText(args.id).trim();
      if (!UUID.test(v))
        throw new BadRequestException('id must be a comment queue item id');
      return v;
    };
    switch (name) {
      case 'get_comment_assist':
        return this.assist.overview(org);
      case 'update_comment_assist_settings':
        return this.assist.updateSettings(
          org,
          actor.role,
          definedOnly({
            enabled: args.enabled,
            hashtags: args.hashtags,
            includeCompetitors: args.includeCompetitors,
            dailyLimit: args.dailyLimit,
            guidance: args.guidance,
          }),
        );
      case 'list_comment_queue':
        return this.assist.list(org, {
          status: argText(args.status) || undefined,
          limit: Number(args.limit) || undefined,
        });
      case 'add_comment_post':
        return this.assist.add(org, actor.userId, {
          url: args.url,
          caption: args.caption,
          author: args.author,
        });
      case 'next_comment_post':
        return this.assist.next(org, actor.userId, {
          platform: argText(args.platform) || undefined,
        });
      case 'claim_comment_post':
        return this.assist.claim(org, actor.userId, id());
      case 'redraft_comment_post':
        return this.assist.redraft(org, actor.userId, id());
      case 'mark_comment_post':
        return this.assist.mark(org, actor.userId, id(), {
          result: args.result,
          text: args.text,
          author: args.author,
        });
      case 'find_comment_posts':
        return this.assist.discover(org, actor.role);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
