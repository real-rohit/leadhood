import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  orgAppDomains,
  type AppDomainBrand,
  type AppDomainState,
} from '../../core/database/schema/app_domains.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { sites } from '../../core/database/schema/sites.js';
import { safeRequest } from '../website-check/safe-fetch.util.js';
import {
  dnsHostLabel,
  isApexDomain,
  nextDomainState,
  normalizeDomain,
  systemResolver,
  type DnsResolver,
} from '../sites/site-domain.util.js';
import {
  APP_DOMAIN_VERIFY_PATH,
  appBaseUrl,
  appDomainToken,
  appTxtHost,
  appTxtName,
  checkAppDns,
  hostOf,
  mergeBrand,
  type BrandInput,
} from './app-domain.util.js';

type Row = typeof orgAppDomains.$inferSelect;

/** Who may change the app domain (same as the website's own domain). */
const CHANGERS = new Set(['owner', 'admin']);
const TTL_MS = 60_000;
const MAX_CACHE = 5000;

/** Public branding a host shows on its login page and app shell. */
export interface AppBranding {
  organizationId: string;
  domain: string;
  live: boolean;
  name: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string | null;
}

/** White-label Leadhood on the business's own domain (see app-domain.util.ts). */
@Injectable()
export class AppDomainService {
  private readonly logger = new Logger(AppDomainService.name);
  /** Swapped in tests. */
  resolver: DnsResolver = systemResolver;
  httpsServesApp: (domain: string, token: string) => Promise<boolean> = async (
    domain,
    token,
  ) => {
    try {
      const res = await safeRequest(
        `https://${domain}${APP_DOMAIN_VERIFY_PATH}`,
        { timeoutMs: 10_000, headers: { accept: 'text/plain' } },
      );
      return res.status === 200 && res.text.trim() === token;
    } catch {
      return false;
    }
  };

  /** host → org id (null = not an app domain). Per process, one minute. */
  private readonly hostCache = new Map<
    string,
    { orgId: string | null; until: number }
  >();
  /** org id → live domain (null = none). */
  private readonly liveCache = new Map<
    string,
    { domain: string | null; until: number }
  >();

  /** The running instance, for orgAppUrl() in code that has no injector at hand. */
  private static current: AppDomainService | null = null;
  static get instance() {
    return AppDomainService.current;
  }

  constructor(private readonly database: DatabaseService) {
    AppDomainService.current = this;
  }

  private get db() {
    return this.database.db;
  }

  /** Where every app domain points: APP_DOMAINS_TARGET, else the app's own host name. */
  get target(): string | null {
    const explicit = (process.env.APP_DOMAINS_TARGET || '').trim().toLowerCase();
    if (explicit) return explicit;
    const host = hostOf(process.env.FRONTEND_URL);
    return host && host !== 'localhost' ? host : null;
  }

  /** Certificates come from the same Traefik setup as the websites' own domains. */
  get certificatesOn() {
    return Boolean(process.env.CUSTOM_DOMAINS_TRAEFIK_SERVICE);
  }

  private get frontendUrl() {
    return (process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '');
  }

  private appHosts() {
    return [
      process.env.FRONTEND_URL,
      process.env.API_URL,
      process.env.APP_DOMAINS_TARGET,
      'ventaiq.ai',
      'ventaiq.si',
      'ventaiq.in',
    ]
      .map((u) => hostOf(u))
      .filter(Boolean);
  }

  private assertChanger(role: string) {
    if (!CHANGERS.has(String(role || '').toLowerCase()))
      throw new ForbiddenException(
        'Only the owner or an admin can change the app domain',
      );
  }

  private async rowOf(organizationId: string): Promise<Row | null> {
    const [row] = await this.db
      .select()
      .from(orgAppDomains)
      .where(eq(orgAppDomains.organizationId, organizationId));
    return row ?? null;
  }

  /** Company name and logo from the org (the defaults of the branding). */
  private async orgDefaults(organizationId: string) {
    const [org] = await this.db
      .select({
        slug: organizations.slug,
        settings: organizations.settings,
        companyName: businessProfiles.companyName,
      })
      .from(organizations)
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(eq(organizations.id, organizationId));
    const logo =
      (org?.settings as { businessProfile?: { logoUrl?: string } } | undefined)
        ?.businessProfile?.logoUrl || null;
    return { name: org?.companyName || org?.slug || 'Leadhood', logoUrl: logo };
  }

  private async branding(
    organizationId: string,
    brand: AppDomainBrand,
  ): Promise<Omit<AppBranding, 'organizationId' | 'domain' | 'live'>> {
    const d = await this.orgDefaults(organizationId);
    const logoUrl = brand.logoUrl || d.logoUrl;
    return {
      name: brand.name || d.name,
      logoUrl: logoUrl || null,
      faviconUrl: brand.faviconUrl || logoUrl || null,
      primaryColor: brand.primaryColor || null,
    };
  }

