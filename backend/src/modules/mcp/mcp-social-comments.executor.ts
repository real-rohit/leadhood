import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { SocialCommentsService } from '../social/comments/social-comments.service.js';
import { MCP_SOCIAL_COMMENTS_TOOLS } from './mcp-social-comments.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SOCIAL_COMMENTS_TOOLS.map((t) => t.name));

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const record = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** Comment pipeline over MCP — same service and permission as Social Media → Comments. */
@Injectable()
export class McpSocialCommentsExecutor {
  constructor(
    @Inject(forwardRef(() => SocialCommentsService))
    private readonly comments: SocialCommentsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Social comments need the marketing permission.');
    }
    const org = actor.organizationId;
    switch (name) {
      case 'get_comment_pipeline_settings': {
        const [settings, numbers, handoffTemplate, lastBackfill] = await Promise.all([
          this.comments.getSettings(org),
          this.comments.handoffNumbers(org),
          this.comments.handoffTemplateStatus(org),
          this.comments.lastBackfill(org),
        ]);
        return { settings, whatsappNumbers: numbers, handoffTemplate, lastBackfill };
      }
      case 'update_comment_pipeline_settings': {
        const auto = record(args.autoReply);
        const handoff = record(args.whatsappHandoff);
        const mode = str(args.mode);
        const autoMode = str(auto?.mode);
        return this.comments.saveSettings(org, { role: actor.role }, {
          createLeads: bool(args.createLeads),
          mode: mode === 'all' || mode === 'intent' ? mode : undefined,
          autoReply: auto
            ? {
                enabled: bool(auto.enabled),
                mode: autoMode === 'ai' || autoMode === 'template' ? autoMode : undefined,
                publicText: typeof auto.publicText === 'string' ? auto.publicText : undefined,
                privateText: typeof auto.privateText === 'string' ? auto.privateText : undefined,
              }
            : undefined,
          whatsappHandoff: handoff
            ? { enabled: bool(handoff.enabled), instanceId: str(handoff.instanceId) }
            : undefined,
        });
      }
      case 'list_social_comments': {
        const status = str(args.status);
        const intent = str(args.intent);
        return this.comments.list(org, {
          status:
            status === 'new' || status === 'handled' || status === 'ignored' ? status : 'all',
          intent: intent === 'lead' || intent === 'question' || intent === 'other' ? intent : undefined,
          channel: args.channel === 'facebook' || args.channel === 'instagram' ? args.channel : undefined,
          kind: args.kind === 'comment' || args.kind === 'mention' ? args.kind : undefined,
          limit: Number(args.limit) || 50,
          offset: Number(args.offset) || 0,
        });
      }
      case 'reply_social_comment': {
        const id = str(args.commentId);
        if (!id) throw new BadRequestException('commentId is required');
        return this.comments.reply(org, actor.userId || null, id, {
          publicText: str(args.publicText),
          privateText: str(args.privateText),
        });
      }
      case 'backfill_social_comments':
        return this.comments.queueBackfill(org, { role: actor.role }, Number(args.days) || 7);
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
