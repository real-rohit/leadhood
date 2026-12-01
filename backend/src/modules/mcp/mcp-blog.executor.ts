import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { SiteBlogService, type PostInput } from '../sites/site-blog.service.js';
import { SiteBlogHealthService } from '../sites/site-blog-health.service.js';
import { SiteDomainService } from '../sites/site-domain.service.js';
import { SitesService } from '../sites/sites.service.js';
import { AiVisibilityService } from '../sites/ai-visibility.service.js';
import { AiPresenceService } from '../sites/ai-presence.service.js';
import { WebsiteCheckService } from '../website-check/website-check.service.js';
import { WebsiteApplyService } from '../website-check/website-apply.service.js';
import { BlogImportService } from '../website-check/blog-import.service.js';
import { BlogPublishService } from '../website-check/blog-publish.service.js';
import { MCP_BLOG_TOOLS } from './mcp-blog.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_BLOG_TOOLS.map((t) => t.name));

/** Link to edit a post in the Leadhood web app. */
const editUrl = (id: string) =>
  `${(process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '')}/dashboard/website/blog/${id}`;

/** The business blog over MCP (G11.4) — the same services and MANAGE_MARKETING permission as the app. */
@Injectable()
export class McpBlogExecutor {
  constructor(
    private readonly blog: SiteBlogService,
    private readonly health: SiteBlogHealthService,
    private readonly publish: BlogPublishService,
    private readonly domains: SiteDomainService,
    private readonly website: WebsiteApplyService,
    private readonly imports: BlogImportService,
    private readonly sites: SitesService,
    private readonly visibility: AiVisibilityService,
    private readonly presence: AiPresenceService,
    private readonly checks: WebsiteCheckService,
  ) {}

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
      throw new ForbiddenException('Your role cannot manage the blog.');
    }
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' && args[k].trim()
        ? args[k].trim()
        : undefined;
    const postId = () => {
      const id = str('postId');
      if (!id || !/^[0-9a-f-]{36}$/i.test(id))
        throw new BadRequestException('postId is required');
      return id;
    };
    const input = (): PostInput => {
      const out: PostInput = {};
      for (const k of [
        'title',
        'bodyHtml',
        'excerpt',
        'slug',
        'category',
        'focusKeyphrase',
        'seoTitle',
        'seoDescription',
      ] as const) {
        if (typeof args[k] === 'string')
          (out as Record<string, unknown>)[k] = args[k];
      }
      if (Array.isArray(args.tags))
        out.tags = (args.tags as unknown[]).map(String);
      return out;
    };
    const slim = <
      T extends { id: string; bodyHtml?: string; bodyJson?: unknown },
    >(
      p: T,
    ) => {
      const { bodyHtml: _b, bodyJson: _j, ...rest } = p;
      void _b;
      void _j;
      return { ...rest, editUrl: editUrl(p.id) };
    };

    switch (name) {
      case 'list_blog_posts': {
        const q = str('search')?.toLowerCase();
        const posts = await this.blog.list(org);
        return {
          items: posts
            .filter((p) => !q || p.title.toLowerCase().includes(q))
            .map(slim),
        };
      }
      case 'get_blog_post': {
        const p = await this.blog.get(org, postId());
        const { bodyJson: _j, ...rest } = p;
        void _j;
        return { ...rest, editUrl: editUrl(p.id) };
      }
      case 'create_blog_post': {
        const data = input();
        if (!data.title) throw new BadRequestException('title is required');
        return slim(await this.blog.create(org, actor.userId, data));
      }
      case 'update_blog_post':
        return slim(
          await this.blog.update(org, postId(), input(), {
            userId: actor.userId,
          }),
        );
      case 'publish_blog_post': {
        const mode = str('websiteMode');
        const out = await this.publish.publishEverywhere(
          org,
          postId(),
          { userId: actor.userId, role: actor.role },
          {
            at: str('at') ?? null,
            website: args.website === true,
            websiteMode:
              mode === 'publish' || mode === 'draft' ? mode : undefined,
            social: args.social === true,
          },
        );
        return { post: slim(out.post), results: out.results };
      }
      case 'update_blog_post_everywhere': {
        const out = await this.publish.updateEverywhere(org, postId());
        return { post: slim(out.post), results: out.results };
      }
      case 'unpublish_blog_post': {
        const id = postId();
        requireConfirm(args, 'unpublish_blog_post');
        const out = await this.publish.unpublishEverywhere(org, id, {
          website: args.website === true,
        });
        return { post: slim(out.post), results: out.results };
      }
      case 'get_blog_health':
        return this.health.health(org);
      case 'get_blog_post_performance':
        return this.health.performance(org, postId());
      case 'get_blog_publishing_settings':
        return this.publish.settings(org);
      case 'update_blog_publishing_settings': {
        const main = str('mainAddress');
        const mode = str('websiteMode');
        return this.publish.updateSettings(org, {
          mainAddress:
            main === 'website' || main === 'ventaiq' ? main : undefined,
          websiteMode:
            mode === 'draft' || mode === 'publish' ? mode : undefined,
          redirectToWebsite:
            typeof args.redirectToWebsite === 'boolean'
              ? args.redirectToWebsite
              : undefined,
          webhookUrl:
            args.webhookUrl === undefined
              ? undefined
              : (str('webhookUrl') ?? null),
          newSecret: args.newSecret === true,
        });
      }
      case 'get_ai_answers':
        return this.visibility.overview(org);
      case 'suggest_ai_questions':
        return this.visibility.suggestions(org);
      case 'add_ai_questions': {
        const list = Array.isArray(args.questions)
          ? (args.questions as unknown[]).filter(
              (q): q is string => typeof q === 'string',
            )
          : [];
        if (!list.length)
          throw new BadRequestException('questions are required');
        requireConfirm(args, 'add_ai_questions');
        return this.visibility.add(
          org,
          list.map((question) => ({ question, source: 'owner' as const })),
        );
      }
      case 'remove_ai_question': {
        const id = str('questionId');
        if (!id || !/^[0-9a-f-]{36}$/i.test(id))
          throw new BadRequestException('questionId is required');
        requireConfirm(args, 'remove_ai_question');
        return this.visibility.remove(org, id);
      }
      case 'check_ai_answers_now':
        requireConfirm(args, 'check_ai_answers_now');
        return this.visibility.checkNow(org);
      case 'get_website_ai_readiness':
        return this.checks.aiStatus(org);
      case 'check_website_for_ai': {
        requireConfirm(args, 'check_website_for_ai');
        const url = str('url') ?? (await this.checks.aiStatus(org)).siteUrl;
        if (!url) throw new BadRequestException('url is required');
        return this.checks.start(org, actor.userId ?? null, url);
      }
      case 'get_ai_listings':
        return this.presence.overview(org);
      case 'set_ai_listing': {
        const site = str('site');
        if (!site) throw new BadRequestException('site is required');
        const status = str('status');
        requireConfirm(args, 'set_ai_listing');
        return this.presence.set(org, site, {
          url: args.url === undefined ? undefined : (str('url') ?? null),
          status:
            status === 'todo' || status === 'listed' || status === 'skip'
              ? status
              : undefined,
        });
      }
      case 'check_ai_listings':
        return this.presence.checkAll(org);
      case 'get_ai_search_status':
        return this.sites.aiSearch(org);
      case 'set_ai_training': {
        const value = str('aiTraining');
        if (value !== 'allow' && value !== 'block')
          throw new BadRequestException('aiTraining must be allow or block');
        requireConfirm(args, 'set_ai_training');
        return this.sites.setAiTraining(org, value);
      }
      case 'get_site_domain':
        return this.domains.status(org);
      case 'set_site_domain': {
        const domain = str('domain');
        if (!domain) throw new BadRequestException('domain is required');
        requireConfirm(args, 'set_site_domain');
        return this.domains.set(
          org,
          domain,
          actor.role,
          str('mode') === 'path' ? 'path' : 'host',
        );
      }
      case 'check_site_domain':
        return this.domains.check(org);
      case 'remove_site_domain':
        requireConfirm(args, 'remove_site_domain');
        return this.domains.remove(org, actor.role);
      case 'get_blog_website':
        return {
          connection: await this.website.connection(org),
          lastImport: await this.imports.status(org),
        };
      case 'check_blog_website_connection':
        return this.website.test(org);
      case 'import_blog_posts_from_website':
        requireConfirm(args, 'import_blog_posts_from_website');
        return this.imports.start(org, actor.userId);
      default:
        throw new BadRequestException(`Unknown blog tool ${name}`);
    }
  }
}
