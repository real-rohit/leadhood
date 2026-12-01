import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { SocialCommentsService } from '../social/comments/social-comments.service.js';
import { SocialDiscoveryService } from '../social/meta-suite/social-discovery.service.js';
import { SocialEngagementService } from '../social/meta-suite/social-engagement.service.js';
import { SocialInsightsService } from '../social/meta-suite/social-insights.service.js';
import { SocialShoppingService } from '../social/meta-suite/social-shopping.service.js';
import { MCP_SOCIAL_SUITE_TOOLS } from './mcp-social-suite.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SOCIAL_SUITE_TOOLS.map((t) => t.name));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function uuid(v: unknown, label: string): string {
  const s = str(v);
  if (!s || !UUID.test(s)) throw new BadRequestException(`${label} must be an id (uuid)`);
  return s;
}

/** Meta 360 social suite over MCP — same services and permission as the Social Media page. */
@Injectable()
export class McpSocialSuiteExecutor {
  constructor(
    @Inject(forwardRef(() => SocialInsightsService))
    private readonly insights: SocialInsightsService,
    @Inject(forwardRef(() => SocialDiscoveryService))
    private readonly discovery: SocialDiscoveryService,
    @Inject(forwardRef(() => SocialShoppingService))
    private readonly shopping: SocialShoppingService,
    @Inject(forwardRef(() => SocialEngagementService))
    private readonly engagement: SocialEngagementService,
    @Inject(forwardRef(() => SocialCommentsService))
    private readonly comments: SocialCommentsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Social Media tools need the marketing permission.');
    }
    const org = actor.organizationId;
    switch (name) {
      case 'get_social_insights': {
        const days = Number(args.days) || undefined;
        return args.refresh === true
          ? this.insights.refresh(org, days)
          : this.insights.overview(org, { days });
      }
      case 'search_instagram_hashtag':
        return this.discovery.searchHashtag(org, {
          hashtag: args.hashtag,
          kind: args.kind,
          refresh: args.refresh === true,
        });
      case 'lookup_instagram_account':
        return this.discovery.lookupAccount(org, {
          username: args.username,
          refresh: args.refresh === true,
        });
      case 'draft_post_from_public_post':
        return this.discovery.draftFromPost(org, { caption: args.caption, author: args.author });
      case 'get_instagram_shopping_status':
        return this.shopping.status(
          org,
          args.instanceId === undefined ? null : uuid(args.instanceId, 'instanceId'),
        );
      case 'search_instagram_shop_products':
        return this.shopping.searchProducts(org, {
          query: str(args.query) ?? null,
          instanceId: args.instanceId === undefined ? null : uuid(args.instanceId, 'instanceId'),
          catalogId: str(args.catalogId) ?? null,
        });
      case 'draft_social_comment_reply':
        return this.comments.draftReply(org, uuid(args.commentId, 'commentId'));
      case 'hide_social_comment':
        return this.engagement.setHidden(org, uuid(args.commentId, 'commentId'), args.hidden !== false);
      case 'delete_social_comment': {
        const id = uuid(args.commentId, 'commentId');
        requireConfirm(args, name);
        return this.engagement.remove(org, id);
      }
      case 'sync_social_mentions':
        return this.engagement.syncMentions(org);
      case 'get_dm_reply_window':
        return this.engagement.dmWindow(org, uuid(args.conversationId, 'conversationId'));
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
