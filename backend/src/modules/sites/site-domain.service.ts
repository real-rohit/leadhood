import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, isNotNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  sitePages,
  sites,
  type SiteDomainState,
} from '../../core/database/schema/sites.js';
import {
  siteDomains,
  type SiteDomainRow,
} from '../../core/database/schema/site_forms.js';
import { pagePath } from './site-blocks.util.js';

/** Extra domains a site can have besides its main one (landing pages, campaigns). */
export const MAX_EXTRA_DOMAINS = 10;
import { safeFetch, safeRequest } from '../website-check/safe-fetch.util.js';
import { isSocialApprover } from '../social/social.util.js';
import { sitePublicCacheKey } from './site-blog.service.js';
import { orgAppDomains } from '../../core/database/schema/app_domains.js';
import { AppDomainService } from '../app-domains/app-domain.service.js';
import {
  BLOG_PATH,
  DOMAIN_VERIFY_PATH,
  checkBlogProxy,
  checkDns,
  dnsHostLabel,
  domainToken,
  isApexDomain,
  nextDomainState,
  normalizeDomain,
  systemResolver,
  traefikConfig,
  txtName,
  type DnsResolver,
  type HttpGet,
} from './site-domain.util.js';

export type DomainMode = 'host' | 'path';
const modeOf = (state: SiteDomainState | null | undefined): DomainMode =>
  state?.mode === 'path' ? 'path' : 'host';

type SiteRow = typeof sites.$inferSelect;

/** G11.6: the site on the business's own domain (see site-domain.util.ts). */
@Injectable()
export class SiteDomainService {
  private readonly logger = new Logger(SiteDomainService.name);
  /** Swapped in tests. */
  resolver: DnsResolver = systemResolver;
  httpsServesSite: (domain: string, token: string) => Promise<boolean> = async (
    domain,
    token,
  ) => {
    try {
      const res = await safeRequest(`https://${domain}${DOMAIN_VERIFY_PATH}`, {
        timeoutMs: 10_000,
        headers: { accept: 'text/plain' },
      });
      return res.status === 200 && res.text.trim() === token;
    } catch {
      return false;
    }
  };
  /** G11.6 'path' mode: reads a page of the company's site (follows redirects). Swapped in tests. */
  httpGet: HttpGet = async (url) => {
    const page = await safeFetch(url);
    return { status: page.status, text: page.body ?? '' };
  };

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    /** White-label CRM domains share the Traefik list (one HTTP provider). */
    @Optional() private readonly appDomains?: AppDomainService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get root() {
    return (process.env.SITES_ROOT_DOMAIN || '').trim().toLowerCase();
  }

  /** Custom domains get certificates only once Traefik reads our config (one-time setup). */
  get certificatesOn() {
    return Boolean(process.env.CUSTOM_DOMAINS_TRAEFIK_SERVICE);
  }

  private appHosts() {
    return [process.env.FRONTEND_URL, process.env.API_URL, 'ventaiq.ai', 'ventaiq.si']
      .filter(Boolean)
      .map((u) => {
        try {
          return new URL(String(u)).hostname;
        } catch {
          return String(u);
        }
      });
  }

  private async siteOf(organizationId: string): Promise<SiteRow> {
    const [site] = await this.db
      .select()
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (!site)
      throw new NotFoundException(
        'Create your website first, then add a domain',
      );
    return site;
  }

  private target(site: Pick<SiteRow, 'subdomain'>) {
    return this.root ? `${site.subdomain}.${this.root}` : null;
  }

