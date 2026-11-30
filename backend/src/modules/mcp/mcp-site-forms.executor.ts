import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { sitePages } from '../../core/database/schema/sites.js';
import { SiteFormsService } from '../sites/site-forms.service.js';
import { SiteLandingService } from '../sites/site-landing.service.js';
import { SiteDomainService } from '../sites/site-domain.service.js';
import { SitesService } from '../sites/sites.service.js';
import { normalizeBlock, pagePath } from '../sites/site-blocks.util.js';
import { MCP_SITE_FORMS_TOOLS } from './mcp-site-forms.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SITE_FORMS_TOOLS.map((t) => t.name));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Website forms, CTAs, landing pages and domains over MCP — the same services and permissions as the app. */
@Injectable()
export class McpSiteFormsExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly sites: SitesService,
    private readonly forms: SiteFormsService,
    private readonly landing: SiteLandingService,
    private readonly domains: SiteDomainService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const can = (p: Permission) => hasEffectivePermission(actor.role, actor.grantedPermissions, p);
    if (name === 'list_form_submissions') {
      if (!can(Permission.MANAGE_LEADS) && !can(Permission.MANAGE_MARKETING))
        throw new ForbiddenException('Your role cannot see form submissions.');
    } else if (!can(Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('Your role cannot manage the website.');
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId, role: actor.role };
    const str = (k: string) => (typeof args[k] === 'string' && args[k].trim() ? (args[k] as string).trim() : undefined);
    const num = (k: string) => (typeof args[k] === 'number' ? (args[k] as number) : undefined);
    const id = (k: string) => {
      const v = str(k);
      if (!v || !UUID.test(v)) throw new BadRequestException(`${k} is required`);
      return v;
    };
    const obj = (k: string) => (args[k] && typeof args[k] === 'object' && !Array.isArray(args[k]) ? (args[k] as Record<string, unknown>) : undefined);
    const arr = (k: string) => (Array.isArray(args[k]) ? (args[k] as unknown[]) : undefined);

    switch (name) {
      case 'list_site_forms':
        return this.forms.list(org, num('days') ?? 30);
      case 'get_site_form':
        return this.forms.get(org, id('formId'));
      case 'create_site_form':
        return this.forms.create(org, actor.userId, {
          name: str('name'),
          fields: arr('fields'),
          settings: obj('settings'),
          routing: obj('routing'),
        });
      case 'update_site_form': {
        const status = str('status');
        return this.forms.update(org, id('formId'), {
          name: str('name'),
          fields: arr('fields'),
          settings: obj('settings'),
          routing: obj('routing'),
          status: status === 'active' || status === 'archived' ? status : undefined,
        });
      }
      case 'delete_site_form':
        requireConfirm(args, 'delete_site_form');
        return this.forms.remove(org, id('formId'), actor.role);
      case 'list_form_submissions':
        return this.forms.submissions(org, who, {
          formId: str('formId'),
          pageId: str('pageId'),
          days: num('days'),
          limit: num('limit'),
          offset: num('offset'),
        });
      case 'get_site_conversion':
        return this.forms.conversion(org, num('days') ?? 30);
      case 'list_landing_pages':
        return this.landing.list(org);
      case 'get_landing_page':
        return this.landing.get(org, id('pageId'));
      case 'generate_landing_page':
        return this.landing.generate(org, actor.userId, {
          goal: str('goal') ?? '',
          title: str('title'),
          formId: str('formId'),
          utmSource: str('utmSource'),
          utmMedium: str('utmMedium'),
          utmCampaign: str('utmCampaign'),
          useAi: args.useAi !== false,
        });
      case 'create_landing_page':
        return this.landing.create(org, {
          title: str('title'),
          slug: str('slug'),
          blocks: arr('blocks'),
          campaign: obj('campaign'),
        });
      case 'update_landing_page':
        return this.landing.update(org, id('pageId'), {
          title: str('title'),
          slug: str('slug'),
          blocks: arr('blocks'),
          campaign: obj('campaign'),
          seo: obj('seo') as never,
        });
      case 'publish_landing_page':
        requireConfirm(args, 'publish_landing_page');
        return this.landing.publish(org, id('pageId'), who);
      case 'unpublish_landing_page':
        requireConfirm(args, 'unpublish_landing_page');
        return this.landing.unpublish(org, id('pageId'), who);
      case 'delete_landing_page':
        requireConfirm(args, 'delete_landing_page');
        return this.landing.remove(org, id('pageId'), who);
      case 'list_site_pages':
        return this.pages(org);
      case 'add_site_cta_block':
        return this.addBlock(org, args);
      case 'list_site_domains':
        return this.domains.listDomains(org);
      case 'add_site_domain': {
        const domain = str('domain');
        if (!domain) throw new BadRequestException('domain is required');
        requireConfirm(args, 'add_site_domain');
        return this.domains.addDomain(org, domain, actor.role, str('pageId') ?? null);
      }
      case 'check_extra_site_domain':
        return this.domains.checkDomain(org, id('domainId'));
      case 'set_site_domain_page':
        return this.domains.setDomainPage(org, id('domainId'), str('pageId') ?? null, actor.role);
      case 'remove_extra_site_domain':
        requireConfirm(args, 'remove_extra_site_domain');
        return this.domains.removeDomain(org, id('domainId'), actor.role);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }

  private async pages(org: string) {
    const site = await this.sites.findSite(org);
    if (!site) throw new BadRequestException('No website yet — create one first');
    const rows = await this.database.db
      .select()
      .from(sitePages)
      .where(eq(sitePages.siteId, site.id))
      .orderBy(asc(sitePages.sortOrder), asc(sitePages.createdAt));
    return rows.map((p) => ({
      id: p.id,
      title: p.title,
      path: pagePath(p.slug),
      kind: p.kind,
      live: !p.hidden && Boolean(p.publishedBlocks),
      sections: p.blocks.map((b) => b.type),
    }));
  }

  private async addBlock(org: string, args: Record<string, unknown>) {
    const pageId = typeof args.pageId === 'string' ? args.pageId : '';
    const site = await this.sites.findSite(org);
    if (!site || !UUID.test(pageId)) throw new BadRequestException('pageId is required');
    const [page] = await this.database.db
      .select()
      .from(sitePages)
      .where(and(eq(sitePages.id, pageId), eq(sitePages.siteId, site.id)));
    if (!page) throw new BadRequestException('Page not found');
    const kind = args.kind === 'form' ? 'form' : 'cta_buttons';
    if (kind === 'form' && typeof args.formId === 'string') await this.forms.get(org, args.formId);
    const block = normalizeBlock({
      type: kind,
      heading: args.heading,
      text: args.text,
      buttons: args.buttons,
      formId: args.formId,
    });
    if (!block)
      throw new BadRequestException(kind === 'form' ? 'formId is required' : 'Give at least one valid button');
    const blocks = [...page.blocks];
    const at = typeof args.position === 'number' ? Math.max(0, Math.min(blocks.length, Math.round(args.position))) : blocks.length;
    blocks.splice(at, 0, block);
    await this.sites.updatePage(org, page.id, { blocks });
    return { ok: true, pageId: page.id, block, note: 'Saved to the draft; it goes live on the next publish.' };
  }
}
