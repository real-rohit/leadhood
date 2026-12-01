import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  socialInboxInsights,
  websiteChecks,
  websiteConnections,
} from '../../core/database/schema/marketing_growth.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { products } from '../../core/database/schema/products.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import {
  extractPage,
  isCrawlable,
  normalizeLink,
  parseRobots,
  sameSite,
  type PageFacts,
} from './page-extract.util.js';
import { checkableUrl, safeFetch } from './safe-fetch.util.js';
import {
  AI_BOT_USER_AGENTS,
  aiReadiness,
  firewallBlocked,
  type AiReadiness,
} from './ai-readiness.util.js';
import { llmsTxt } from '../sites/site-ai.util.js';
import {
  speedFromPageSpeed,
  topicWords,
  websiteFindings,
  websiteScore,
  type CompetitorFacts,
  type CrmFacts,
  type SpeedFacts,
  type WebsiteReport,
} from './website-check.util.js';
import type { FixPack } from './website-fix.util.js';

const MAX_PAGES = 50;
const CRAWL_MS = 75_000;
const WORKERS = 3;
/** Pause between one worker's requests: about 6 requests a second at most, all workers together. */
const POLITE_MS = 400;
const CHECKS_PER_DAY = 10;
/** A check still "running" after this long died with the server; it is shown as failed. */
const STALE_MS = 10 * 60_000;
const MAX_COMPETITORS = 3;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * G7.1: "paste your website link". Crawls the business's site politely, measures it on a phone
 * (PageSpeed Insights), checks it against the business's own CRM data and saves a report with
 * fixes in order. Optionally glances at up to 3 competitors' home pages.
 */
@Injectable()
export class WebsiteCheckService {
  private readonly logger = new Logger(WebsiteCheckService.name);

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async start(
    organizationId: string,
    userId: string | null,
    rawUrl: string,
    rawCompetitors: string[] = [],
  ) {
    const url = checkableUrl(rawUrl);
    if (!url)
      throw new BadRequestException(
        'Enter a website address, like www.yourbusiness.com',
      );
    const competitors = rawCompetitors
      .map((c) => checkableUrl(c))
      .filter((c): c is URL => Boolean(c) && !sameSite(c!, url))
      .slice(0, MAX_COMPETITORS);

    await this.failStale(organizationId);
    const [{ running, today }] = (await this.db.execute(sql`
      SELECT count(*) FILTER (WHERE status = 'running')::int AS running,
             count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS today
      FROM website_checks WHERE organization_id = ${organizationId}
    `)) as unknown as { running: number; today: number }[];
    if (running > 0)
      throw new BadRequestException(
        'A website check is already running — it takes about a minute.',
      );
    if (today >= CHECKS_PER_DAY) {
      throw new BadRequestException(
        `You can check websites ${CHECKS_PER_DAY} times a day. Try again tomorrow.`,
      );
    }

    const [row] = await this.db
      .insert(websiteChecks)
      .values({
        organizationId,
        requestedBy: userId,
        url: url.toString().slice(0, 500),
      })
      .returning();
    // Runs in the background; the dashboard polls the row.
    void this.run(row.id, organizationId, url, competitors).catch(
      (err: Error) =>
        this.logger.error(`Website check ${row.id} crashed: ${err.message}`),
    );
    return this.view(row);
  }

  /**
   * G7.5 weekly re-check: the same check, run in the job (not counted in the owner's daily
   * limit). Returns the finished row, or null when a check is already running.
   */
  async runWeekly(organizationId: string, rawUrl: string) {
    const url = checkableUrl(rawUrl);
    if (!url) return null;
    await this.failStale(organizationId);
    const [running] = await this.db
      .select({ id: websiteChecks.id })
      .from(websiteChecks)
      .where(
        and(
          eq(websiteChecks.organizationId, organizationId),
          eq(websiteChecks.status, 'running'),
        ),
      )
      .limit(1);
    if (running) return null;
    const [row] = await this.db
      .insert(websiteChecks)
      .values({
        organizationId,
        requestedBy: null,
        url: url.toString().slice(0, 500),
        source: 'weekly',
      })
      .returning();
    await this.run(row.id, organizationId, url, []);
    const [done] = await this.db
      .select()
      .from(websiteChecks)
      .where(eq(websiteChecks.id, row.id));
    return done;
  }

  async list(organizationId: string) {
    await this.failStale(organizationId);
    const rows = await this.db
      .select({
        id: websiteChecks.id,
        url: websiteChecks.url,
        status: websiteChecks.status,
        score: websiteChecks.score,
        error: websiteChecks.error,
        source: websiteChecks.source,
        createdAt: websiteChecks.createdAt,
        finishedAt: websiteChecks.finishedAt,
      })
      .from(websiteChecks)
      .where(eq(websiteChecks.organizationId, organizationId))
      .orderBy(desc(websiteChecks.createdAt))
      .limit(20);
    return rows;
  }

