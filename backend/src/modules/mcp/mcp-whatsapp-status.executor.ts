import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { WhatsappStatusService } from '../whatsapp-status/whatsapp-status.service.js';
import { MCP_WHATSAPP_STATUS_TOOLS } from './mcp-whatsapp-status.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_WHATSAPP_STATUS_TOOLS.map((t) => t.name));

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** undefined = not given, null = clear, string = set. */
const nullable = (args: Record<string, unknown>, key: string) =>
  key in args ? (args[key] === null ? null : str(args[key]) ?? null) : undefined;

/** WhatsApp Status planner over MCP — same service and permission as the web page. */
@Injectable()
export class McpWhatsappStatusExecutor {
  constructor(private readonly status: WhatsappStatusService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private need(args: Record<string, unknown>, key: string): string {
    const v = str(args[key]);
    if (!v) throw new BadRequestException(`${key} is required`);
    return v;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('The WhatsApp Status planner needs the marketing permission.');
    }
    const org = actor.organizationId;
    const user = actor.userId || null;
    switch (name) {
      case 'list_status_plans':
        return this.status.overview(org);
      case 'save_status_plan':
        return this.status.savePlan(org, user, this.need(args, 'whatsappInstanceId'), {
          enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          times: Array.isArray(args.times) ? (args.times as string[]) : undefined,
          days: Array.isArray(args.days) ? (args.days as number[]) : undefined,
          timezone: nullable(args, 'timezone'),
          materialTags: Array.isArray(args.materialTags) ? (args.materialTags as string[]) : undefined,
          mediaTypes: Array.isArray(args.mediaTypes) ? (args.mediaTypes as Array<'image' | 'video'>) : undefined,
          captionMode: str(args.captionMode) as 'none' | 'name' | 'description' | undefined,
          prioritizeHeygen: typeof args.prioritizeHeygen === 'boolean' ? args.prioritizeHeygen : undefined,
          alsoInstagramStory: typeof args.alsoInstagramStory === 'boolean' ? args.alsoInstagramStory : undefined,
          alsoFacebookStory: typeof args.alsoFacebookStory === 'boolean' ? args.alsoFacebookStory : undefined,
          alsoReels: typeof args.alsoReels === 'boolean' ? args.alsoReels : undefined,
          autoNewStock: typeof args.autoNewStock === 'boolean' ? args.autoNewStock : undefined,
          newStockCategoryIds: Array.isArray(args.newStockCategoryIds)
            ? (args.newStockCategoryIds as string[])
            : undefined,
          newStockCaption: nullable(args, 'newStockCaption'),
        }, actor.role);
      case 'list_status_posts':
        return this.status.listPosts(org, {
          whatsappInstanceId: str(args.whatsappInstanceId),
          upcoming: args.upcoming === true,
          limit: Number(args.limit) || 50,
        });
      case 'schedule_status_post':
        return this.status.addPost(org, user, {
          whatsappInstanceId: this.need(args, 'whatsappInstanceId'),
          materialId: str(args.materialId) ?? null,
          text: str(args.text) ?? null,
          backgroundColor: str(args.backgroundColor) ?? null,
          scheduledAt: str(args.scheduledAt),
        });
      case 'update_status_post':
        return this.status.updatePost(org, this.need(args, 'statusPostId'), {
          materialId: nullable(args, 'materialId'),
          text: nullable(args, 'text'),
          scheduledAt: str(args.scheduledAt),
        });
      case 'publish_status_post_now':
        return this.status.postNow(org, this.need(args, 'statusPostId'));
      case 'skip_status_post':
        return this.status.skipPost(org, this.need(args, 'statusPostId'));
      case 'list_status_replies':
        return this.status.listReplies(org, {
          whatsappInstanceId: str(args.whatsappInstanceId),
          statusPostId: str(args.statusPostId),
          limit: Number(args.limit) || 50,
        });
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
