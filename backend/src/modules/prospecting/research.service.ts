import { BadRequestException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  prospectCompanies,
  prospectLists,
  type ResearchBrief,
  type ResearchCompanyStatus,
} from '../../core/database/schema/prospecting.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { products } from '../../core/database/schema/products.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { PROSPECTING_ERRORS } from './prospecting.constants.js';
import { prospects } from '../../core/database/schema/prospecting.js';
import { extractPageText } from '../vendors/vendor-website.util.js';
import { chooseEmail, extractEmails } from './email-finder.util.js';
import { realFinderDeps, type FinderDeps } from './providers/email-finder.client.js';
import { cleanEmail } from './prospecting.util.js';
import {
  BUYER_MATCH,
  PEOPLE_PER_COMPANY,
  PEOPLE_SCHEMA,
  PEOPLE_SYSTEM,
  buyerSearchPrompt,
  cleanPeople,
  parseJsonArray,
  peopleLinks,
  peoplePrompt,
  personRef,
  roleMatch,
  TEAM_NAME,
  TEAM_TITLE,
  cleanPhone,
  teamRef,
  telLinks,
  type FoundPerson,
} from './people.util.js';
import { ProspectingService, type ProspectingActor } from './prospecting.service.js';
import { OPENER_SCHEMA, OPENER_SYSTEM, openerPrompt, openersById } from './outreach.util.js';
import { isTeamRef } from './people.util.js';
import {
  RESEARCH_DEFAULT_COMPANIES,
  RESEARCH_MAX_COMPANIES,
  TARGET_SCHEMA,
  TARGET_SYSTEM,
  cleanBrief,
  discoveryPrompt,
  discoveryQueries,
  evidenceFor,
  parseCompanies,
  targetPrompt,
} from './research.util.js';

const AI_OP = 'marketing_prospect_research';
const STEP_DELAY_MS = 2_000;
/** Approved companies looked into per step (each reads up to 5 pages and makes 1–2 AI calls). */
const PEOPLE_BATCH = 2;
/** Companies whose contacts get opening lines per step (one AI call each). */
const OPENER_BATCH = 3;
const PURCHASE_LOCAL = /^(purchase|purchases|purchasing|procurement|procure|vendor|vendors|supplier|suppliers|sourcing|buying|materials)\b/;
const REVIEW_STATUSES: ResearchCompanyStatus[] = ['approved', 'rejected', 'found'];

type ListRow = typeof prospectLists.$inferSelect;
type CompanyRow = typeof prospectCompanies.$inferSelect;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * AI prospect research, R1 (docs/ai-prospect-research-plan.md): the seller's goal becomes a target
 * profile, then background steps search the web (Gemini with Google Search) for companies that
 * fit, each with a fit score, a reason and the pages it came from. The owner approves companies
 * before anyone there is looked for or contacted. AI calls use the org's AI credits.
 */
@Injectable()
export class ResearchService {
  private readonly logger = new Logger(ResearchService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    // prospecting.service.ts reaches this service back through ModuleRef: forwardRef for the import cycle.
    @Inject(forwardRef(() => ProspectingService)) private readonly prospecting: ProspectingService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Swapped in tests. */
  protected ai(): Pick<AiCoreService, 'generateStructured' | 'generateGroundedText'> {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  /** Swapped in tests. */
  protected finderDeps(): FinderDeps {
    return realFinderDeps;
  }

  /** The AI's target profile for the goal, from the org's business profile and products. Not saved. */
  async draftTarget(organizationId: string, goal: unknown) {
    const g = str(goal).trim();
    if (g.length < 10) throw new BadRequestException('Say in a sentence what you sell and to whom.');
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName, industry: businessProfiles.industry, description: businessProfiles.description })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    const items = await this.db
      .select({ name: products.name })
      .from(products)
      .where(and(eq(products.organizationId, organizationId), isNull(products.deletedAt)))
      .orderBy(desc(products.createdAt))
      .limit(15);
    const raw = await this.ai().generateStructured<Record<string, unknown>>(
      organizationId,
      AI_OP,
      targetPrompt(g, { ...profile, products: items.map((p) => p.name) }),
      TARGET_SCHEMA,
      TARGET_SYSTEM,
      'low',
    );
    const brief = cleanBrief({ ...raw, goal: g });
    return { brief, searches: discoveryQueries(brief).length };
  }