  private async view(organizationId: string, row: Row | null) {
    const target = this.target;
    const brand = row?.brand ?? {};
    const resolved = await this.branding(organizationId, brand);
    if (!row)
      return {
        domain: null,
        status: null,
        problem: null,
        checkedAt: null,
        liveAt: null,
        url: null,
        dns: null,
        target,
        certificatesOn: this.certificatesOn,
        brand,
        branding: resolved,
      };
    const domain = row.domain;
    const state = row.state ?? {};
    const token = appDomainToken(organizationId);
    const apex = isApexDomain(domain);
    const host = dnsHostLabel(domain);
    const ips = apex && target ? await this.resolver.a(target) : [];
    return {
      domain,
      status: state.status ?? 'waiting_dns',
      problem: state.problem ?? null,
      checkedAt: state.checkedAt ?? null,
      liveAt: state.liveAt ?? null,
      /** Where the team opens Leadhood once live. */
      url: `https://${domain}`,
      /** What the owner adds at their DNS provider: CNAME (or A for company.com) + TXT. */
      dns: {
        apex,
        host,
        cname: { name: domain, value: target },
        a: { name: domain, values: ips },
        txt: { name: appTxtName(domain), host: appTxtHost(host), value: token },
      },
      target,
      certificatesOn: this.certificatesOn,
      brand,
      branding: resolved,
    };
  }

  async status(organizationId: string) {
    return this.view(organizationId, await this.rowOf(organizationId));
  }