  /**
   * G12.5: the latest AI readiness of the business's own website (from the newest finished
   * check that has it), whether a check is running, and the address to check.
   */
  async aiStatus(organizationId: string) {
    await this.failStale(organizationId);
    const [latest] = await this.db
      .select({ status: websiteChecks.status, url: websiteChecks.url })
      .from(websiteChecks)
      .where(eq(websiteChecks.organizationId, organizationId))
      .orderBy(desc(websiteChecks.createdAt))
      .limit(1);
    const [done] = await this.db
      .select({
        id: websiteChecks.id,
        url: websiteChecks.url,
        finishedAt: websiteChecks.finishedAt,
        ai: sql<AiReadiness | null>`${websiteChecks.report} -> 'ai'`,
      })
      .from(websiteChecks)
      .where(
        and(
          eq(websiteChecks.organizationId, organizationId),
          eq(websiteChecks.status, 'done'),
          sql`${websiteChecks.report} ? 'ai'`,
        ),
      )
      .orderBy(desc(websiteChecks.createdAt))
      .limit(1);
    const [connection] = await this.db
      .select({
        platform: websiteConnections.platform,
        siteUrl: websiteConnections.siteUrl,
      })
      .from(websiteConnections)
      .where(eq(websiteConnections.organizationId, organizationId))
      .limit(1);
    return {
      running: latest?.status === 'running',
      check: done
        ? {
            id: done.id,
            url: done.url,
            checkedAt: done.finishedAt?.toISOString() ?? null,
          }
        : null,
      ai: done?.ai ?? null,
      platform: connection?.platform ?? null,
      siteUrl: connection?.siteUrl ?? latest?.url ?? null,
    };
  }

