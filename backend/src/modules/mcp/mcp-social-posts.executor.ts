import { isDateString } from 'class-validator';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import type { SocialChannel } from '../../core/database/schema/social.js';
import { SocialPostsService } from '../social/social-posts.service.js';
import type {
  CreateSocialPostDto,
  ListSocialPostsQueryDto,
  UpdateSocialSettingsDto,
} from '../social/dto/social-post.dto.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MCP_SOCIAL_POST_TOOLS } from './mcp-social-posts.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SOCIAL_POST_TOOLS.map((t) => t.name));

const CHANNELS: SocialChannel[] = ['facebook', 'instagram', 'linkedin', 'youtube'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function uuid(v: unknown, label: string): string {
  const s = str(v);
  if (!s || !UUID.test(s)) throw new BadRequestException(`${label} must be a valid id (uuid)`);
  return s;
}

function bool(args: Record<string, unknown>, key: string): boolean | undefined {
  if (!(key in args) || args[key] === undefined) return undefined;
  if (typeof args[key] !== 'boolean') throw new BadRequestException(`${key} must be true or false`);
  return args[key] as boolean;
}

/** undefined = not given, otherwise a string up to max characters (null allowed when nullable). */
function text(
  args: Record<string, unknown>,
  key: string,
  max: number,
  nullable = false,
): string | null | undefined {
  if (!(key in args) || args[key] === undefined) return undefined;
  const v = args[key];
  if (v === null) {
    if (nullable) return null;
    throw new BadRequestException(`${key} must be text`);
  }
  if (typeof v !== 'string') throw new BadRequestException(`${key} must be text`);
  if (v.length > max) throw new BadRequestException(`${key} must be at most ${max} characters`);
  return v;
}

/** undefined = not given, null = clear (when nullable), otherwise a valid ISO date string. */
function date(args: Record<string, unknown>, key: string, nullable: boolean): string | null | undefined {
  if (!(key in args) || args[key] === undefined) return undefined;
  const v = args[key];
  if (v === null || v === '') {
    if (nullable) return null;
    throw new BadRequestException(`${key} must be an ISO date-time`);
  }
  if (typeof v !== 'string' || !isDateString(v.trim())) {
    throw new BadRequestException(`${key} must be an ISO date-time, e.g. 2026-11-05T10:00:00+05:30`);
  }
  return v.trim();
}

function int(v: unknown, key: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException(`${key} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

function idList(v: unknown, key: string, max: number): string[] {
  if (!Array.isArray(v)) throw new BadRequestException(`${key} must be a list of ids`);
  if (v.length > max) throw new BadRequestException(`${key} can have at most ${max} items`);
  return v.map((id, i) => uuid(id, `${key}[${i}]`));
}

/** Post body fields the same way CreateSocialPostDto / UpdateSocialPostDto validate them. */
function postFields(args: Record<string, unknown>): CreateSocialPostDto {
  const dto: CreateSocialPostDto = {};
  const caption = text(args, 'caption', 63206);
  if (caption !== undefined) dto.caption = caption as string;
  if (args.marketingMaterialIds !== undefined) {
    dto.media = idList(args.marketingMaterialIds, 'marketingMaterialIds', 10).map((marketingMaterialId) => ({
      marketingMaterialId,
    }));
  }
  if (args.targets !== undefined) {
    if (!Array.isArray(args.targets)) throw new BadRequestException('targets must be a list');
    if (args.targets.length > 20) throw new BadRequestException('targets can have at most 20 accounts');
    dto.targets = args.targets.map((raw, i) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new BadRequestException(`targets[${i}] must be { channel, instanceId }`);
      }
      const t = raw as Record<string, unknown>;
      const channel = str(t.channel) as SocialChannel | undefined;
      if (!channel || !CHANNELS.includes(channel)) {
        throw new BadRequestException(`targets[${i}].channel must be one of ${CHANNELS.join(', ')}`);
      }
      const target: { channel: SocialChannel; instanceId: string; captionOverride?: string | null } = {
        channel,
        instanceId: uuid(t.instanceId, `targets[${i}].instanceId`),
      };
      const override = text(t, 'captionOverride', 63206, true);
      if (override !== undefined) target.captionOverride = override;
      return target;
    });
  }
  const scheduledAt = date(args, 'scheduledAt', true);
  if (scheduledAt !== undefined) dto.scheduledAt = scheduledAt;
  const trackedLink = bool(args, 'trackedLink');
  if (trackedLink !== undefined) dto.trackedLink = trackedLink;
  if (args.placement !== undefined) {
    const placement = str(args.placement);
    if (placement !== 'feed' && placement !== 'story' && placement !== 'reel') {
      throw new BadRequestException('placement must be feed, story or reel');
    }
    dto.placement = placement;
  }
  const firstComment = text(args, 'firstComment', 2200, true);
  if (firstComment !== undefined) dto.firstComment = firstComment;
  if (args.productTags !== undefined) {
    if (!Array.isArray(args.productTags)) throw new BadRequestException('productTags must be a list');
    if (args.productTags.length > 5) throw new BadRequestException('productTags can have at most 5 products');
    dto.productTags = args.productTags.map((raw, i) => {
      const t = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const productId = str(t.productId);
      if (!productId) throw new BadRequestException(`productTags[${i}].productId is required`);
      const pos = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : undefined);
      return definedOnly({ productId, name: str(t.name), x: pos(t.x), y: pos(t.y) }) as {
        productId: string;
        name?: string;
        x?: number;
        y?: number;
      };
    });
  }
  return dto;
}

function settingsFields(args: Record<string, unknown>): UpdateSocialSettingsDto {
  const dto: UpdateSocialSettingsDto = {};
  const requireApproval = bool(args, 'requireApproval');
  if (requireApproval !== undefined) dto.requireApproval = requireApproval;
  const weeklyReport = bool(args, 'weeklyReport');
  if (weeklyReport !== undefined) dto.weeklyReport = weeklyReport;
  const trackedLinks = bool(args, 'trackedLinks');
  if (trackedLinks !== undefined) dto.trackedLinks = trackedLinks;
  const whatsappNumber = text(args, 'whatsappNumber', 30, true);
  if (whatsappNumber !== undefined) dto.whatsappNumber = whatsappNumber;
  if (args.opsDraftForms !== undefined) dto.opsDraftForms = idList(args.opsDraftForms, 'opsDraftForms', 20);
  if (args.reviewRequests !== undefined) {
    const raw = args.reviewRequests;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestException('reviewRequests must be an object');
    }
    const r = raw as Record<string, unknown>;
    const review: NonNullable<UpdateSocialSettingsDto['reviewRequests']> = {};
    const enabled = bool(r, 'enabled');
    if (enabled !== undefined) review.enabled = enabled;
    const delayDays = int(r.delayDays, 'reviewRequests.delayDays', 1, 30);
    if (delayDays !== undefined) review.delayDays = delayDays;
    const message = text(r, 'message', 1000);
    if (message !== undefined) review.message = message as string;
    if ('templateId' in r && r.templateId !== undefined) {
      review.templateId = r.templateId === null ? null : uuid(r.templateId, 'reviewRequests.templateId');
    }
    dto.reviewRequests = definedOnly(review);
  }
  return definedOnly(dto);
}

/** Social media posts over MCP — same service, permission and approval rules as Social Media → Posts. */
@Injectable()
export class McpSocialPostsExecutor {
  constructor(
    @Inject(forwardRef(() => SocialPostsService))
    private readonly posts: SocialPostsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Social posts need the marketing permission.');
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId || null, role: actor.role };
    switch (name) {
      case 'social_list_channels':
        return this.posts.listChannels(org);
      case 'social_get_settings':
        return this.posts.getSettings(org);
      case 'social_update_settings':
        return this.posts.updateSettings(org, who, settingsFields(args));
      case 'social_list_posts': {
        const query: ListSocialPostsQueryDto = {};
        const from = date(args, 'from', false);
        if (from) query.from = from;
        const to = date(args, 'to', false);
        if (to) query.to = to;
        const status = text(args, 'status', 500);
        if (status && status.trim()) query.status = status.trim();
        const limit = int(args.limit, 'limit', 1, 500);
        if (limit !== undefined) query.limit = limit;
        return this.posts.list(org, query);
      }
      case 'social_get_post':
        return this.posts.get(org, uuid(args.postId, 'postId'));
      case 'social_create_post':
        return this.posts.create(org, who, postFields(args));
      case 'social_update_post': {
        const id = uuid(args.postId, 'postId');
        return this.posts.update(org, id, definedOnly(postFields(args)));
      }
      case 'social_delete_post': {
        const id = uuid(args.postId, 'postId');
        requireConfirm(args, name);
        return this.posts.remove(org, id);
      }
      case 'social_submit_post': {
        const id = uuid(args.postId, 'postId');
        return this.posts.submit(org, who, id, date(args, 'scheduledAt', true));
      }
      case 'social_approve_post':
        return this.posts.approve(org, who, uuid(args.postId, 'postId'));
      case 'social_reject_post': {
        const id = uuid(args.postId, 'postId');
        const reason = text(args, 'reason', 2000);
        return this.posts.reject(org, who, id, (reason as string | undefined) ?? undefined);
      }
      case 'social_unschedule_post':
        return this.posts.unschedule(org, uuid(args.postId, 'postId'));
      case 'social_retry_post':
        return this.posts.retry(org, uuid(args.postId, 'postId'));
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