  /** Sets (or changes) the app domain and checks it at once. Branding may come along. */
  async set(
    organizationId: string,
    input: string,
    role: string,
    brandInput?: BrandInput,
  ) {
    this.assertChanger(role);
    const parsed = normalizeDomain(input, {
      sitesRoot: (process.env.SITES_ROOT_DOMAIN || '').trim().toLowerCase(),
      appHosts: this.appHosts(),
    });
    if ('error' in parsed)
      throw new BadRequestException(
        parsed.error.replace('blog.yourcompany.com', 'app.yourcompany.com'),
      );
    const { domain } = parsed;
    const [taken] = await this.db
      .select({ id: orgAppDomains.id })
      .from(orgAppDomains)
      .where(
        and(
          eq(orgAppDomains.domain, domain),
          ne(orgAppDomains.organizationId, organizationId),
        ),
      );
    if (taken)
      throw new ConflictException(
        'Another Leadhood workspace already uses this domain',
      );
    const [site] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.customDomain, domain));
    if (site)
      throw new ConflictException(
        'This domain is already used by a Leadhood website. Use another name, like app.yourcompany.com',
      );
    const prev = await this.rowOf(organizationId);
    let brand = prev?.brand ?? {};
    if (brandInput) {
      const merged = mergeBrand(brand, brandInput);
      if ('error' in merged) throw new BadRequestException(merged.error);
      brand = merged.brand;
    }
    if (prev && prev.domain === domain) {
      if (brandInput)
        await this.db
          .update(orgAppDomains)
          .set({ brand, updatedAt: new Date() })
          .where(eq(orgAppDomains.id, prev.id));
      return this.check(organizationId);
    }
    const state: AppDomainState = {
      status: 'waiting_dns',
      addedAt: new Date().toISOString(),
    };
    if (prev) {
      await this.db
        .update(orgAppDomains)
        .set({ domain, state, brand, updatedAt: new Date() })
        .where(eq(orgAppDomains.id, prev.id));
      this.forget(prev.domain, organizationId);
    } else {
      await this.db
        .insert(orgAppDomains)
        .values({ organizationId, domain, state, brand });
    }
    this.forget(domain, organizationId);
    return this.check(organizationId);
  }

  /** Changes only the branding (name, colour, logo, favicon). */
  async setBrand(organizationId: string, role: string, input: BrandInput) {
    this.assertChanger(role);
    const row = await this.rowOf(organizationId);
    if (!row) throw new NotFoundException('Add the app domain first');
    const merged = mergeBrand(row.brand ?? {}, input);
    if ('error' in merged) throw new BadRequestException(merged.error);
    await this.db
      .update(orgAppDomains)
      .set({ brand: merged.brand, updatedAt: new Date() })
      .where(eq(orgAppDomains.id, row.id));
    return this.view(organizationId, { ...row, brand: merged.brand });
  }

  async remove(organizationId: string, role: string) {
    this.assertChanger(role);
    const row = await this.rowOf(organizationId);
    if (row) {
      await this.db.delete(orgAppDomains).where(eq(orgAppDomains.id, row.id));
      this.forget(row.domain, organizationId);
    }
    return this.view(organizationId, null);
  }

  /** Checks DNS and HTTPS now and saves where the setup stands. */
  async check(organizationId: string) {
    const row = await this.rowOf(organizationId);
    if (!row) return this.view(organizationId, null);
    return this.view(organizationId, await this.checkRow(row));
  }

  private async checkRow(row: Row): Promise<Row> {
    const target = this.target;
    const token = appDomainToken(row.organizationId);
    const dns = target
      ? await checkAppDns(row.domain, target, token, this.resolver)
      : {
          ok: false as const,
          problem: 'App domains are not set up on this server yet.',
        };
    const httpsOk =
      dns.ok && this.certificatesOn
        ? await this.httpsServesApp(row.domain, token)
        : false;
    const prev = row.state ?? {};
    let next: AppDomainState = nextDomainState(prev, dns, httpsOk, new Date());
    if (dns.ok && !httpsOk && next.status === 'certificate')
      next = {
        ...next,
        problem: this.certificatesOn
          ? 'DNS is right. Waiting for the security certificate (usually a few minutes).'
          : 'DNS is right. Leadhood is switching on certificates for own domains; this finishes on its own.',
      };
    await this.db
      .update(orgAppDomains)
      .set({ state: next })
      .where(eq(orgAppDomains.id, row.id));
    if (prev.status !== next.status)
      this.forget(row.domain, row.organizationId);
    return { ...row, state: next };
  }

  /** Re-checks every app domain (the sites queue runs this every 10 minutes). */
  async recheckAll(): Promise<number> {
    const rows = await this.db.select().from(orgAppDomains);
    let checked = 0;
    for (const row of rows) {
      try {
        await this.checkRow(row);
        checked++;
      } catch (err) {
        this.logger.warn(
          `App domain check failed for ${row.domain}: ${(err as Error).message}`,
        );
      }
    }
    return checked;
  }

  private forget(domain: string, organizationId: string) {
    this.hostCache.delete(domain);
    this.liveCache.delete(organizationId);
  }

  /** The row a host serves, once DNS is right (certificate or live). */
  private async activeRow(host: string): Promise<Row | null> {
    const domain = hostOf(host);
    if (!domain) return null;
    const [row] = await this.db
      .select()
      .from(orgAppDomains)
      .where(eq(orgAppDomains.domain, domain));
    const status = row?.state?.status;
    return row && (status === 'live' || status === 'certificate') ? row : null;
  }

  /**
   * Public: the branding of an app domain (the frontend's proxy, login page and app shell ask).
   * Answers once DNS is right, so the verify file works before the domain goes live.
   */
  async byHost(host: string) {
    const row = await this.activeRow(host);
    if (!row) throw new NotFoundException();
    return {
      organizationId: row.organizationId,
      domain: row.domain,
      live: row.state?.status === 'live',
      token: appDomainToken(row.organizationId),
      ...(await this.branding(row.organizationId, row.brand ?? {})),
    };
  }

  /** The org a host (or Origin) belongs to, or null. Cached a minute; never throws. */
  async orgIdForHost(hostOrOrigin: string | null | undefined): Promise<string | null> {
    const host = hostOf(hostOrOrigin);
    if (!host) return null;
    const hit = this.hostCache.get(host);
    if (hit && hit.until > Date.now()) return hit.orgId;
    let orgId: string | null = null;
    try {
      orgId = (await this.activeRow(host))?.organizationId ?? null;
    } catch (err) {
      this.logger.warn(`App domain lookup failed for ${host}: ${(err as Error).message}`);
      return hit?.orgId ?? null;
    }
    if (this.hostCache.size >= MAX_CACHE) this.hostCache.clear();
    this.hostCache.set(host, { orgId, until: Date.now() + TTL_MS });
    return orgId;
  }

  /**
   * Base address of Leadhood for an org: https://app.company.com once that domain is live, else
   * the Leadhood app address. Login links, invite links and notification links use it.
   */
  async appUrl(organizationId: string | null | undefined): Promise<string> {
    if (!organizationId) return this.frontendUrl;
    const hit = this.liveCache.get(organizationId);
    if (hit && hit.until > Date.now())
      return appBaseUrl(hit.domain, this.frontendUrl);
    let domain: string | null = null;
    try {
      const row = await this.rowOf(organizationId);
      domain = row?.state?.status === 'live' ? row.domain : null;
    } catch {
      return this.frontendUrl;
    }
    if (this.liveCache.size >= MAX_CACHE) this.liveCache.clear();
    this.liveCache.set(organizationId, { domain, until: Date.now() + TTL_MS });
    return appBaseUrl(domain, this.frontendUrl);
  }

  /** Name shown in mails sent for this org from its app domain (null = Leadhood). */
  async brandName(organizationId: string): Promise<string | null> {
    const row = await this.rowOf(organizationId);
    if (!row) return null;
    return (await this.branding(organizationId, row.brand ?? {})).name;
  }

  /** App domains Traefik must route (and get certificates for). */
  async traefikDomains(): Promise<string[]> {
    const rows = await this.db
      .select({ domain: orgAppDomains.domain, state: orgAppDomains.state })
      .from(orgAppDomains);
    return rows
      .filter(
        (r) => r.state?.status === 'certificate' || r.state?.status === 'live',
      )
      .map((r) => r.domain);
  }
}

/**
 * The Leadhood base address for an org (its live app domain, else FRONTEND_URL), for links in
 * WhatsApp notifications and mails built deep inside big services. Never throws.
 */
export async function orgAppUrl(
  organizationId: string | null | undefined,
  fallback = process.env.FRONTEND_URL || 'http://localhost:3000',
): Promise<string> {
  const svc = AppDomainService.instance;
  const base = fallback.replace(/\/+$/, '');
  if (!svc || !organizationId) return base;
  try {
    return await svc.appUrl(organizationId);
  } catch {
    return base;
  }
}
