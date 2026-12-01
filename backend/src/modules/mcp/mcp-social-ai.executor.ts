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
import { SocialContentService } from '../social/content/social-content.service.js';
import type {
  ContentStrategyDto,
  UpdateContentProfileDto,
} from '../social/content/content.dto.js';
import { MarketingCampaignsService } from '../social/growth/marketing-campaigns.service.js';
import type { CampaignInput } from '../social/growth/marketing-campaigns.service.js';
import { MarketingOffersService } from '../social/growth/marketing-offers.service.js';
import type { OfferInput } from '../social/growth/marketing-offers.service.js';
import { CAMPAIGN_KINDS } from '../social/growth/marketing-campaigns.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MCP_SOCIAL_AI_TOOLS } from './mcp-social-ai.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SOCIAL_AI_TOOLS.map((t) => t.name));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHANNELS: readonly SocialChannel[] = ['facebook', 'instagram', 'linkedin', 'youtube'];

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

const record = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

function uuid(v: unknown, field: string): string {
  const s = str(v);
  if (!s || !UUID_RE.test(s)) throw new BadRequestException(`${field} must be a valid id`);
  return s;
}

/** Optional string with a max length (as the DTO's @IsString @MaxLength). */
function optString(v: unknown, field: string, max: number): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw new BadRequestException(`${field} must be text`);
  if (v.length > max) throw new BadRequestException(`${field} must be at most ${max} characters`);
  return v;
}

/** Like optString, but null is allowed (clears the value). */
function nullableString(v: unknown, field: string, max: number): string | null | undefined {
  if (v === null) return null;
  return optString(v, field, max);
}

function requiredString(v: unknown, field: string, max: number): string {
  const s = optString(v, field, max);
  if (s === undefined || !s.trim()) throw new BadRequestException(`${field} is required`);
  return s;
}