  /** Saves a research list as a draft (nothing searched yet). */
  async createList(actor: ProspectingActor, input: { name?: unknown; brief?: unknown; maxCompanies?: unknown }) {
    const name = str(input.name).trim().slice(0, 200);
    if (!name) throw new BadRequestException('Give the list a name.');
    const brief = cleanBrief(input.brief);
    if (brief.goal.length < 10) throw new BadRequestException('Say in a sentence what you sell and to whom.');
    if (!brief.industries.length && !brief.companyTypes.length)
      throw new BadRequestException('Add at least one industry or kind of company to look for.');
    const n = Math.floor(Number(input.maxCompanies));
    const maxCompanies = Number.isFinite(n) && n > 0 ? Math.min(RESEARCH_MAX_COMPANIES, n) : RESEARCH_DEFAULT_COMPANIES;
    const [row] = await this.db
      .insert(prospectLists)
      .values({
        organizationId: actor.organizationId,
        name,
        source: 'research',
        brief,
        filters: {},
        maxPeople: maxCompanies,
        nextPage: 1,
        createdBy: actor.userId,
      })
      .returning();
    return this.prospecting.getList(actor.organizationId, row.id);
  }

  async start(organizationId: string, id: string) {
    const list = await this.findList(organizationId, id);
    if (list.status === 'building') throw new BadRequestException('This list is already built or being built.');
    const runId = randomUUID();
    await this.db
      .update(prospectLists)
      .set({
        status: 'building',
        runId,
        lastError: null,
        // A finished list searches again from the first query, for companies not found before.
        ...(list.status === 'ready' && list.phase === 'discover' ? { nextPage: 1 } : {}),
        // Resume carries on with what was paused (company search or people); otherwise search again.
        phase: list.status === 'paused' || list.status === 'failed' ? list.phase : 'discover',
        startedAt: list.startedAt ?? new Date(),
        finishedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(prospectLists.id, id));
    await this.prospecting.enqueue(organizationId, id, runId, 0);
    return this.prospecting.getList(organizationId, id);
  }

  private async findList(organizationId: string, id: string): Promise<ListRow> {
    const [row] = await this.db
      .select()
      .from(prospectLists)
      .where(and(eq(prospectLists.id, id), eq(prospectLists.organizationId, organizationId), eq(prospectLists.source, 'research')))
      .limit(1);
    if (!row) throw new NotFoundException('Prospect list not found');
    return row;
  }

  /**
   * R2: find the decision makers and the purchase team at every approved company not looked into
   * yet. Runs in the background; uses a little AI credit per company.
   */
  async findPeople(organizationId: string, id: string) {
    const list = await this.findList(organizationId, id);
    if (list.status === 'building') throw new BadRequestException('This list is already built or being built.');
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(prospectCompanies)
      .where(and(eq(prospectCompanies.listId, id), eq(prospectCompanies.status, 'approved')));
    if (!Number(n)) throw new BadRequestException('Approve at least one company first.');
    const runId = randomUUID();
    await this.db
      .update(prospectLists)
      .set({ status: 'building', phase: 'people', runId, lastError: null, finishedAt: null, updatedAt: new Date() })
      .where(eq(prospectLists.id, id));
    await this.prospecting.enqueue(organizationId, id, runId, 0);
    return this.prospecting.getList(organizationId, id);
  }

  /** One step of a research list: a company search (discover), people at approved companies, or opening lines. */
  async runStep(list: ListRow, runId: string): Promise<void> {
    if (list.phase === 'people') return this.peopleStep(list, runId);
    if (list.phase === 'openers') return this.openersStep(list, runId);
    return this.discoverStep(list, runId);
  }

  /** Contacts still without an opening line (not skipped or unusable). */
  private openerWaiting(listId: string) {
    return and(eq(prospects.listId, listId), isNull(prospects.opener), notInArray(prospects.stage, ['skipped', 'invalid']));
  }

  /**
   * R4: the AI writes a personal first line for every contact without one, from what research
   * found about their company (the fit reason and the pages). One AI call per company; the
   * owner reads and edits them before any email goes out ({{opener}} in a cold email).
   */
  async writeOpeners(organizationId: string, id: string) {
    const list = await this.findList(organizationId, id);
    if (list.status === 'building') throw new BadRequestException('This list is already built or being built.');
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(prospects).where(this.openerWaiting(id));
    if (!Number(n)) throw new BadRequestException('Every contact in this list already has an opening line.');
    const runId = randomUUID();
    await this.db
      .update(prospectLists)
      .set({ status: 'building', phase: 'openers', runId, lastError: null, finishedAt: null, updatedAt: new Date() })
      .where(eq(prospectLists.id, id));
    await this.prospecting.enqueue(organizationId, id, runId, 0);
    return this.prospecting.getList(organizationId, id);
  }

  private async openersStep(list: ListRow, runId: string): Promise<void> {
    const waiting = await this.db
      .selectDistinct({ companyId: prospects.companyId })
      .from(prospects)
      .where(this.openerWaiting(list.id))
      .limit(OPENER_BATCH);
    if (!waiting.length) return this.prospecting.stop(list.id, 'ready', null);
    const brief = cleanBrief(list.brief);
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName, description: businessProfiles.description })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, list.organizationId))
      .limit(1);
    for (const { companyId } of waiting) {
      const contacts = await this.db
        .select()
        .from(prospects)
        .where(and(this.openerWaiting(list.id), companyId ? eq(prospects.companyId, companyId) : isNull(prospects.companyId)))
        .limit(PEOPLE_PER_COMPANY + 1);
      const [company] = companyId
        ? await this.db.select().from(prospectCompanies).where(eq(prospectCompanies.id, companyId)).limit(1)
        : [];
      let lines = new Map<string, string>();
      try {
        const raw = await this.ai().generateStructured<Record<string, unknown>>(
          list.organizationId,
          AI_OP,
          openerPrompt(
            { name: profile?.name, description: profile?.description, goal: brief.goal },
            {
              name: company?.name ?? contacts[0]?.company ?? '',
              industry: company?.industry ?? null,
              city: company?.city ?? contacts[0]?.city ?? null,
              country: company?.country ?? contacts[0]?.country ?? null,
              fitReason: company?.fitReason ?? null,
              evidence: company?.evidence ?? [],
            },
            contacts.map((c) => ({ id: c.id, name: c.name, title: c.title, team: isTeamRef(c.providerRef) })),
          ),
          OPENER_SCHEMA,
          OPENER_SYSTEM,
          'low',
        );
        lines = openersById(raw, contacts.map((c) => c.id));
      } catch (err: any) {
        this.logger.warn(`Research list ${list.id}: opening lines failed: ${err?.message || err}`);
        return this.prospecting.stop(list.id, 'paused', PROSPECTING_ERRORS.openersFailed);
      }
      // '' = tried: nothing true and specific to say; the owner can write one by hand.
      for (const c of contacts)
        await this.db.update(prospects).set({ opener: lines.get(c.id) ?? '', updatedAt: new Date() }).where(eq(prospects.id, c.id));
    }
    return this.prospecting.enqueue(list.organizationId, list.id, runId, STEP_DELAY_MS);
  }

  private async peopleStep(list: ListRow, runId: string): Promise<void> {
    const batch = await this.db
      .select()
      .from(prospectCompanies)
      .where(and(eq(prospectCompanies.listId, list.id), eq(prospectCompanies.status, 'approved')))
      .orderBy(desc(prospectCompanies.fitScore))
      .limit(PEOPLE_BATCH);
    if (!batch.length) {
      // Then check the emails found, when the org has an email checker.
      if (await this.prospecting.checkEmailsStep(list)) return this.prospecting.enqueue(list.organizationId, list.id, runId, STEP_DELAY_MS);
      return this.prospecting.stop(list.id, 'ready', null);
    }
    const brief = cleanBrief(list.brief);
    for (const company of batch) {
      try {
        await this.researchCompany(list, brief, company);
      } catch (err: any) {
        // The company stays approved, so Resume tries it again.
        this.logger.warn(`Research list ${list.id}: people at ${company.name} failed: ${err?.message || err}`);
        return this.prospecting.stop(list.id, 'paused', PROSPECTING_ERRORS.researchFailed);
      }
    }
    return this.prospecting.enqueue(list.organizationId, list.id, runId, STEP_DELAY_MS);
  }

  /** The site's people pages → the AI's list of people and addresses → a search when no buyer is named → prospects. */
  private async researchCompany(list: ListRow, brief: ResearchBrief, company: CompanyRow) {
    const deps = this.finderDeps();
    const pages: Array<{ url: string; text: string }> = [];
    /** Each address the pages publish, with the first page it is on. */
    const siteEmails = new Map<string, string>();
    const phones: string[] = [];
    if (company.domain) {
      const home = await deps.fetchPage(`https://${company.domain}/`);
      if (home?.body && home.status < 400) {
        const add = (url: string, html: string) => {
          pages.push({ url, text: extractPageText(html, 8_000).text });
          extractEmails(html).forEach((e) => !siteEmails.has(e) && siteEmails.set(e, url));
          telLinks(html).forEach((p) => !phones.includes(p) && phones.push(p));
        };
        add(home.finalUrl, home.body);
        for (const link of peopleLinks(home.body, home.finalUrl)) {
          const page = await deps.fetchPage(link);
          if (page?.body && page.status < 400) add(page.finalUrl, page.body);
        }
      }
    }
    let people: FoundPerson[] = [];
    let purchaseEmail: string | null = null;
    let generalEmail: string | null = null;
    let phone: string | null = null;
    if (pages.some((p) => p.text.trim())) {
      const read = await this.ai().generateStructured<{ people?: unknown; purchaseEmail?: string; generalEmail?: string; phone?: string }>(
        list.organizationId,
        AI_OP,
        peoplePrompt(company, pages),
        PEOPLE_SCHEMA,
        PEOPLE_SYSTEM,
        'low',
      );
      people = cleanPeople(read.people, pages[1]?.url ?? pages[0].url);
      purchaseEmail = cleanEmail(read.purchaseEmail);
      generalEmail = cleanEmail(read.generalEmail);
      phone = cleanPhone(read.phone);
    }
    phone = phone ?? phones[0] ?? null;
    // Addresses the pages publish count even when the AI missed them.
    const published = [...siteEmails.keys()];
    purchaseEmail = purchaseEmail ?? published.find((e) => PURCHASE_LOCAL.test(e.split('@')[0])) ?? null;
    generalEmail = generalEmail ?? published.find((e) => /^(info|contact|enquiry|enquiries|hello|mail|office)\b/.test(e.split('@')[0])) ?? null;

    const scored = () => people.map((p) => ({ ...p, match: roleMatch(p.title, brief.buyerTitles) }));
    if (!scored().some((p) => p.match >= BUYER_MATCH) && brief.buyerTitles.length) {
      const found = await this.ai().generateGroundedText(list.organizationId, AI_OP, buyerSearchPrompt(company, brief.buyerTitles));
      for (const p of cleanPeople(parseJsonArray(found.text), found.sources[0]?.url ?? null)) {
        if (!people.some((q) => q.name.toLowerCase() === p.name.toLowerCase())) people.push(p);
      }
    }
    const best = scored()
      .filter((p) => p.title || p.match > 0)
      .sort((a, b) => b.match - a.match)
      .slice(0, PEOPLE_PER_COMPANY);

    const takesMail = company.domain ? await deps.takesMail(company.domain) : false;
    const rows = best.map((p) => {
      const pick = p.email
        ? { email: p.email, source: 'website' as const }
        : chooseEmail({ name: p.name, domain: company.domain, siteEmails: published, domainTakesMail: takesMail });
      return { p, email: pick.email, emailSource: pick.email ? pick.source : null };
    });
    // R3: the purchase team's own address is a contact of its own, unless a person already has it.
    const team =
      purchaseEmail && !rows.some((r) => r.email === purchaseEmail)
        ? { email: purchaseEmail, match: Math.max(BUYER_MATCH, roleMatch(TEAM_TITLE, brief.buyerTitles)), sourceUrl: siteEmails.get(purchaseEmail) ?? pages[0]?.url ?? null }
        : null;
    const blocked = await this.prospecting.blockedEmails(
      list.organizationId,
      [...rows.map((r) => r.email), team?.email].filter((e): e is string => !!e),
    );
    if (team)
      await this.db
        .insert(prospects)
        .values({
          organizationId: list.organizationId,
          listId: list.id,
          companyId: company.id,
          providerRef: teamRef(company.id),
          name: TEAM_NAME,
          title: TEAM_TITLE,
          company: company.name,
          companyDomain: company.domain,
          city: company.city,
          country: company.country,
          email: team.email,
          emailStatus: 'unknown',
          emailSource: 'website',
          emailTriedAt: new Date(),
          companyEmail: generalEmail,
          stage: blocked.has(team.email) ? 'skipped' : 'enriched',
          source: 'research',
          roleMatch: team.match,
          sourceUrl: team.sourceUrl,
        })
        .onConflictDoNothing();
    if (rows.length)
      await this.db
        .insert(prospects)
        .values(
          rows.map(({ p, email, emailSource }) => ({
            organizationId: list.organizationId,
            listId: list.id,
            companyId: company.id,
            providerRef: personRef(company.id, p.name),
            name: p.name,
            title: p.title,
            company: company.name,
            companyDomain: company.domain,
            city: company.city,
            country: company.country,
            profileUrl: p.profileUrl,
            email,
            emailStatus: email ? ('unknown' as const) : null,
            emailSource,
            emailTriedAt: new Date(),
            companyEmail: purchaseEmail ?? generalEmail,
            stage: email ? (blocked.has(email) ? ('skipped' as const) : ('enriched' as const)) : ('no_email' as const),
            source: 'research',
            roleMatch: p.match,
            sourceUrl: p.sourceUrl,
          })),
        )
        .onConflictDoNothing();
    await this.db
      .update(prospectCompanies)
      .set({ status: 'researched', purchaseEmail, generalEmail, phone, updatedAt: new Date() })
      .where(eq(prospectCompanies.id, company.id));
  }

  /** One search step: the next city × industry query, until the company cap or the last query. */
  private async discoverStep(list: ListRow, runId: string): Promise<void> {
    const brief = cleanBrief(list.brief);
    const queries = discoveryQueries(brief);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(prospectCompanies)
      .where(eq(prospectCompanies.listId, list.id));
    const room = list.maxPeople - Number(n);
    const index = Math.max(1, list.nextPage) - 1;
    if (room <= 0 || index >= queries.length) return this.prospecting.stop(list.id, 'ready', null);

    const known = await this.db
      .select({ name: prospectCompanies.name })
      .from(prospectCompanies)
      .where(eq(prospectCompanies.listId, list.id))
      .orderBy(asc(prospectCompanies.createdAt))
      .limit(60);
    let answer: { text: string; sources: Array<{ title: string; url: string }> };
    try {
      answer = await this.ai().generateGroundedText(list.organizationId, AI_OP, discoveryPrompt(brief, queries[index], known.map((k) => k.name)));
    } catch (err: any) {
      this.logger.warn(`Research list ${list.id}: search failed: ${err?.message || err}`);
      return this.prospecting.stop(list.id, 'paused', PROSPECTING_ERRORS.researchFailed);
    }
    const found = parseCompanies(answer.text).slice(0, room);
    if (found.length)
      await this.db
        .insert(prospectCompanies)
        .values(
          found.map((c) => ({
            organizationId: list.organizationId,
            listId: list.id,
            name: c.name,
            nameKey: c.nameKey,
            domain: c.domain,
            city: c.city,
            country: brief.country,
            industry: c.industry ?? queries[index].industry,
            fitScore: c.fitScore,
            fitReason: c.fitReason,
            evidence: evidenceFor(c, answer.sources),
          })),
        )
        .onConflictDoNothing();
    await this.db
      .update(prospectLists)
      .set({ nextPage: index + 2, enrichCalls: sql`${prospectLists.enrichCalls} + 1`, updatedAt: new Date() })
      .where(eq(prospectLists.id, list.id));
    return this.prospecting.enqueue(list.organizationId, list.id, runId, STEP_DELAY_MS);
  }

  private companyView(c: CompanyRow) {
    return {
      id: c.id,
      name: c.name,
      domain: c.domain,
      city: c.city,
      country: c.country,
      industry: c.industry,
      fitScore: c.fitScore,
      fitReason: c.fitReason,
      evidence: c.evidence ?? [],
      status: c.status,
      purchaseEmail: c.purchaseEmail,
      generalEmail: c.generalEmail,
      phone: c.phone,
    };
  }

  /** Companies of a research list, best fit first. */
  async companies(organizationId: string, listId: string, opts: { status?: string; minFit?: number } = {}) {
    await this.findList(organizationId, listId);
    const conds = [eq(prospectCompanies.listId, listId), eq(prospectCompanies.organizationId, organizationId)];
    if (opts.status && ['found', 'approved', 'rejected', 'researched'].includes(opts.status))
      conds.push(eq(prospectCompanies.status, opts.status as ResearchCompanyStatus));
    if (Number.isFinite(opts.minFit)) conds.push(gte(prospectCompanies.fitScore, Number(opts.minFit)));
    const rows = await this.db
      .select()
      .from(prospectCompanies)
      .where(and(...conds))
      .orderBy(desc(prospectCompanies.fitScore), asc(prospectCompanies.name))
      .limit(RESEARCH_MAX_COMPANIES);
    return { companies: rows.map((c) => this.companyView(c)) };
  }

  /** Approve or reject companies (or put them back to "found"). Approved ones are looked into next (R2). */
  async review(organizationId: string, listId: string, ids: unknown, status: unknown) {
    await this.findList(organizationId, listId);
    const s = str(status) as ResearchCompanyStatus;
    if (!REVIEW_STATUSES.includes(s)) throw new BadRequestException('status must be approved, rejected or found');
    const pick = Array.isArray(ids) ? ids.map(str).filter(Boolean).slice(0, RESEARCH_MAX_COMPANIES) : [];
    if (!pick.length) throw new BadRequestException('Pick at least one company.');
    const rows = await this.db
      .update(prospectCompanies)
      .set({ status: s, updatedAt: new Date() })
      .where(and(eq(prospectCompanies.listId, listId), eq(prospectCompanies.organizationId, organizationId), inArray(prospectCompanies.id, pick)))
      .returning({ id: prospectCompanies.id });
    return { updated: rows.length, status: s };
  }

  /** The brief of a research list can be changed while nothing is running. */
  async updateBrief(organizationId: string, listId: string, rawBrief: unknown) {
    const list = await this.findList(organizationId, listId);
    if (list.status === 'building') throw new BadRequestException('Pause the list before changing what it looks for.');
    const brief: ResearchBrief = cleanBrief(rawBrief);
    if (!brief.industries.length && !brief.companyTypes.length)
      throw new BadRequestException('Add at least one industry or kind of company to look for.');
    await this.db.update(prospectLists).set({ brief, nextPage: 1, updatedAt: new Date() }).where(eq(prospectLists.id, listId));
    return this.prospecting.getList(organizationId, listId);
  }
}