  private async view(site: SiteRow) {
    const domain = site.customDomain;
    const state = site.domainState ?? {};
    const token = domainToken(site.id);
    const target = this.target(site);
    // company.com can't take a CNAME: the owner needs the server's address for an A record.
    const ips =
      domain && target && isApexDomain(domain)
        ? await this.resolver.a(target)
        : [];
    const mode = modeOf(state);
    return {
      domain,
      /** host: the whole site on the domain; path: only the blog, at domain/blog. */
      mode,
      blogUrl:
        domain && mode === 'path' ? `https://${domain}${BLOG_PATH}` : null,
      /** Where the company's server forwards /blog and /_next/ (path mode). */
      forwardTo: target ? `https://${target}` : null,
      status: domain ? (state.status ?? 'waiting_dns') : null,
      problem: domain ? (state.problem ?? null) : null,
      checkedAt: state.checkedAt ?? null,
      liveAt: state.liveAt ?? null,
      /** What the owner adds at their DNS provider. */
      dns: domain
        ? {
            apex: isApexDomain(domain),
            host: dnsHostLabel(domain),
            cname: { name: domain, value: target },
            a: { name: domain, values: ips },
            txt: {
              name: txtName(domain),
              host:
                dnsHostLabel(domain) === '@'
                  ? '_ventaiq'
                  : `_ventaiq.${dnsHostLabel(domain)}`,
              value: token,
            },
          }
        : null,
      ventaiqAddress: target,
      published: site.status === 'published',
      certificatesOn: this.certificatesOn,
    };
  }

  async status(organizationId: string) {
    return this.view(await this.siteOf(organizationId));
  }

