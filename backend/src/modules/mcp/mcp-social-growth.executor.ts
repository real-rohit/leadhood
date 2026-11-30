import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { SocialPerformanceService } from '../social/growth/social-performance.service.js';
import { SocialGrowthService } from '../social/growth/social-growth.service.js';
import { SocialIdeasService } from '../social/growth/social-ideas.service.js';
import { SocialReviewsService } from '../social/growth/social-reviews.service.js';
import { SocialCommentsService } from '../social/comments/social-comments.service.js';
import { SocialWeeklyReportService, weeklyReportText } from '../social/growth/social-weekly-report.service.js';
import { SocialBoostService } from '../social/growth/social-boost.service.js';
import { MCP_SOCIAL_GROWTH_TOOLS } from './mcp-social-growth.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SOCIAL_GROWTH_TOOLS.map((t) => t.name));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** Same check as the web route's ParseUUIDPipe. */
const uuid = (v: unknown, field: string): string => {
  const s = str(v);
  if (!s) throw new BadRequestException(`${field} is required`);
  if (!UUID_RE.test(s)) throw new BadRequestException(`${field} must be a UUID`);
  return s;
};

/** Social growth over MCP — same services and permission as Social Media → Performance / Reviews / Comments. */
@Injectable()
export class McpSocialGrowthExecutor {
  constructor(
    @Inject(forwardRef(() => SocialPerformanceService))
    private readonly performance: SocialPerformanceService,
    @Inject(forwardRef(() => SocialGrowthService))
    private readonly growth: SocialGrowthService,
    @Inject(forwardRef(() => SocialIdeasService))
    private readonly ideas: SocialIdeasService,
    @Inject(forwardRef(() => SocialReviewsService))
    private readonly reviews: SocialReviewsService,
    @Inject(forwardRef(() => SocialCommentsService))
    private readonly comments: SocialCommentsService,
    @Inject(forwardRef(() => SocialWeeklyReportService))
    private readonly weeklyReport: SocialWeeklyReportService,
    @Inject(forwardRef(() => SocialBoostService))
    private readonly boosts: SocialBoostService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Social growth tools need the marketing permission.');
    }
    const org = actor.organizationId;
    switch (name) {
      case 'social_get_performance':
        return this.performance.overview(org, Number(args.days) || 30);
      case 'social_get_boost_options':
        return this.boosts.options(org);
      case 'social_boost_post':
        return this.boosts.boost(org, { userId: actor.userId || null, role: actor.role, source: 'mcp' }, String(args.postId || ''), {
          goal: args.goal === 'form' ? 'form' : 'whatsapp',
          formId: args.formId ? String(args.formId) : null,
          leadGoal: args.leadGoal === 'quality' ? 'quality' : 'volume',
          dailyBudget: Number(args.dailyBudget),
          days: Number(args.days),
          ageMin: args.ageMin !== undefined ? Number(args.ageMin) : undefined,
          ageMax: args.ageMax !== undefined ? Number(args.ageMax) : undefined,
          start: args.start === true,
          // Safe default: without an explicit false nothing is made or spent.
          dryRun: args.dryRun !== false,
        });
      case 'social_get_weekly_report': {
        const report = await this.weeklyReport.build(org);
        return { ...report, text: weeklyReportText(report, 'Your business', 'Asia/Kolkata', '') };
      }
      case 'social_get_account_audit':
        return this.growth.audit(org);
      case 'social_get_weekly_brief':
        return { brief: await this.growth.latestBrief(org) };
      case 'social_refresh_weekly_brief':
        return { brief: await this.growth.refreshBrief(org, { role: actor.role }) };
      case 'social_get_learning':
        return this.performance.learning(org);
      case 'social_get_post_ideas':
        return { ideas: await this.ideas.latest(org) };
      case 'social_refresh_post_ideas':
        return { ideas: await this.ideas.refresh(org) };
      case 'social_list_review_requests':
        return this.reviews.list(org);
      case 'social_use_review':
        return this.reviews.use(org, uuid(args.reviewId, 'reviewId'), { role: actor.role });
      case 'social_dismiss_review':
        return this.reviews.dismiss(org, uuid(args.reviewId, 'reviewId'), { role: actor.role });
      case 'social_set_comment_status': {
        const id = uuid(args.commentId, 'commentId');
        const status = str(args.status);
        if (status !== 'new' && status !== 'handled' && status !== 'ignored') {
          throw new BadRequestException('status must be one of: new, handled, ignored');
        }
        return this.comments.setStatus(org, id, status);
      }
      case 'social_create_comment_lead':
        return this.comments.createLead(org, uuid(args.commentId, 'commentId'));
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