/** Optional integer in a range (as @IsInt @Min @Max). */
function optInt(v: unknown, field: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException(`${field} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

function optNumber(v: unknown, field: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) {
    throw new BadRequestException(`${field} must be a number from ${min} to ${max}`);
  }
  return n;
}

function optBool(v: unknown, field: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw new BadRequestException(`${field} must be true or false`);
  return v;
}

function optStringArray(v: unknown, field: string, maxItems?: number): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    throw new BadRequestException(`${field} must be a list of text`);
  }
  if (maxItems !== undefined && v.length > maxItems) {
    throw new BadRequestException(`${field} can have at most ${maxItems} items`);
  }
  return v as string[];
}

/** ISO date string (as @IsDateString); null clears when allowed. */
function dateArg(v: unknown, field: string, allowNull: boolean): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) {
    if (allowNull) return null;
    throw new BadRequestException(`${field} must be a date`);
  }
  if (typeof v !== 'string' || !v.trim() || !isDateString(v.trim())) {
    throw new BadRequestException(`${field} must be a date like 2026-11-30`);
  }
  return v.trim();
}

function strategyArg(v: unknown): ContentStrategyDto | undefined {
  if (v === undefined) return undefined;
  const s = record(v);
  if (!s) throw new BadRequestException('strategy must be an object');
  let formatWeights: Record<string, number> | undefined;
  if (s.formatWeights !== undefined) {
    const w = record(s.formatWeights);
    if (!w || Object.values(w).some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
      throw new BadRequestException('strategy.formatWeights must map format ids to numbers');
    }
    formatWeights = w as Record<string, number>;
  }
  let postingTimes: ContentStrategyDto['postingTimes'];
  if (s.postingTimes !== undefined) {
    if (!Array.isArray(s.postingTimes) || s.postingTimes.length > 21) {
      throw new BadRequestException('strategy.postingTimes must be a list of at most 21 times');
    }
    postingTimes = s.postingTimes.map((raw, i) => {
      const t = record(raw);
      const time = typeof t?.time === 'string' ? t.time.trim() : '';
      if (!t || !TIME_RE.test(time)) {
        throw new BadRequestException(`strategy.postingTimes[${i}].time must be HH:MM (24h)`);
      }
      const weekday = optInt(t.weekday, `strategy.postingTimes[${i}].weekday`, 0, 6);
      return weekday === undefined ? { time } : { weekday, time };
    });
  }
  let defaultTargets: ContentStrategyDto['defaultTargets'];
  if (s.defaultTargets === null) defaultTargets = null;
  else if (s.defaultTargets !== undefined) {
    if (!Array.isArray(s.defaultTargets)) {
      throw new BadRequestException('strategy.defaultTargets must be a list or null');
    }
    defaultTargets = s.defaultTargets.map((raw, i) => {
      const t = record(raw);
      const channel = str(t?.channel) as SocialChannel | undefined;
      if (!channel || !CHANNELS.includes(channel)) {
        throw new BadRequestException(
          `strategy.defaultTargets[${i}].channel must be one of ${CHANNELS.join(', ')}`,
        );
      }
      return { channel, instanceId: uuid(t?.instanceId, `strategy.defaultTargets[${i}].instanceId`) };
    });
  }
  const out = definedOnly({
    postsPerWeek: optInt(s.postsPerWeek, 'strategy.postsPerWeek', 0, 14),
    formats: optStringArray(s.formats, 'strategy.formats'),
    formatWeights,
    postingTimes,
    defaultTargets,
    language: optString(s.language, 'strategy.language', 120),
    voiceNotes: optString(s.voiceNotes, 'strategy.voiceNotes', 2000),
    currentOffers: optString(s.currentOffers, 'strategy.currentOffers', 2000),
    hashtags: optStringArray(s.hashtags, 'strategy.hashtags', 30),
    maxHashtags: optInt(s.maxHashtags, 'strategy.maxHashtags', 0, 30),
    maxEmoji: optInt(s.maxEmoji, 'strategy.maxEmoji', 0, 10),
  }) as ContentStrategyDto;
  // defaultTargets: null is a real value (all accounts), definedOnly keeps it.
  return out;
}

function campaignArgs(args: Record<string, unknown>): CampaignInput {
  const kind = optString(args.kind, 'kind', 64);
  if (kind !== undefined && !(CAMPAIGN_KINDS as readonly string[]).includes(kind)) {
    throw new BadRequestException(`kind must be one of ${CAMPAIGN_KINDS.join(', ')}`);
  }
  return definedOnly<CampaignInput>({
    name: optString(args.name, 'name', 120),
    kind,
    costInr: optInt(args.costInr, 'costInr', 0, 1_000_000_000),
    startsOn: dateArg(args.startsOn, 'startsOn', true),
    endsOn: dateArg(args.endsOn, 'endsOn', true),
    notes: nullableString(args.notes, 'notes', 1000),
    archived: optBool(args.archived, 'archived'),
  }) as CampaignInput;
}

function offerArgs(args: Record<string, unknown>): OfferInput {
  let productIds: string[] | undefined;
  if (args.productIds !== undefined) {
    const ids = optStringArray(args.productIds, 'productIds') ?? [];
    productIds = ids.map((id, i) => uuid(id, `productIds[${i}]`));
  }
  return definedOnly<OfferInput>({
    title: optString(args.title, 'title', 160),
    details: optString(args.details, 'details', 1000),
    occasion: nullableString(args.occasion, 'occasion', 80),
    startsAt: dateArg(args.startsAt, 'startsAt', true),
    endsAt: dateArg(args.endsAt, 'endsAt', true),
    productIds,
  }) as OfferInput;
}

/**
 * AI content engine, offline campaigns and offers over MCP — same services and permissions as
 * Social Media → AI planner / Campaigns / Offers (manage_marketing; the services add the
 * owner-or-admin checks for settings, voice examples and offers).
 */
@Injectable()
export class McpSocialAiExecutor {
  constructor(
    @Inject(forwardRef(() => SocialContentService))
    private readonly content: SocialContentService,
    @Inject(forwardRef(() => MarketingCampaignsService))
    private readonly marketingCampaigns: MarketingCampaignsService,
    @Inject(forwardRef(() => MarketingOffersService))
    private readonly offers: MarketingOffersService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Social Media AI, campaigns and offers need the marketing permission.');
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId, role: actor.role };
    switch (name) {
      case 'get_social_ai_profile':
        return this.content.getProfile(org);
      case 'update_social_ai_profile': {
        const dto = definedOnly<UpdateContentProfileDto>({
          strategy: strategyArg(args.strategy),
          bannedPhrases: optStringArray(args.bannedPhrases, 'bannedPhrases', 100),
          monthlyBudgetUsd: optNumber(args.monthlyBudgetUsd, 'monthlyBudgetUsd', 0, 10000),
          autoPlan: optBool(args.autoPlan, 'autoPlan'),
        }) as UpdateContentProfileDto;
        if (!Object.keys(dto).length) {
          throw new BadRequestException(
            'Give at least one of strategy, bannedPhrases, monthlyBudgetCredits or autoPlan',
          );
        }
        return this.content.updateProfile(org, who, dto);
      }
      case 'add_social_voice_example': {
        const text = requiredString(args.text, 'text', 2200);
        await this.content.addVoiceExamples(org, who, [text], 'manual');
        return this.content.getProfile(org);
      }
      case 'remove_social_voice_example': {
        requireConfirm(args, name);
        const index = optInt(args.index, 'index', 0, Number.MAX_SAFE_INTEGER);
        if (index === undefined) throw new BadRequestException('index is required');
        return this.content.removeVoiceExample(org, who, index);
      }
      case 'import_social_voice_examples':
        return this.content.importVoice(org, who);
      case 'run_social_ai_planner':
        return this.content.startPlanRun(
          org,
          definedOnly({
            days: optInt(args.days, 'days', 1, 28),
            count: optInt(args.count, 'count', 1, 14),
          }),
        );
      case 'draft_social_post_ai':
        return this.content.draftOne(
          org,
          definedOnly({
            brief: optString(args.brief, 'brief', 1000),
            format: optString(args.format, 'format', 64),
          }),
        );
      case 'rewrite_social_caption':
        return this.content.rewrite(org, {
          caption: requiredString(args.caption, 'caption', 5000),
          instruction: requiredString(args.instruction, 'instruction', 300),
        });
      case 'list_marketing_campaigns':
        return this.marketingCampaigns.list(org, args.archived === true);
      case 'create_marketing_campaign':
        return this.marketingCampaigns.create(org, actor.userId ?? null, campaignArgs(args));
      case 'update_marketing_campaign': {
        const id = uuid(args.campaignId, 'campaignId');
        return this.marketingCampaigns.update(org, id, campaignArgs(args));
      }
      case 'list_marketing_offers':
        return this.offers.list(org);
      case 'get_offer_ideas':
        return this.content.offerIdeas(org);
      case 'create_marketing_offer':
        return this.offers.create(org, { userId: actor.userId ?? null, role: actor.role }, offerArgs(args));
      case 'update_marketing_offer': {
        const id = uuid(args.offerId, 'offerId');
        return this.offers.update(org, { role: actor.role }, id, offerArgs(args));
      }
      case 'archive_marketing_offer': {
        requireConfirm(args, name);
        const id = uuid(args.offerId, 'offerId');
        return this.offers.archive(org, { role: actor.role }, id);
      }
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