  async set(
    organizationId: string,
    input: string,
    role: string,
    mode: DomainMode = 'host',
  ) {
    if (!isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change the website domain',
      );
    const site = await this.siteOf(organizationId);
    const parsed = normalizeDomain(input, {
      sitesRoot: this.root,
      appHosts: this.appHosts(),
    });
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    const { domain } = parsed;
    const [taken] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.customDomain, domain), ne(sites.id, site.id)));
    if (taken || (await this.extraTaken(domain)))
      throw new ConflictException(
        'Another Leadhood website already uses this domain',
      );
    const [appTaken] = await this.db
      .select({ id: orgAppDomains.id })
      .from(orgAppDomains)
      .where(eq(orgAppDomains.domain, domain));
    if (appTaken)
      throw new ConflictException(
        'This domain already opens your Leadhood app. Use another name, like blog.yourcompany.com',
      );
    if (site.customDomain === domain && modeOf(site.domainState) === mode)
      return this.check(organizationId);
    const state: SiteDomainState = {
      status: 'waiting_dns',
      mode,
      addedAt: new Date().toISOString(),
    };
    await this.db
      .update(sites)
      .set({ customDomain: domain, domainState: state, updatedAt: new Date() })
      .where(eq(sites.id, site.id));
    await this.invalidate(site.subdomain);
    return this.check(organizationId);
  }

  async remove(organizationId: string, role: string) {
    if (!isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change the website domain',
      );
    const site = await this.siteOf(organizationId);
    await this.db
      .update(sites)
      .set({ customDomain: null, domainState: {}, updatedAt: new Date() })
      .where(eq(sites.id, site.id));
    await this.invalidate(site.subdomain);
    return this.view({ ...site, customDomain: null, domainState: {} });
  }

  /** Checks DNS and HTTPS now and saves where the setup stands. */
  async check(organizationId: string) {
    const site = await this.siteOf(organizationId);
    return this.view(await this.checkSite(site));
  }

  private async checkSite(site: SiteRow): Promise<SiteRow> {
    const domain = site.customDomain;
    const target = this.target(site);
    if (!domain) return site;
    const token = domainToken(site.id);
    if (modeOf(site.domainState) === 'path')
      return this.checkPath(site, domain, token);
    const dns = target
      ? await checkDns(domain, target, token, this.resolver)
      : {
          ok: false as const,
          problem: 'Website addresses are not set up on this server.',
        };
    // HTTPS is tried only once DNS is right and Traefik can get a certificate.
    const httpsOk =
      dns.ok && this.certificatesOn
        ? await this.httpsServesSite(domain, token)
        : false;
    const prev = site.domainState ?? {};
    let next = nextDomainState(prev, dns, httpsOk, new Date());
    if (
      dns.ok &&
      !httpsOk &&
      !this.certificatesOn &&
      next.status === 'certificate'
    )
      next = {
        ...next,
        problem:
          'DNS is right. Leadhood is switching on certificates for own domains; this finishes on its own.',
      };
    await this.db
      .update(sites)
      .set({ domainState: next })
      .where(eq(sites.id, site.id));
    if (prev.status !== next.status) await this.invalidate(site.subdomain);
    return { ...site, domainState: next };
  }

  /** 'path' mode: the company's server forwards domain/blog (and /_next/) to this site. */
  private async checkPath(
    site: SiteRow,
    domain: string,
    token: string,
  ): Promise<SiteRow> {
    const result = await checkBlogProxy(domain, token, this.httpGet);
    const prev = site.domainState ?? {};
    const next: SiteDomainState = {
      ...nextDomainState(prev, result, result.ok, new Date()),
      mode: 'path',
    };
    await this.db
      .update(sites)
      .set({ domainState: next })
      .where(eq(sites.id, site.id));
    if (prev.status !== next.status) await this.invalidate(site.subdomain);
    return { ...site, domainState: next };
  }

  /** Re-checks every site with a domain (the sites queue runs this every 10 minutes). */
  async recheckAll(): Promise<number> {
    const rows = await this.db
      .select()
      .from(sites)
      .where(isNotNull(sites.customDomain));
    let checked = 0;
    for (const site of rows) {
      try {
        await this.checkSite(site);
        checked++;
      } catch (err) {
        this.logger.warn(
          `Domain check failed for ${site.customDomain}: ${(err as Error).message}`,
        );
      }
    }
    const extras = await this.db
      .select({ row: siteDomains, subdomain: sites.subdomain })
      .from(siteDomains)
      .innerJoin(sites, eq(sites.id, siteDomains.siteId));
    for (const { row, subdomain } of extras) {
      try {
        await this.checkExtraRow(row, subdomain);
        checked++;
      } catch (err) {
        this.logger.warn(
          `Domain check failed for ${row.domain}: ${(err as Error).message}`,
        );
      }
    }
    return checked;
  }

  /**
   * The site a host name serves (the frontend's proxy asks). Answers once DNS is right, so the
   * certificate check and the verify file work before the domain goes live.
   */
  async byHost(host: string) {
    const domain = String(host || '')
      .toLowerCase()
      .split(':')[0]
      .replace(/\.$/, '');
    if (!domain) throw new NotFoundException();
    const [site] = await this.db
      .select({
        subdomain: sites.subdomain,
        status: sites.status,
        domainState: sites.domainState,
      })
      .from(sites)
      .where(eq(sites.customDomain, domain));
    if (!site) return this.byExtraHost(domain);
    const status = site?.domainState?.status;
    // A blog at company.com/blog arrives through the Leadhood address, never by this host.
    if (
      !site ||
      modeOf(site.domainState) === 'path' ||
      (status !== 'live' && status !== 'certificate')
    )
      throw new NotFoundException();
    return { subdomain: site.subdomain, live: status === 'live' };
  }

  /** The site's live domain (its Leadhood address redirects there) and its domain token. */
  async publicDomain(subdomain: string) {
    const [site] = await this.db
      .select({
        id: sites.id,
        customDomain: sites.customDomain,
        domainState: sites.domainState,
      })
      .from(sites)
      .where(eq(sites.subdomain, subdomain.toLowerCase()));
    if (!site) throw new NotFoundException();
    const live = site.domainState?.status === 'live';
    const path = modeOf(site.domainState) === 'path';
    return {
      /** The whole site lives here (the Leadhood address redirects there). */
      domain: live && !path ? site.customDomain : null,
      /** G11.6: the blog lives at this origin + /blog (canonicals point there; no redirect). */
      blogOrigin: live && path ? `https://${site.customDomain}` : null,
      token: domainToken(site.id),
    };
  }

  /** Traefik's HTTP provider reads this every minute (see docs: G11.6 one-time setup). */
  async traefik(token: string | undefined) {
    const need = process.env.CUSTOM_DOMAINS_CONFIG_TOKEN;
    if (need && token !== need) throw new NotFoundException();
    const service = process.env.CUSTOM_DOMAINS_TRAEFIK_SERVICE;
    if (!service) return traefikConfig([], { service: 'none' });
    const rows = await this.db
      .select({ domain: sites.customDomain, state: sites.domainState })
      .from(sites)
      .where(isNotNull(sites.customDomain));
    const domains = rows
      .filter(
        (r) =>
          modeOf(r.state) === 'host' &&
          (r.state?.status === 'certificate' || r.state?.status === 'live'),
      )
      .map((r) => r.domain as string);
    // The CRM on a business's own domain is served by the same frontend container.
    if (this.appDomains) domains.push(...(await this.appDomains.traefikDomains()));
    const extras = await this.db
      .select({ domain: siteDomains.domain, state: siteDomains.state })
      .from(siteDomains);
    for (const r of extras)
      if (r.state?.status === 'certificate' || r.state?.status === 'live')
        domains.push(r.domain);
    return traefikConfig(domains, {
      service,
      certResolver: process.env.CUSTOM_DOMAINS_CERT_RESOLVER,
      httpEntryPoint: process.env.CUSTOM_DOMAINS_HTTP_ENTRYPOINT,
      httpsEntryPoint: process.env.CUSTOM_DOMAINS_HTTPS_ENTRYPOINT,
    });
  }

  // ------------------------------------------------------------ more domains (workstream D)

  private async extraTaken(domain: string, exceptId?: string) {
    const [row] = await this.db
      .select({ id: siteDomains.id })
      .from(siteDomains)
      .where(eq(siteDomains.domain, domain));
    return Boolean(row && row.id !== exceptId);
  }

  private async extraView(row: SiteDomainRow, site: SiteRow) {
    const target = this.target(site);
    const state = row.state ?? {};
    const ips =
      target && isApexDomain(row.domain) ? await this.resolver.a(target) : [];
    let page: { id: string; title: string; path: string } | null = null;
    if (row.pageId) {
      const [p] = await this.db
        .select({ id: sitePages.id, title: sitePages.title, slug: sitePages.slug })
        .from(sitePages)
        .where(eq(sitePages.id, row.pageId));
      if (p) page = { id: p.id, title: p.title, path: pagePath(p.slug) };
    }
    const label = dnsHostLabel(row.domain);
    return {
      id: row.id,
      domain: row.domain,
      status: state.status ?? 'waiting_dns',
      problem: state.problem ?? null,
      checkedAt: state.checkedAt ?? null,
      liveAt: state.liveAt ?? null,
      /** The landing page this domain opens at its root (else the home page). */
      page,
      note: row.note,
      dns: {
        apex: isApexDomain(row.domain),
        host: label,
        cname: { name: row.domain, value: target },
        a: { name: row.domain, values: ips },
        txt: {
          name: txtName(row.domain),
          host: label === '@' ? '_ventaiq' : `_ventaiq.${label}`,
          value: domainToken(site.id),
        },
      },
    };
  }

  /** The main domain and every extra one. */
  async listDomains(organizationId: string) {
    const site = await this.siteOf(organizationId);
    const rows = await this.db
      .select()
      .from(siteDomains)
      .where(eq(siteDomains.siteId, site.id))
      .orderBy(siteDomains.createdAt);
    return {
      main: await this.view(site),
      extra: await Promise.all(rows.map((r) => this.extraView(r, site))),
      max: MAX_EXTRA_DOMAINS,
      certificatesOn: this.certificatesOn,
    };
  }

  private async pageOfSite(siteId: string, pageId: string | null | undefined) {
    if (!pageId) return null;
    const [p] = await this.db
      .select({ id: sitePages.id })
      .from(sitePages)
      .where(and(eq(sitePages.id, pageId), eq(sitePages.siteId, siteId)));
    if (!p) throw new BadRequestException('That page is not on this website');
    return p.id;
  }

  /** Add one more domain (owner/admin), optionally opening a landing page at its root. */
  async addDomain(
    organizationId: string,
    input: string,
    role: string,
    pageId?: string | null,
  ) {
    if (!isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can add a website domain',
      );
    const site = await this.siteOf(organizationId);
    const parsed = normalizeDomain(input, {
      sitesRoot: this.root,
      appHosts: this.appHosts(),
    });
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    const { domain } = parsed;
    const [main] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.customDomain, domain));
    if (main || (await this.extraTaken(domain)))
      throw new ConflictException(
        main?.id === site.id
          ? 'This is already the main domain of your website'
          : 'Another Leadhood website already uses this domain',
      );
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(siteDomains)
      .where(eq(siteDomains.siteId, site.id));
    if (n >= MAX_EXTRA_DOMAINS)
      throw new BadRequestException(
        `A website can have up to ${MAX_EXTRA_DOMAINS} extra domains`,
      );
    const [row] = await this.db
      .insert(siteDomains)
      .values({
        organizationId,
        siteId: site.id,
        domain,
        pageId: await this.pageOfSite(site.id, pageId),
        state: { status: 'waiting_dns', mode: 'host', addedAt: new Date().toISOString() },
      })
      .returning();
    return this.extraView(await this.checkExtraRow(row, site.subdomain), site);
  }

  private async extraRow(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(siteDomains)
      .where(and(eq(siteDomains.id, id), eq(siteDomains.organizationId, organizationId)));
    if (!row) throw new NotFoundException('Domain not found');
    return row;
  }

  async checkDomain(organizationId: string, id: string) {
    const site = await this.siteOf(organizationId);
    const row = await this.extraRow(organizationId, id);
    return this.extraView(await this.checkExtraRow(row, site.subdomain), site);
  }

  /** Which page the domain opens at its root (null: the home page). Owner/admin. */
  async setDomainPage(
    organizationId: string,
    id: string,
    pageId: string | null,
    role: string,
  ) {
    if (!isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change a website domain',
      );
    const site = await this.siteOf(organizationId);
    const row = await this.extraRow(organizationId, id);
    const [next] = await this.db
      .update(siteDomains)
      .set({ pageId: await this.pageOfSite(site.id, pageId) })
      .where(eq(siteDomains.id, row.id))
      .returning();
    return this.extraView(next, site);
  }

  async removeDomain(organizationId: string, id: string, role: string) {
    if (!isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can remove a website domain',
      );
    const row = await this.extraRow(organizationId, id);
    await this.db.delete(siteDomains).where(eq(siteDomains.id, row.id));
    return { ok: true, id };
  }

  private async checkExtraRow(
    row: SiteDomainRow,
    subdomain: string,
  ): Promise<SiteDomainRow> {
    const target = this.root ? `${subdomain}.${this.root}` : null;
    const token = domainToken(row.siteId);
    const dns = target
      ? await checkDns(row.domain, target, token, this.resolver)
      : {
          ok: false as const,
          problem: 'Website addresses are not set up on this server.',
        };
    const httpsOk =
      dns.ok && this.certificatesOn
        ? await this.httpsServesSite(row.domain, token)
        : false;
    const next = nextDomainState(row.state ?? {}, dns, httpsOk, new Date());
    await this.db
      .update(siteDomains)
      .set({ state: next })
      .where(eq(siteDomains.id, row.id));
    return { ...row, state: next };
  }

  /** An extra domain's site, and the landing page it opens at '/'. */
  private async byExtraHost(domain: string) {
    const [row] = await this.db
      .select({
        subdomain: sites.subdomain,
        state: siteDomains.state,
        pageId: siteDomains.pageId,
      })
      .from(siteDomains)
      .innerJoin(sites, eq(sites.id, siteDomains.siteId))
      .where(eq(siteDomains.domain, domain));
    const status = row?.state?.status;
    if (!row || (status !== 'live' && status !== 'certificate'))
      throw new NotFoundException();
    let rootPath: string | null = null;
    if (row.pageId) {
      const [p] = await this.db
        .select({ slug: sitePages.slug })
        .from(sitePages)
        .where(eq(sitePages.id, row.pageId));
      if (p?.slug) rootPath = pagePath(p.slug);
    }
    return {
      subdomain: row.subdomain,
      live: status === 'live',
      /** Serve this page at the domain's root. */
      rootPath,
      extra: true,
    };
  }

  private async invalidate(subdomain: string) {
    try {
      await this.redis.getClient().del(sitePublicCacheKey(subdomain));
    } catch (err) {
      this.logger.warn(
        `Site cache invalidation failed for ${subdomain}: ${(err as Error).message}`,
      );
    }
  }
}
