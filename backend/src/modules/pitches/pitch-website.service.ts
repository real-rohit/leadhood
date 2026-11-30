import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { safeFetch } from '../website-check/safe-fetch.util.js';
import { extractPageText, looksEmptyWithoutJs, renderPageHtml } from '../vendors/vendor-website.util.js';
import { PitchesService } from './pitches.service.js';
import {
  PITCH_SITE_HOME_CHARS,
  PITCH_SITE_PAGE_CHARS,
  PITCH_SITE_SCHEMA,
  PITCH_SITE_SYSTEM,
  buildPitchSitePrompt,
  cleanAccent,
  cleanGeneratedHtml,
  extractSiteFacts,
  normalizeSiteUrl,
  pickPitchLinks,
  type PitchSitePage,
} from './pitch-website.js';

const AI_OP = 'marketing_pitch_from_website';
/** Website pitches one organization may start per hour (each is a paid AI call). */
const FROM_SITE_PER_HOUR = 20;

export interface PitchFromWebsiteInput {
  url: string;
  clientName?: string;
  /** What to pitch; default: the organization's own product or service. */
  offer?: string;
  /** Seller contact lines for the page buttons, e.g. "WhatsApp +91..., phone +91...". */
  contact?: string;
  leadId?: string;
}

interface AiPitch {
  clientName?: string;
  businessType?: string;
  title?: string;
  accent?: string;
  html?: string;
}

/** Makes a draft digital pitch from a client's website link: reads the site, the AI writes the page. */
@Injectable()
export class PitchWebsiteService {
  private readonly logger = new Logger(PitchWebsiteService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly pitches: PitchesService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  /** One page as text. `render`: a page that is (nearly) empty without JavaScript is opened in Chromium. */
  private async readPage(url: string, maxChars: number, render = false): Promise<{ page: PitchSitePage; html: string } | null> {
    try {
      const res = await safeFetch(url, 15_000);
      if (res.status >= 400 || !res.body || !/html/.test(res.contentType)) return null;
      let html = res.body;
      let { title, text } = extractPageText(html, maxChars);
      if (render && looksEmptyWithoutJs(text, 0)) {
        const rendered = await renderPageHtml(res.finalUrl).catch(() => null);
        if (rendered) {
          const again = extractPageText(rendered, maxChars);
          if (again.text.length > text.length) ({ title, text, html } = { ...again, html: rendered });
        }
      }
      if (!text) return null;
      return { page: { url: res.finalUrl, title, text }, html };
    } catch (e) {
      this.logger.debug(`Pitch site read failed for ${url}: ${(e as Error).message}`);
      return null;
    }
  }

  private async overLimit(orgId: string): Promise<boolean> {
    try {
      const client = this.redis.getClient();
      const key = `pitch:rl:site:${orgId}`;
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, 3600);
      return n > FROM_SITE_PER_HOUR;
    } catch {
      return false;
    }
  }

  async create(orgId: string, userId: string, input: PitchFromWebsiteInput) {
    await this.pitches.assertEnabled(orgId);
    const siteUrl = normalizeSiteUrl(input.url);
    if (!siteUrl) throw new BadRequestException('Enter the full website address, for example acme.com');
    const home = await this.readPage(siteUrl, PITCH_SITE_HOME_CHARS, true);
    if (!home) throw new BadRequestException('We could not read this website. Check the address and try again');
    const extra = (
      await Promise.all(pickPitchLinks(home.html, home.page.url).map((u) => this.readPage(u, PITCH_SITE_PAGE_CHARS)))
    ).filter((p): p is { page: PitchSitePage; html: string } => !!p);
    const facts = extractSiteFacts(home.html, home.page.url);
    for (const e of extra) {
      const more = extractSiteFacts(e.html, e.page.url);
      facts.phones = [...new Set([...facts.phones, ...more.phones])].slice(0, 4);
      facts.emails = [...new Set([...facts.emails, ...more.emails])].slice(0, 4);
      facts.whatsapp = [...new Set([...facts.whatsapp, ...more.whatsapp])].slice(0, 4);
    }

    // Counted only for pitches that reach the paid AI call (a site we cannot read does not use one up).
    if (await this.overLimit(orgId)) {
      throw new HttpException('Too many website pitches in the last hour, try again later', HttpStatus.TOO_MANY_REQUESTS);
    }

    const [profile] = await this.db.db
      .select({ name: businessProfiles.companyName, industry: businessProfiles.industry, description: businessProfiles.description })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, orgId))
      .limit(1);
    // The seller is this workspace (its business profile), never Leadhood unless that is the workspace.
    const sellerName = profile?.name?.trim() || 'our company';

    const prompt = buildPitchSitePrompt({
      siteUrl: home.page.url,
      pages: [home.page, ...extra.map((e) => e.page)],
      facts,
      seller: { name: sellerName, industry: profile?.industry, description: profile?.description },
      offer: input.offer?.trim() || undefined,
      clientName: input.clientName?.trim() || undefined,
      contact: input.contact?.trim() || undefined,
    });

    let out: AiPitch;
    let html: string;
    try {
      out = await this.ai.generateStructured<AiPitch>(orgId, AI_OP, prompt, PITCH_SITE_SCHEMA, PITCH_SITE_SYSTEM);
      html = cleanGeneratedHtml(out?.html);
    } catch (e) {
      this.logger.warn(`Pitch from website failed for ${siteUrl}: ${(e as Error).message}`);
      throw new BadRequestException('The AI could not finish the pitch page. Try again');
    }

    const clientName =
      input.clientName?.trim() || out.clientName?.trim() || facts.siteName?.trim() || new URL(home.page.url).hostname.replace(/^www\./, '');
    const accent = cleanAccent(out.accent, facts.accent);
    return this.pitches.create(orgId, userId, {
      clientName: clientName.slice(0, 160),
      title: out.title?.trim().slice(0, 160) || undefined,
      businessType: out.businessType?.trim().slice(0, 120) || undefined,
      theme: accent ? { accent } : undefined,
      html,
      leadId: input.leadId,
    });
  }
}