  async get(organizationId: string, id: string) {
    await this.failStale(organizationId);
    const [row] = await this.db
      .select()
      .from(websiteChecks)
      .where(
        and(
          eq(websiteChecks.id, id),
          eq(websiteChecks.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Website check not found');
    return this.view(row);
  }

  private view(row: typeof websiteChecks.$inferSelect) {
    return {
      id: row.id,
      url: row.url,
      status: row.status,
      score: row.score,
      error: row.error,
      report: row.report as WebsiteReport | null,
      fixPack: (row.fixPack ?? null) as FixPack | null,
      source: row.source,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
    };
  }

  private async failStale(organizationId: string) {
    await this.db
      .update(websiteChecks)
      .set({
        status: 'failed',
        error: 'The check stopped before it finished. Please run it again.',
        finishedAt: new Date(),
      })
      .where(
        and(
          eq(websiteChecks.organizationId, organizationId),
          eq(websiteChecks.status, 'running'),
          sql`${websiteChecks.createdAt} < now() - make_interval(secs => ${STALE_MS / 1000})`,
        ),
      );
  }

  /** The whole check; never throws (the row records the failure). */
  async run(
    id: string,
    organizationId: string,
    url: URL,
    competitors: URL[],
  ): Promise<void> {
    try {
      const [crawl, speed, crm, others] = await Promise.all([
        this.crawl(url),
        this.pageSpeed(url.toString()),
        this.crmFacts(organizationId),
        Promise.all(competitors.map((c) => this.competitor(c))),
      ]);
      const findings = websiteFindings(crawl.site, crawl.pages, speed, crm);
      // G12.5: ready for AI answers (never stops the check if it fails).
      const ai = await this.aiCheck(organizationId, crawl).catch(
        (err: Error) => {
          this.logger.warn(`AI readiness not checked: ${err.message}`);
          return null;
        },
      );
      const score = websiteScore(findings);
      const report: WebsiteReport = {
        url: url.toString(),
        finalUrl: crawl.site.finalUrl,
        checkedAt: new Date().toISOString(),
        score,
        pagesChecked: crawl.pages.length,
        stoppedEarly: crawl.site.stoppedEarly,
        speed,
        findings,
        widget: crawl.pages[0]?.widget ?? false,
        pages: crawl.pages.map((p) => ({
          url: p.url,
          status: p.status,
          title: p.title,
          words: p.words,
          description: p.description,
          h1: p.h1[0] ?? '',
          // What the page says, so the fix pack (G7.2) can write from it without re-crawling.
          excerpt: p.excerpt,
          missingAlt: p.missingAlt,
        })),
        competitors: others,
        ...(ai ? { ai } : {}),
      };
      await this.db
        .update(websiteChecks)
        .set({
          status: 'done',
          score,
          report: report as unknown as Record<string, unknown>,
          finishedAt: new Date(),
        })
        .where(eq(websiteChecks.id, id));
    } catch (err) {
      await this.db
        .update(websiteChecks)
        .set({
          status: 'failed',
          error: friendlyError(err as Error),
          finishedAt: new Date(),
        })
        .where(eq(websiteChecks.id, id));
    }
  }

  /** Breadth-first from the home page, same site only, robots.txt respected, capped. */
  async crawl(start: URL) {
    const deadline = Date.now() + CRAWL_MS;
    const home = await safeFetch(start.toString());
    const root = new URL(home.finalUrl);
    const origin = `${root.protocol}//${root.host}`;
    const robotsRes = await safeFetch(`${origin}/robots.txt`).catch(() => null);
    const robotsOk = Boolean(
      robotsRes &&
      robotsRes.status === 200 &&
      robotsRes.body &&
      !/<html/i.test(robotsRes.body),
    );
    const robots = parseRobots(robotsOk ? robotsRes!.body : null);
    // robots.txt may list the sitemap as a full address or a path.
    const listed = robots.sitemaps[0]
      ? normalizeLink(robots.sitemaps[0], root)
      : null;
    const sitemapUrl = listed?.toString() ?? `${origin}/sitemap.xml`;
    const sitemapRes = await safeFetch(sitemapUrl).catch(() => null);
    const sitemap = Boolean(
      sitemapRes &&
      sitemapRes.status === 200 &&
      /<(urlset|sitemapindex)/i.test(sitemapRes.body ?? ''),
    );

    const pages: PageFacts[] = [];
    const homeFacts =
      home.body && /html/.test(home.contentType)
        ? extractPage(home.body, home.finalUrl, home.status)
        : null;
    if (homeFacts) pages.push(homeFacts);

    const seen = new Set<string>([
      normalizeLink(home.finalUrl, root)!.toString(),
      normalizeLink(start.toString(), start)!.toString(),
    ]);
    const queue: string[] = [];
    const enqueue = (links: string[]) => {
      for (const link of links) {
        const u = new URL(link);
        if (!sameSite(u, root) || !isCrawlable(u) || seen.has(link)) continue;
        seen.add(link);
        if (robots.isAllowed(u.pathname + u.search)) queue.push(link);
      }
    };
    if (homeFacts) enqueue(homeFacts.links);

    let stoppedEarly = false;
    const worker = async () => {
      while (queue.length) {
        if (pages.length >= MAX_PAGES || Date.now() > deadline) {
          stoppedEarly = true;
          return;
        }
        const next = queue.shift()!;
        try {
          const res = await safeFetch(next);
          if (res.body && /html/.test(res.contentType)) {
            const facts = extractPage(res.body, next, res.status);
            pages.push(facts);
            if (res.status < 400) enqueue(facts.links);
          } else if (res.status >= 400) {
            pages.push(brokenPage(next, res.status));
          }
        } catch {
          // An unreachable page is reported like a broken one.
          pages.push(brokenPage(next, 0));
        }
        await wait(POLITE_MS);
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));
    if (queue.length) stoppedEarly = true;

    return {
      pages,
      site: {
        startUrl: start.toString(),
        finalUrl: home.finalUrl,
        https: root.protocol === 'https:',
        homeStatus: homeFacts ? home.status : home.status || 0,
        robotsTxt: robotsOk,
        homeBlocked: !robots.isAllowed(root.pathname || '/'),
        /** G12.5: the file itself, to read the rules for each AI crawler. */
        robotsText: robotsOk ? (robotsRes!.body ?? null) : null,
        sitemap,
        stoppedEarly,
      },
    };
  }

  /**
   * G12.5: what AI answer engines can do with the site: robots.txt per AI crawler, whether a
   * firewall turns them away, llms.txt, structured data, and a ready llms.txt when it has none.
   */
  private async aiCheck(
    organizationId: string,
    crawl: Awaited<ReturnType<WebsiteCheckService['crawl']>>,
  ): Promise<AiReadiness> {
    const home = crawl.site.finalUrl;
    const origin = new URL(home).origin;
    const firewall = await Promise.all(
      Object.entries(AI_BOT_USER_AGENTS).map(async ([agent, ua]) => {
        const res = await safeFetch(home, 10_000, { 'user-agent': ua }).catch(
          () => null,
        );
        return {
          agent,
          status: res?.status ?? 0,
          blocked: firewallBlocked({ status: crawl.site.homeStatus }, res),
        };
      }),
    );
    const llmsRes = await safeFetch(`${origin}/llms.txt`).catch(() => null);
    const hasLlms = Boolean(
      llmsRes &&
      llmsRes.status === 200 &&
      llmsRes.body?.trim() &&
      !/<html/i.test(llmsRes.body.slice(0, 500)),
    );
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const ok = crawl.pages.filter(
      (p) => p.status > 0 && p.status < 400 && !p.noindex,
    );
    const homePage = ok[0];
    return aiReadiness({
      robotsText: crawl.site.robotsText,
      firewall,
      llmsTxt: hasLlms,
      schemaTypes: crawl.pages.map((p) => p.schemaTypes),
      llms: llmsTxt({
        name: profile?.name || homePage?.title || new URL(home).hostname,
        summary: homePage?.description || null,
        origin,
        facts: [{ label: 'Website', value: origin }],
        pages: ok.slice(0, 40).map((p) => ({
          title: p.title || p.h1[0] || p.url,
          url: p.url,
          description: p.description || null,
        })),
        products: [],
        posts: [],
        areas: [],
      }),
    });
  }

  /** Google PageSpeed Insights on a phone; null if it can't measure (it's best-effort). */
  private async pageSpeed(url: string): Promise<SpeedFacts | null> {
    const key = process.env.PAGESPEED_API_KEY;
    const api = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&strategy=mobile&category=performance${key ? `&key=${encodeURIComponent(key)}` : ''}`;
    try {
      const res = await fetch(api, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) return null;
      return speedFromPageSpeed(await res.json());
    } catch (err) {
      this.logger.warn(
        `PageSpeed not measured for ${url}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** A competitor's home page only: enough to compare, light on their server. */
  private async competitor(url: URL): Promise<CompetitorFacts> {
    try {
      const res = await safeFetch(url.toString());
      if (!res.body || !/html/.test(res.contentType) || res.status >= 400) {
        return {
          url: url.toString(),
          ok: false,
          error: `Status ${res.status}`,
        };
      }
      const p = extractPage(res.body, res.finalUrl, res.status);
      return {
        url: url.toString(),
        ok: true,
        title: p.title.slice(0, 120),
        hasDescription: Boolean(p.description),
        h1: p.h1.length > 0,
        schema: p.schemaTypes.slice(0, 6),
        whatsapp: p.whatsapp,
        words: p.words,
      };
    } catch (err) {
      return {
        url: url.toString(),
        ok: false,
        error: friendlyError(err as Error),
      };
    }
  }

  async crmFacts(organizationId: string): Promise<CrmFacts> {
    const [[profile], [org], wa, items, [insights]] = await Promise.all([
      this.db
        .select({ name: businessProfiles.companyName })
        .from(businessProfiles)
        .where(eq(businessProfiles.organizationId, organizationId)),
      this.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId)),
      this.db
        .select({ phone: whatsappInstances.phoneNumber })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId)),
      this.db
        .select({ name: products.name })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
          ),
        )
        .limit(200),
      this.db
        .select({ topics: socialInboxInsights.topics })
        .from(socialInboxInsights)
        .where(
          and(
            eq(socialInboxInsights.organizationId, organizationId),
            gte(
              socialInboxInsights.createdAt,
              new Date(Date.now() - 90 * 86_400_000),
            ),
          ),
        ),
    ]);
    const legacy = ((org?.settings as Record<string, unknown> | undefined)
      ?.businessProfile ?? {}) as Record<string, unknown>;
    const address = typeof legacy.address === 'string' ? legacy.address : '';
    const phones = [
      ...wa.map((w) => w.phone ?? ''),
      typeof legacy.phone === 'string' ? legacy.phone : '',
    ].filter((p) => p.replace(/\D/g, '').length >= 10);
    return {
      businessName: profile?.name?.trim() || null,
      phones,
      pinCode: address.match(/\b\d{6}\b/)?.[0] ?? null,
      products: [...new Set(items.map((i) => i.name.trim()).filter(Boolean))],
      questions: (insights?.topics ?? []).map((t) => ({
        title: t.title,
        words: topicWords(`${t.title} ${t.example}`),
      })),
    };
  }
}

function brokenPage(url: string, status: number): PageFacts {
  return {
    url,
    status,
    title: '',
    description: '',
    h1: [],
    canonical: null,
    viewport: true,
    noindex: false,
    lang: null,
    links: [],
    images: 0,
    imagesWithoutAlt: 0,
    missingAlt: [],
    words: 0,
    text: '',
    excerpt: '',
    widget: false,
    schemaTypes: [],
    whatsapp: false,
    tel: [],
    form: false,
    ogImage: false,
    googleMaps: false,
  };
}

/** What the owner sees when the check can't run. */
function friendlyError(err: Error): string {
  const m = err.message || '';
  if (/ENOTFOUND|EAI_AGAIN/.test(m))
    return 'That website address was not found. Check the spelling.';
  if (/EBLOCKED|private address/.test(m))
    return 'That address points to a private network, so it cannot be checked.';
  if (/Timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED/.test(m))
    return 'The website did not answer in time. Try again later.';
  if (/certificate|SSL|TLS/i.test(m))
    return 'The website has a security certificate problem (https).';
  if (/Not a website address|cannot check/.test(m)) return m;
  return 'The website could not be read. Try again later.';
}
