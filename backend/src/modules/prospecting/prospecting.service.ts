import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  emailVerifications,
  prospectLists,
  prospectCompanies,
  prospectingSettings,
  prospects,
  type EmailCheckStatus,
  type ProspectStage,
} from '../../core/database/schema/prospecting.js';
import { emailSuppressions } from '../../core/database/schema/email.js';
import { leads } from '../../core/database/schema/leads.js';
import { linkedinTargets } from '../../core/database/schema/linkedin.js';
import { LeadsService } from '../leads/leads.service.js';
import { emailContactPreferences } from '../../core/database/schema/email_marketing.js';
import { LinkedinOutreachService } from '../social/linkedin-outreach/linkedin-outreach.service.js';
import { isSocialApprover } from '../social/social.util.js';
import {
  PROSPECTING_ERRORS,
  PROSPECTING_QUEUE,
  type ProspectingJob,
} from './prospecting.constants.js';
import {
  ENRICH_BATCH,
  MAX_PEOPLE_MAX,
  MAX_PEOPLE_MIN,
  PREVIEW_SAMPLE,
  SEARCH_PAGE_MAX,
  VERIFIERS,
  VERIFY_BATCH,
  VERIFY_CACHE_DAYS,
  LINKEDIN_DAILY_MAX,
  LINKEDIN_SAVE_MAX,
  cleanEmail,
  cleanFilters,
  cleanLinkedinPerson,
  cleanLinkedinUrl,
  type LinkedinPerson,
  costEstimate,
  hasAnyFilter,
  isUsable,
  keyHint,
  toCsv,
  type EnrichedPerson,
  type Verifier,
} from './prospecting.util.js';
import { ApolloClient } from './providers/apollo.client.js';
import { ZeroBounceClient } from './providers/zerobounce.client.js';
import { HunterClient, type CheckResult } from './providers/hunter.client.js';
import { ProviderError } from './providers/provider-error.js';
import { ScrapingdogService, demoMode } from './scrapingdog.service.js';
import { aiProvider } from './hunt/ai-provider.js';
import { findCompanySite, realFinderDeps, type CompanySite, type FinderDeps } from './providers/email-finder.client.js';
import { chooseEmail } from './email-finder.util.js';
import { ResearchService } from './research.service.js';
import { isTeamRef } from './people.util.js';
import { cleanOpener, linkedinNotes } from './outreach.util.js';
import type { ProspectReply } from '../email-marketing/utils/prospect-reply-channel.util.js';
import { startOfIndiaDay } from '../social/linkedin-outreach/linkedin-outreach.util.js';

type SettingsRow = typeof prospectingSettings.$inferSelect;

/** Leadhood openers: watch (find only) | approve (each opener waits for a person; default) | auto (approved up to the daily cap). */
export const OUTREACH_MODES = ['watch', 'approve', 'auto'] as const;
export type OutreachMode = (typeof OUTREACH_MODES)[number];
type ListRow = typeof prospectLists.$inferSelect;
type ProspectRow = typeof prospects.$inferSelect;

export interface ProspectingActor {
  organizationId: string;
  userId: string | null;
  role: string;
}

const STAGES: ProspectStage[] = ['found', 'enriched', 'verified', 'no_email', 'invalid', 'linkedin', 'skipped'];
/** Search stops after this many pages whatever the provider says (100 people a page). */
const MAX_SEARCH_PAGES = 50;
const STEP_DELAY_MS = 1_500;
const RATE_LIMIT_DELAY_MS = 60_000;
const LINKEDIN_CHUNK = 500;
/** People per free email-finding step (each may read a few pages of their company's site). */
const WEBSITE_BATCH = 5;
const EXPORT_MAX = 5_000;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Prospecting phase 1 (docs/prospecting-pipeline-plan.md): build a list of people from Apollo with
 * the org's own key, find their work email, check it, then send the list to the LinkedIn queue or
 * download it. Nothing here mails or messages anyone. Same service as MCP.
 */
@Injectable()
export class ProspectingService {
  private readonly logger = new Logger(ProspectingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    @InjectQueue(PROSPECTING_QUEUE) private readonly queue: Queue<ProspectingJob>,
    private readonly scrapingdog: ScrapingdogService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Swapped in tests. */
  protected apollo(key: string): ApolloClient {
    return new ApolloClient(key);
  }

  protected zeroBounce(key: string): ZeroBounceClient {
    return new ZeroBounceClient(key);
  }

  protected hunter(key: string): HunterClient {
    return new HunterClient(key);
  }

  /** The org's email checker (ZeroBounce or Hunter) with its key. */
  private checker(settings: SettingsRow): { check(email: string): Promise<CheckResult> } {
    return settings.verifier === 'hunter' ? this.hunter(settings.verifierApiKey!) : this.zeroBounce(settings.verifierApiKey!);
  }

  // ── Settings ──

  private async settingsRow(organizationId: string): Promise<SettingsRow | null> {
    const [row] = await this.db
      .select()
      .from(prospectingSettings)
      .where(eq(prospectingSettings.organizationId, organizationId))
      .limit(1);
    return row ?? null;
  }

  private settingsView(row: SettingsRow | null) {
    const verifier = (row?.verifier ?? 'none') as Verifier;
    const apolloKeySet = !!row?.apolloApiKey;
    const verifierKeySet = !!row?.verifierApiKey;
    return {
      apolloKeySet,
      apolloKeyHint: keyHint(row?.apolloApiKey),
      verifier,
      verifierKeySet,
      verifierKeyHint: keyHint(row?.verifierApiKey),
      allowRisky: row?.allowRisky ?? false,
      /** Leadhood: the org's Scrapingdog key, or the SCRAPINGDOG_API_KEY env var (never sent to the browser). */
      scrapingdogKeySet: !!row?.scrapingdogApiKey || !!(process.env.SCRAPINGDOG_API_KEY || '').trim(),
      scrapingdogKeyHint: keyHint(row?.scrapingdogApiKey),
      scrapingdogKeySource: row?.scrapingdogApiKey ? 'org' : (process.env.SCRAPINGDOG_API_KEY || '').trim() ? 'env' : 'none',
      demoMode: demoMode(),
      /** claude | gemini | none (none = the fixed hunt plan and template openers). */
      aiProvider: aiProvider(),
      aiReady: true,
      outreachMode: (row?.outreachMode ?? 'approve') as OutreachMode,
      autoDailyCap: row?.autoDailyCap ?? 20,
      /** Lists can start: a data key, and a checker key when a checker is picked. */
      ready: apolloKeySet && (verifier === 'none' || verifierKeySet),
    };
  }

  async getSettings(organizationId: string) {
    return this.settingsView(await this.settingsRow(organizationId));
  }

  /** Owner or admin. An empty key clears it; a missing key leaves it as it is. */
  async updateSettings(actor: ProspectingActor, patch: Record<string, unknown>) {
    if (!isSocialApprover(actor.role))
      throw new ForbiddenException('Only the owner or an admin can change Prospecting settings.');
    const values: Partial<typeof prospectingSettings.$inferInsert> = {};
    if (patch.apolloApiKey !== undefined) values.apolloApiKey = str(patch.apolloApiKey).trim() || null;
    if (patch.verifierApiKey !== undefined) values.verifierApiKey = str(patch.verifierApiKey).trim() || null;
    if (patch.verifier !== undefined) {
      if (!(VERIFIERS as readonly string[]).includes(str(patch.verifier)))
        throw new BadRequestException('verifier must be none, zerobounce or hunter');
      values.verifier = str(patch.verifier);
    }
    if (patch.allowRisky !== undefined) values.allowRisky = patch.allowRisky === true;
    if (patch.scrapingdogApiKey !== undefined) values.scrapingdogApiKey = str(patch.scrapingdogApiKey).trim() || null;
    if (patch.outreachMode !== undefined) {
      if (!(OUTREACH_MODES as readonly string[]).includes(str(patch.outreachMode)))
        throw new BadRequestException('outreachMode must be watch, approve or auto');
      values.outreachMode = str(patch.outreachMode);
    }
    if (patch.autoDailyCap !== undefined) {
      const cap = Math.round(Number(patch.autoDailyCap));
      if (!Number.isFinite(cap) || cap < 1 || cap > 500) throw new BadRequestException('The daily cap must be between 1 and 500.');
      values.autoDailyCap = cap;
    }
    for (const k of ['apolloApiKey', 'verifierApiKey', 'scrapingdogApiKey'] as const) {
      const v = values[k];
      if (typeof v === 'string' && (v.length > 300 || /\s/.test(v)))
        throw new BadRequestException('That API key does not look right.');
    }
    const now = new Date();
    await this.db
      .insert(prospectingSettings)
      .values({ organizationId: actor.organizationId, ...values, updatedBy: actor.userId, updatedAt: now })
      .onConflictDoUpdate({
        target: prospectingSettings.organizationId,
        set: { ...values, updatedBy: actor.userId, updatedAt: now },
      });
    return this.getSettings(actor.organizationId);
  }

  /**
   * Checks a key: Scrapingdog with its free Account call (plan and credits left), Apollo with a
   * free one-person search. Only the plan and the credit counts come back, never the key.
   */
  async testConnection(organizationId: string, provider: 'apollo' | 'scrapingdog' = 'apollo') {
    if (provider === 'scrapingdog') return this.testScrapingdog(organizationId);
    const row = await this.settingsRow(organizationId);
    if (!row?.apolloApiKey) return { ok: false, code: 'no_key' as const };
    try {
      await this.apollo(row.apolloApiKey).search({ titles: ['Owner'] }, 1, 1);
      return { ok: true as const };
    } catch (err) {
      return { ok: false, code: err instanceof ProviderError ? err.code : ('failed' as const) };
    }
  }

  /** Hunt setup step: test the pasted key, then save it; a refused key is never saved. */
  async connectScrapingdog(actor: ProspectingActor, rawKey: string) {
    const key = rawKey.trim();
    try {
      const { data } = await this.scrapingdog.clientWithKey(key, actor.organizationId).account();
      await this.updateSettings(actor, { scrapingdogApiKey: key });
      const limit = Number(data?.requestLimit);
      const used = Number(data?.requestUsed);
      return {
        ok: true as const,
        creditsLimit: Number.isFinite(limit) ? limit : null,
        creditsLeft: Number.isFinite(limit) && Number.isFinite(used) ? Math.max(0, limit - used) : null,
      };
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      return { ok: false as const, code: err instanceof ProviderError ? err.code : ('failed' as const) };
    }
  }

  private async testScrapingdog(organizationId: string) {
    const { key, source } = await this.scrapingdog.keyFor(organizationId);
    if (!key) return { ok: false as const, code: 'no_key' as const, source };
    try {
      const { data } = await this.scrapingdog.clientWithKey(key, organizationId).account();
      const limit = Number(data?.requestLimit);
      const used = Number(data?.requestUsed);
      return {
        ok: true as const,
        source,
        plan: typeof data?.pack === 'string' ? data.pack : null,
        creditsLimit: Number.isFinite(limit) ? limit : null,
        creditsUsed: Number.isFinite(used) ? used : null,
        creditsLeft: Number.isFinite(limit) && Number.isFinite(used) ? Math.max(0, limit - used) : null,
      };
    } catch (err) {
      return { ok: false as const, source, code: err instanceof ProviderError ? err.code : ('failed' as const) };
    }
  }

  private async requireApollo(organizationId: string): Promise<{ row: SettingsRow; apollo: ApolloClient }> {
    const row = await this.settingsRow(organizationId);
    if (!row?.apolloApiKey) throw new BadRequestException(PROSPECTING_ERRORS.noApolloKey);
    return { row, apollo: this.apollo(row.apolloApiKey) };
  }

  private providerFailure(err: unknown): never {
    if (err instanceof ProviderError) {
      if (err.code === 'bad_key') throw new BadRequestException(PROSPECTING_ERRORS.apolloBadKey);
      if (err.code === 'no_credits') throw new BadRequestException(PROSPECTING_ERRORS.apolloNoCredits);
    }
    throw new BadRequestException(PROSPECTING_ERRORS.providerDown);
  }

  // ── Preview + lists ──

  /** How many people match, 10 of them, and what a list of maxPeople would cost. Free. */
  async preview(organizationId: string, rawFilters: unknown, maxPeople?: unknown) {
    const filters = cleanFilters(rawFilters);
    if (!hasAnyFilter(filters)) throw new BadRequestException('Add at least one filter (titles, places, industries…).');
    const { row, apollo } = await this.requireApollo(organizationId);
    let page: Awaited<ReturnType<ApolloClient['search']>>;
    try {
      page = await apollo.search(filters, 1, PREVIEW_SAMPLE);
    } catch (err) {
      this.providerFailure(err);
    }
    const cap = this.cleanMax(maxPeople);
    const people = Math.min(cap, page.total);
    return {
      filters,
      total: page.total,
      sample: page.people,
      maxPeople: cap,
      estimate: costEstimate(people, (row.verifier ?? 'none') as Verifier),
    };
  }

  private cleanMax(v: unknown): number {
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n <= 0) return 100;
    return Math.min(MAX_PEOPLE_MAX, Math.max(MAX_PEOPLE_MIN, n));
  }

  async createList(actor: ProspectingActor, input: Record<string, unknown>) {
    const name = str(input.name).trim().slice(0, 200);
    if (!name) throw new BadRequestException('Give the list a name.');
    const filters = cleanFilters(input.filters);
    if (!hasAnyFilter(filters)) throw new BadRequestException('Add at least one filter (titles, places, industries…).');
    const [row] = await this.db
      .insert(prospectLists)
      .values({
        organizationId: actor.organizationId,
        name,
        filters,
        maxPeople: this.cleanMax(input.maxPeople),
        matchedTotal: Number.isFinite(Number(input.matchedTotal)) ? Math.max(0, Math.floor(Number(input.matchedTotal))) : null,
        createdBy: actor.userId,
      })
      .returning();
    return this.listView(row, {});
  }

  /**
   * People a person saved from a LinkedIn people-search page with the extension (what was on their
   * screen: name, headline, company, place, profile link). No provider, nothing bought. At most 25
   * a save and 150 a day per person, so the account browsing LinkedIn is never pushed hard.
   * listId = add to that LinkedIn list; else listName makes (or reuses) one.
   */
  async saveFromLinkedin(actor: ProspectingActor, input: { listId?: unknown; listName?: unknown; people?: unknown }) {
    if (!Array.isArray(input.people) || !input.people.length) throw new BadRequestException('Give at least one person.');
    if (input.people.length > LINKEDIN_SAVE_MAX) throw new BadRequestException('Save at most 25 people at a time.');
    const list = await this.linkedinList(actor, input.listId, input.listName);
    const rows = new Map<string, LinkedinPerson>();
    let invalid = 0;
    for (const raw of input.people) {
      const p = cleanLinkedinPerson(raw);
      if (p) rows.set(p.ref, p);
      else invalid++;
    }
    const savedToday = actor.userId ? await this.savedToday(actor.organizationId, actor.userId) : 0;
    const room = Math.max(0, LINKEDIN_DAILY_MAX - savedToday);
    const fresh = [...rows.values()];
    const existing = fresh.length
      ? new Set(
          (
            await this.db
              .select({ ref: prospects.providerRef })
              .from(prospects)
              .where(and(eq(prospects.listId, list.id), inArray(prospects.providerRef, fresh.map((p) => p.ref))))
          ).map((r) => r.ref),
        )
      : new Set<string>();
    const toAdd = fresh.filter((p) => !existing.has(p.ref)).slice(0, room);
    if (toAdd.length)
      await this.db
        .insert(prospects)
        .values(
          toAdd.map((p) => ({
            organizationId: actor.organizationId,
            listId: list.id,
            providerRef: p.ref,
            name: p.name,
            title: p.title,
            company: p.company,
            city: p.city,
            profileUrl: p.profileUrl,
            stage: 'no_email' as const,
            source: 'linkedin',
            addedBy: actor.userId,
          })),
        )
        .onConflictDoNothing();
    const notNew = fresh.length - existing.size;
    return {
      listId: list.id,
      listName: list.name,
      added: toAdd.length,
      alreadyInList: existing.size,
      overDailyLimit: Math.max(0, notNew - toAdd.length),
      invalid,
      savedToday: savedToday + toAdd.length,
      dailyLimit: LINKEDIN_DAILY_MAX,
    };
  }

  /**
   * The email (and phone) a LinkedIn connection shares under Contact info, read by the extension
   * when the person opens it. Saved only for people Leadhood already has: their Prospecting rows
   * (a real address the person shared: usable, source linkedin) and, once they accepted in the
   * LinkedIn queue, their lead's empty email / phone. Nobody new is created.
   */
  async saveLinkedinContact(actor: ProspectingActor, input: { profileUrl?: unknown; emails?: unknown; phones?: unknown }) {
    const profileUrl = cleanLinkedinUrl(input.profileUrl);
    if (!profileUrl) throw new BadRequestException('Give the LinkedIn profile link.');
    const slug = /\/in\/([^/]+)\//.exec(profileUrl)![1];
    const emails = (Array.isArray(input.emails) ? input.emails : []).map(cleanEmail).filter((e): e is string => !!e).slice(0, 5);
    const phones = (Array.isArray(input.phones) ? input.phones : [])
      .map((p) => str(p).replace(/[^\d+]/g, ''))
      .filter((p) => p.replace(/\D/g, '').length >= 10 && p.replace(/\D/g, '').length <= 15)
      .slice(0, 3);
    const blocked = await this.blockedEmails(actor.organizationId, emails);
    const email = emails.find((e) => !blocked.has(e)) ?? null;
    const phone = phones[0] ?? null;

    let prospectsUpdated = 0;
    if (email) {
      const rows = await this.db
        .update(prospects)
        .set({ email, emailStatus: 'valid', emailSource: 'linkedin', emailCheckedAt: new Date(), stage: 'verified', updatedAt: new Date() })
        .where(and(eq(prospects.organizationId, actor.organizationId), eq(prospects.profileUrl, profileUrl)))
        .returning({ id: prospects.id });
      prospectsUpdated = rows.length;
    }
    const [target] = await this.db
      .select({ id: linkedinTargets.id, leadId: linkedinTargets.leadId, name: linkedinTargets.name })
      .from(linkedinTargets)
      .where(and(eq(linkedinTargets.organizationId, actor.organizationId), eq(linkedinTargets.profileSlug, slug)))
      .limit(1);
    let leadUpdated: string[] = [];
    if (target?.leadId && (email || phone)) {
      const [lead] = await this.db
        .select({ email: leads.email, phone: leads.phone })
        .from(leads)
        .where(and(eq(leads.id, target.leadId), eq(leads.organizationId, actor.organizationId)))
        .limit(1);
      const patch: Record<string, string> = {};
      if (lead && email && !lead.email) patch.email = email;
      if (lead && phone && !lead.phone) patch.phone = phone;
      if (Object.keys(patch).length) {
        // Through the leads service, so the usual phone and duplicate handling applies.
        await this.moduleRef.get(LeadsService, { strict: false }).update(actor.organizationId, actor.userId, target.leadId, patch as any);
        leadUpdated = Object.keys(patch);
      }
    }
    return {
      known: prospectsUpdated > 0 || !!target,
      name: target?.name ?? null,
      email,
      phone,
      prospectsUpdated,
      leadUpdated,
    };
  }

  /** The LinkedIn lists a person can save into (for the extension's picker). */
  async linkedinLists(actor: ProspectingActor) {
    const rows = await this.db
      .select({ id: prospectLists.id, name: prospectLists.name })
      .from(prospectLists)
      .where(and(eq(prospectLists.organizationId, actor.organizationId), eq(prospectLists.source, 'linkedin')))
      .orderBy(desc(prospectLists.updatedAt))
      .limit(50);
    const savedToday = actor.userId ? await this.savedToday(actor.organizationId, actor.userId) : 0;
    return { lists: rows, savedToday, dailyLimit: LINKEDIN_DAILY_MAX };
  }

  private async savedToday(organizationId: string, userId: string): Promise<number> {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(prospects)
      .where(
        and(
          eq(prospects.organizationId, organizationId),
          eq(prospects.addedBy, userId),
          eq(prospects.source, 'linkedin'),
          gt(prospects.createdAt, startOfIndiaDay()),
        ),
      );
    return Number(n);
  }

  private async linkedinList(actor: ProspectingActor, listId: unknown, listName: unknown): Promise<ListRow> {
    const id = str(listId).trim();
    if (id) {
      const list = await this.findList(actor.organizationId, id);
      if (list.source !== 'linkedin') throw new BadRequestException('Pick a list made from LinkedIn, or give a new list name.');
      await this.db.update(prospectLists).set({ updatedAt: new Date() }).where(eq(prospectLists.id, list.id));
      return list;
    }
    const name = str(listName).trim().slice(0, 200);
    if (!name) throw new BadRequestException('Pick a list or give a new list name.');
    const [same] = await this.db
      .select()
      .from(prospectLists)
      .where(and(eq(prospectLists.organizationId, actor.organizationId), eq(prospectLists.source, 'linkedin'), eq(prospectLists.name, name)))
      .limit(1);
    if (same) return same;
    const [row] = await this.db
      .insert(prospectLists)
      .values({
        organizationId: actor.organizationId,
        name,
        source: 'linkedin',
        filters: {},
        maxPeople: MAX_PEOPLE_MAX,
        status: 'ready',
        createdBy: actor.userId,
      })
      .returning();
    return row;
  }

  private async findList(organizationId: string, id: string): Promise<ListRow> {
    const [row] = await this.db
      .select()
      .from(prospectLists)
      .where(and(eq(prospectLists.id, id), eq(prospectLists.organizationId, organizationId)))
      .limit(1);
    if (!row) throw new NotFoundException('Prospect list not found');
    return row;
  }

  private async stageCounts(listIds: string[]): Promise<Map<string, Record<string, number>>> {
    const out = new Map<string, Record<string, number>>();
    if (!listIds.length) return out;
    const rows = await this.db
      .select({ listId: prospects.listId, stage: prospects.stage, n: sql<number>`count(*)::int` })
      .from(prospects)
      .where(inArray(prospects.listId, listIds))
      .groupBy(prospects.listId, prospects.stage);
    for (const r of rows) {
      const c = out.get(r.listId) ?? {};
      c[r.stage] = Number(r.n);
      out.set(r.listId, c);
    }
    return out;
  }

  /** Research lists: companies per status (found / approved / rejected / researched). */
  private async companyCounts(listIds: string[]): Promise<Map<string, Record<string, number>>> {
    const out = new Map<string, Record<string, number>>();
    if (!listIds.length) return out;
    const rows = await this.db
      .select({ listId: prospectCompanies.listId, status: prospectCompanies.status, n: sql<number>`count(*)::int` })
      .from(prospectCompanies)
      .where(inArray(prospectCompanies.listId, listIds))
      .groupBy(prospectCompanies.listId, prospectCompanies.status);
    for (const r of rows) {
      const c = out.get(r.listId) ?? {};
      c[r.status] = Number(r.n);
      out.set(r.listId, c);
    }
    return out;
  }

  private listView(r: ListRow, counts: Record<string, number>, companies?: Record<string, number>) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return {
      id: r.id,
      name: r.name,
      source: r.source,
      brief: r.brief ?? null,
      ...(r.source === 'research'
        ? { companies: Object.fromEntries(['found', 'approved', 'rejected', 'researched'].map((s) => [s, companies?.[s] ?? 0])) }
        : {}),
      filters: r.filters,
      maxPeople: r.maxPeople,
      status: r.status,
      /** What a building list is doing: discover / people (research lists) or check (Check emails). */
      phase: r.phase,
      matchedTotal: r.matchedTotal,
      enrichCalls: r.enrichCalls,
      verifyCalls: r.verifyCalls,
      lastError: r.lastError,
      counts: Object.fromEntries(STAGES.map((s) => [s, counts[s] ?? 0])),
      total,
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async lists(organizationId: string) {
    const rows = await this.db
      .select()
      .from(prospectLists)
      .where(eq(prospectLists.organizationId, organizationId))
      .orderBy(desc(prospectLists.createdAt))
      .limit(200);
    const counts = await this.stageCounts(rows.map((r) => r.id));
    const companies = await this.companyCounts(rows.filter((r) => r.source === 'research').map((r) => r.id));
    return { lists: rows.map((r) => this.listView(r, counts.get(r.id) ?? {}, companies.get(r.id))) };
  }

  async getList(organizationId: string, id: string) {
    const row = await this.findList(organizationId, id);
    const counts = await this.stageCounts([row.id]);
    const companies = row.source === 'research' ? await this.companyCounts([row.id]) : new Map();
    return this.listView(row, counts.get(row.id) ?? {}, companies.get(row.id));
  }

  async people(
    organizationId: string,
    listId: string,
    opts: { stage?: string; q?: string; limit?: number; offset?: number } = {},
  ) {
    await this.findList(organizationId, listId);
    const conds = [eq(prospects.listId, listId), eq(prospects.organizationId, organizationId)];
    if (opts.stage && (STAGES as string[]).includes(opts.stage)) conds.push(eq(prospects.stage, opts.stage as ProspectStage));
    const q = (opts.q ?? '').trim().slice(0, 100);
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(prospects.name, like), ilike(prospects.company, like), ilike(prospects.email, like), ilike(prospects.title, like))!);
    }
    const limit = Math.min(200, Math.max(1, Math.floor(opts.limit ?? 50)));
    const offset = Math.max(0, Math.floor(opts.offset ?? 0));
    const [rows, [{ n }]] = await Promise.all([
      this.db
        .select()
        .from(prospects)
        .where(and(...conds))
        // Research lists: best buyer first (role match); others in the order they were added.
        .orderBy(sql`${prospects.roleMatch} desc nulls last`, asc(prospects.createdAt), asc(prospects.id))
        .limit(limit)
        .offset(offset),
      this.db.select({ n: sql<number>`count(*)::int` }).from(prospects).where(and(...conds)),
    ]);
    return { total: Number(n), people: rows.map((r) => this.personView(r)) };
  }

  private personView(r: ProspectRow) {
    return {
      id: r.id,
      name: r.name,
      title: r.title,
      company: r.company,
      companyDomain: r.companyDomain,
      city: r.city,
      country: r.country,
      profileUrl: r.profileUrl,
      email: r.email,
      emailStatus: r.emailStatus,
      /** provider | website | guess */
      emailSource: r.emailSource,
      companyEmail: r.companyEmail,
      /** research lists: how well the title matches the buyer titles (0–100), and the page they were found on. */
      roleMatch: r.roleMatch,
      sourceUrl: r.sourceUrl,
      /** The company's purchase team (its purchase@ address), not a person. */
      team: isTeamRef(r.providerRef),
      /** R4: the personal first line for a cold email ({{opener}}); null = not written yet. */
      opener: r.opener || null,
      repliedAt: r.repliedAt?.toISOString() ?? null,
      leadId: r.leadId,
      stage: r.stage,
      sentToLinkedinAt: r.sentToLinkedinAt?.toISOString() ?? null,
    };
  }

  // ── Run ──

  /** Starts (or resumes) building the list. Uses the org's provider credits. */
  /**
   * LinkedIn lists: find emails for free (company website, then a name-pattern guess where the
   * domain takes mail) for everyone not tried yet; checked afterwards when the org has a checker.
   */
  async findEmails(organizationId: string, id: string) {
    const list = await this.findList(organizationId, id);
    if (list.source !== 'linkedin') throw new BadRequestException('Finding emails for free works on lists saved from LinkedIn.');
    if (list.status === 'building') throw new BadRequestException('This list is already built or being built.');
    const runId = randomUUID();
    await this.db
      .update(prospectLists)
      .set({ status: 'building', runId, lastError: null, startedAt: new Date(), finishedAt: null, updatedAt: new Date() })
      .where(eq(prospectLists.id, id));
    await this.enqueue(organizationId, id, runId, 0);
    return this.getList(organizationId, id);
  }

  async start(organizationId: string, id: string) {
    const list = await this.findList(organizationId, id);
    if (list.source === 'linkedin')
      throw new BadRequestException('This list is filled from LinkedIn with the Leadhood extension; there is nothing to start.');
    if (list.source === 'research') return this.moduleRef.get(ResearchService, { strict: false }).start(organizationId, id);
    if (!['draft', 'paused', 'failed'].includes(list.status))
      throw new BadRequestException('This list is already built or being built.');
    const settings = this.settingsView(await this.settingsRow(organizationId));
    if (!settings.apolloKeySet) throw new BadRequestException(PROSPECTING_ERRORS.noApolloKey);
    if (!settings.ready) throw new BadRequestException(PROSPECTING_ERRORS.noVerifierKey);
    const runId = randomUUID();
    const [row] = await this.db
      .update(prospectLists)
      .set({ status: 'building', runId, lastError: null, startedAt: list.startedAt ?? new Date(), finishedAt: null, updatedAt: new Date() })
      .where(and(eq(prospectLists.id, id), inArray(prospectLists.status, ['draft', 'paused', 'failed'])))
      .returning();
    if (!row) throw new BadRequestException('This list is already built or being built.');
    await this.enqueue(organizationId, id, runId, 0);
    return this.getList(organizationId, id);
  }

  async pause(organizationId: string, id: string) {
    await this.findList(organizationId, id);
    await this.db
      .update(prospectLists)
      .set({ status: 'paused', runId: null, updatedAt: new Date() })
      .where(and(eq(prospectLists.id, id), eq(prospectLists.status, 'building')));
    return this.getList(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    await this.findList(organizationId, id);
    await this.db
      .delete(prospectLists)
      .where(and(eq(prospectLists.id, id), eq(prospectLists.organizationId, organizationId)));
    return { deleted: true };
  }

  /** Queues the next step of a list (used by ResearchService too). */
  async enqueue(organizationId: string, listId: string, runId: string, delayMs: number) {
    await this.queue.add(
      'step',
      { organizationId, listId, runId },
      {
        delay: Math.max(0, delayMs),
        jobId: `prospect-${listId}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        removeOnComplete: true,
        removeOnFail: 100,
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
      },
    );
  }

  /** Ends a list's run (used by ResearchService too). */
  async stop(listId: string, status: 'paused' | 'failed' | 'ready', lastError: string | null) {
    await this.db
      .update(prospectLists)
      .set({
        status,
        runId: null,
        lastError,
        ...(status === 'ready' ? { finishedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(prospectLists.id, listId));
  }

  /** The worker gave up on a step after its retries. */
  async markFailed(job: ProspectingJob) {
    const [list] = await this.db.select().from(prospectLists).where(eq(prospectLists.id, job.listId)).limit(1);
    if (list?.runId === job.runId) await this.stop(job.listId, 'failed', PROSPECTING_ERRORS.providerDown);
  }

  /**
   * One step of a list being built: a search page, then enrichment batches, then check batches.
   * Each step queues the next one. A step from an older run (paused / resumed since) does nothing.
   */
  async runStep(job: ProspectingJob): Promise<void> {
    const [list] = await this.db
      .select()
      .from(prospectLists)
      .where(and(eq(prospectLists.id, job.listId), eq(prospectLists.organizationId, job.organizationId)))
      .limit(1);
    if (!list || list.status !== 'building' || list.runId !== job.runId) return;
    const settings = await this.settingsRow(list.organizationId);
    if (list.phase === 'check') return this.checkRunStep(list, settings, job.runId);
    if (list.source === 'linkedin') return this.linkedinRunStep(list, settings, job.runId);
    if (list.source === 'research') return this.moduleRef.get(ResearchService, { strict: false }).runStep(list, job.runId);
    if (!settings?.apolloApiKey) return this.stop(list.id, 'paused', PROSPECTING_ERRORS.noApolloKey);
    const verifier = (settings.verifier ?? 'none') as Verifier;
    if (verifier !== 'none' && !settings.verifierApiKey)
      return this.stop(list.id, 'paused', PROSPECTING_ERRORS.noVerifierKey);
    let phase: 'apollo' | 'verifier' = 'apollo';
    try {
      if (list.nextPage > 0) {
        await this.searchStep(list, settings.apolloApiKey);
        return this.enqueue(list.organizationId, list.id, job.runId, STEP_DELAY_MS);
      }
      if (await this.enrichStep(list, settings)) return this.enqueue(list.organizationId, list.id, job.runId, STEP_DELAY_MS);
      phase = 'verifier';
      if (verifier !== 'none' && (await this.verifyStep(list, settings)))
        return this.enqueue(list.organizationId, list.id, job.runId, STEP_DELAY_MS);
      return this.stop(list.id, 'ready', null);
    } catch (err) {
      if (err instanceof ProviderError) {
        if (err.code === 'rate_limited') return this.enqueue(list.organizationId, list.id, job.runId, RATE_LIMIT_DELAY_MS);
        if (err.code === 'bad_key')
          return this.stop(list.id, 'paused', phase === 'apollo' ? PROSPECTING_ERRORS.apolloBadKey : PROSPECTING_ERRORS.verifierBadKey);
        if (err.code === 'no_credits')
          return this.stop(list.id, 'paused', phase === 'apollo' ? PROSPECTING_ERRORS.apolloNoCredits : PROSPECTING_ERRORS.verifierNoCredits);
      }
      throw err;
    }
  }

  /**
   * Free email finding for a LinkedIn list (Find emails): website steps of 5 people, then, when
   * the org has an email checker with a key, the usual check steps. Without a checker the emails
   * stay unchecked (stage enriched), and cold email does not use them.
   */
  private async linkedinRunStep(list: ListRow, settings: SettingsRow | null, runId: string) {
    try {
      if (await this.websiteStep(list)) return this.enqueue(list.organizationId, list.id, runId, STEP_DELAY_MS);
      if (settings && settings.verifier !== 'none' && settings.verifierApiKey && (await this.verifyStep(list, settings)))
        return this.enqueue(list.organizationId, list.id, runId, STEP_DELAY_MS);
      return this.stop(list.id, 'ready', null);
    } catch (err) {
      if (err instanceof ProviderError) {
        if (err.code === 'rate_limited') return this.enqueue(list.organizationId, list.id, runId, RATE_LIMIT_DELAY_MS);
        if (err.code === 'bad_key') return this.stop(list.id, 'paused', PROSPECTING_ERRORS.verifierBadKey);
        if (err.code === 'no_credits') return this.stop(list.id, 'paused', PROSPECTING_ERRORS.verifierNoCredits);
      }
      throw err;
    }
  }

  /**
   * Check emails (any list): checks every unchecked email with the org's checker (ZeroBounce or
   * Hunter, one credit each; results from the last 90 days are reused for free). Unchecked
   * emails are guesses or addresses read from a website; cold email uses only checked ones.
   */
  async checkEmails(organizationId: string, id: string) {
    const list = await this.findList(organizationId, id);
    if (list.status === 'building') throw new BadRequestException('This list is already built or being built.');
    const settings = await this.settingsRow(organizationId);
    if (!settings || settings.verifier === 'none' || !settings.verifierApiKey) throw new BadRequestException(PROSPECTING_ERRORS.noChecker);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(prospects)
      .where(and(eq(prospects.listId, id), eq(prospects.stage, 'enriched'), isNotNull(prospects.email)));
    if (!Number(n)) throw new BadRequestException(PROSPECTING_ERRORS.nothingToCheck);
    const runId = randomUUID();
    await this.db
      .update(prospectLists)
      .set({ status: 'building', phase: 'check', runId, lastError: null, finishedAt: null, updatedAt: new Date() })
      .where(eq(prospectLists.id, id));
    await this.enqueue(organizationId, id, runId, 0);
    return this.getList(organizationId, id);
  }

  private async checkRunStep(list: ListRow, settings: SettingsRow | null, runId: string) {
    if (!settings || settings.verifier === 'none' || !settings.verifierApiKey)
      return this.stop(list.id, 'paused', PROSPECTING_ERRORS.noChecker);
    try {
      if (await this.verifyStep(list, settings)) return this.enqueue(list.organizationId, list.id, runId, STEP_DELAY_MS);
      return this.stop(list.id, 'ready', null);
    } catch (err) {
      if (err instanceof ProviderError) {
        if (err.code === 'rate_limited') return this.enqueue(list.organizationId, list.id, runId, RATE_LIMIT_DELAY_MS);
        if (err.code === 'bad_key') return this.stop(list.id, 'paused', PROSPECTING_ERRORS.verifierBadKey);
        if (err.code === 'no_credits') return this.stop(list.id, 'paused', PROSPECTING_ERRORS.verifierNoCredits);
      }
      throw err;
    }
  }

  /**
   * One email-check step for a list (research lists use it after finding people): checks up to 20
   * unchecked emails when the org has a checker with a key. False when there is nothing to do.
   */
  async checkEmailsStep(list: ListRow): Promise<boolean> {
    const settings = await this.settingsRow(list.organizationId);
    if (!settings || settings.verifier === 'none' || !settings.verifierApiKey) return false;
    return this.verifyStep(list, settings);
  }

  /** Swapped in tests. */
  protected finderDeps(): FinderDeps {
    return realFinderDeps;
  }

  /** Website + name pattern for up to 5 people not tried yet; one site lookup per company. */
  private async websiteStep(list: ListRow): Promise<boolean> {
    const batch = await this.db
      .select()
      .from(prospects)
      .where(
        and(
          eq(prospects.listId, list.id),
          isNull(prospects.emailTriedAt),
          isNull(prospects.email),
          inArray(prospects.stage, ['no_email', 'linkedin']),
        ),
      )
      .orderBy(asc(prospects.createdAt))
      .limit(WEBSITE_BATCH);
    if (!batch.length) return false;
    const sites = new Map<string, CompanySite>();
    const found: { id: string; email: string }[] = [];
    for (const p of batch) {
      const key = (p.company || '').trim().toLowerCase();
      let site = key ? sites.get(key) : undefined;
      if (!site) {
        // A colleague of this person in the list may already have the company's website.
        const known =
          p.companyDomain ||
          (key
            ? (
                await this.db
                  .select({ d: prospects.companyDomain })
                  .from(prospects)
                  .where(and(eq(prospects.listId, list.id), sql`lower(${prospects.company}) = ${key}`, isNotNull(prospects.companyDomain)))
                  .limit(1)
              )[0]?.d ?? null
            : null);
        site = known || key ? await findCompanySite(p.company, known, this.finderDeps()) : { domain: null, siteEmails: [], takesMail: false };
        if (key) sites.set(key, site);
      }
      const pick = chooseEmail({ name: p.name, domain: site.domain, siteEmails: site.siteEmails, domainTakesMail: site.takesMail });
      await this.db
        .update(prospects)
        .set({
          companyDomain: site.domain ?? p.companyDomain,
          companyEmail: pick.companyEmail,
          email: pick.email,
          emailSource: pick.source,
          emailStatus: pick.email ? 'unknown' : null,
          emailTriedAt: new Date(),
          ...(pick.email ? { stage: 'enriched' as const } : {}),
          updatedAt: new Date(),
        })
        .where(eq(prospects.id, p.id));
      if (pick.email) found.push({ id: p.id, email: pick.email });
    }
    // Unsubscribed or blocked addresses are never used.
    const blocked = await this.blockedEmails(list.organizationId, found.map((f) => f.email));
    const skip = found.filter((f) => blocked.has(f.email)).map((f) => f.id);
    if (skip.length) await this.db.update(prospects).set({ stage: 'skipped', updatedAt: new Date() }).where(inArray(prospects.id, skip));
    return true;
  }

  /** Reads one search page. Only people the provider has an email for are kept (saves paid lookups). */
  private async searchStep(list: ListRow, apolloKey: string) {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(prospects)
      .where(eq(prospects.listId, list.id));
    const want = list.maxPeople - Number(n);
    if (want <= 0) {
      await this.db.update(prospectLists).set({ nextPage: 0, updatedAt: new Date() }).where(eq(prospectLists.id, list.id));
      return;
    }
    const page = await this.apollo(apolloKey).search(list.filters, list.nextPage, SEARCH_PAGE_MAX);
    const keep = page.people.filter((p) => p.hasEmail).slice(0, want);
    if (keep.length)
      await this.db
        .insert(prospects)
        .values(
          keep.map((p) => ({
            organizationId: list.organizationId,
            listId: list.id,
            providerRef: p.ref,
            name: p.name,
            title: p.title,
            company: p.company,
          })),
        )
        .onConflictDoNothing();
    const lastPage =
      page.people.length < SEARCH_PAGE_MAX ||
      list.nextPage * SEARCH_PAGE_MAX >= page.total ||
      list.nextPage >= MAX_SEARCH_PAGES ||
      keep.length >= want;
    await this.db
      .update(prospectLists)
      .set({ nextPage: lastPage ? 0 : list.nextPage + 1, matchedTotal: page.total, updatedAt: new Date() })
      .where(eq(prospectLists.id, list.id));
  }

  /** Lower-case addresses this org must never use: bounced, blocked, unsubscribed. */
  async blockedEmails(organizationId: string, emails: string[]): Promise<Set<string>> {
    const all = [...new Set(emails.map((e) => e.toLowerCase()))];
    const out = new Set<string>();
    if (!all.length) return out;
    const [blocked, unsubscribed] = await Promise.all([
      this.db
        .select({ e: emailSuppressions.address })
        .from(emailSuppressions)
        .where(and(eq(emailSuppressions.organizationId, organizationId), inArray(sql`lower(${emailSuppressions.address})`, all))),
      this.db
        .select({ e: emailContactPreferences.email })
        .from(emailContactPreferences)
        .where(
          and(
            eq(emailContactPreferences.organizationId, organizationId),
            eq(emailContactPreferences.status, 'unsubscribed'),
            inArray(sql`lower(${emailContactPreferences.email})`, all),
          ),
        ),
    ]);
    blocked.forEach((r) => out.add(r.e.toLowerCase()));
    unsubscribed.forEach((r) => out.add(r.e.toLowerCase()));
    return out;
  }

  /** Saved checks younger than VERIFY_CACHE_DAYS. */
  private async cachedChecks(organizationId: string, emails: string[]): Promise<Map<string, EmailCheckStatus>> {
    const out = new Map<string, EmailCheckStatus>();
    if (!emails.length) return out;
    const since = new Date(Date.now() - VERIFY_CACHE_DAYS * 86_400_000);
    const rows = await this.db
      .select({ email: emailVerifications.email, status: emailVerifications.status })
      .from(emailVerifications)
      .where(
        and(
          eq(emailVerifications.organizationId, organizationId),
          inArray(emailVerifications.email, emails),
          gt(emailVerifications.checkedAt, since),
        ),
      );
    rows.forEach((r) => out.set(r.email, r.status));
    return out;
  }

  /** The final stage for an email whose status is known. */
  private finalStage(status: EmailCheckStatus, allowRisky: boolean): ProspectStage {
    return isUsable(status, allowRisky) ? 'verified' : 'invalid';
  }

  /** Enriches up to 10 people. With no checker, the provider's own status is final. */
  private async enrichStep(list: ListRow, settings: SettingsRow): Promise<boolean> {
    const batch = await this.db
      .select()
      .from(prospects)
      .where(and(eq(prospects.listId, list.id), eq(prospects.stage, 'found')))
      .orderBy(asc(prospects.createdAt))
      .limit(ENRICH_BATCH);
    if (!batch.length) return false;
    const found = await this.apollo(settings.apolloApiKey!).enrich(batch.map((p) => p.providerRef));
    await this.db
      .update(prospectLists)
      .set({ enrichCalls: sql`${prospectLists.enrichCalls} + ${batch.length}`, updatedAt: new Date() })
      .where(eq(prospectLists.id, list.id));
    const byRef = new Map<string, EnrichedPerson>(found.map((p) => [p.ref, p]));
    const emails = found.map((p) => p.email).filter((e): e is string => !!e);
    const [blocked, cached] = await Promise.all([
      this.blockedEmails(list.organizationId, emails),
      this.cachedChecks(list.organizationId, emails),
    ]);
    const checker = settings.verifier !== 'none';
    for (const p of batch) {
      const e = byRef.get(p.providerRef);
      const now = new Date();
      if (!e?.email) {
        await this.db
          .update(prospects)
          .set({
            ...(e ? this.enrichedFields(e) : {}),
            email: null,
            emailStatus: null,
            stage: 'no_email',
            updatedAt: now,
          })
          .where(eq(prospects.id, p.id));
        continue;
      }
      let status: EmailCheckStatus = e.providerStatus;
      let stage: ProspectStage;
      let checkedAt: Date | null = null;
      if (blocked.has(e.email)) stage = 'skipped';
      else if (cached.has(e.email)) {
        status = cached.get(e.email)!;
        stage = this.finalStage(status, settings.allowRisky);
        checkedAt = now;
      } else if (!checker || status === 'invalid') stage = this.finalStage(status, settings.allowRisky);
      else stage = 'enriched';
      await this.db
        .update(prospects)
        .set({ ...this.enrichedFields(e), email: e.email, emailSource: 'provider', emailStatus: status, emailCheckedAt: checkedAt, stage, updatedAt: now })
        .where(eq(prospects.id, p.id));
    }
    return true;
  }

  private enrichedFields(e: EnrichedPerson) {
    return {
      ...(e.name ? { name: e.name } : {}),
      ...(e.title ? { title: e.title } : {}),
      ...(e.company ? { company: e.company } : {}),
      companyDomain: e.companyDomain,
      city: e.city,
      country: e.country,
      profileUrl: e.profileUrl,
    };
  }

  /** Checks up to 20 emails with the org's email checker; results are saved for 90 days. */
  private async verifyStep(list: ListRow, settings: SettingsRow): Promise<boolean> {
    const batch = await this.db
      .select()
      .from(prospects)
      .where(and(eq(prospects.listId, list.id), eq(prospects.stage, 'enriched'), isNotNull(prospects.email)))
      .orderBy(asc(prospects.createdAt))
      .limit(VERIFY_BATCH);
    if (!batch.length) return false;
    const client = this.checker(settings);
    for (const p of batch) {
      const email = p.email!.toLowerCase();
      const cached = (await this.cachedChecks(list.organizationId, [email])).get(email);
      let status = cached;
      if (!status) {
        const result = await client.check(email);
        // The owner of the address asked not to be processed (Hunter 451): drop it, never retry.
        status = result === 'opted_out' ? 'invalid' : result;
        await this.db
          .update(prospectLists)
          .set({ verifyCalls: sql`${prospectLists.verifyCalls} + 1`, updatedAt: new Date() })
          .where(eq(prospectLists.id, list.id));
        await this.db
          .insert(emailVerifications)
          .values({ organizationId: list.organizationId, email, status, provider: settings.verifier, checkedAt: new Date() })
          .onConflictDoUpdate({
            target: [emailVerifications.organizationId, emailVerifications.email],
            set: { status, provider: settings.verifier, checkedAt: new Date() },
          });
        if (result === 'opted_out') {
          await this.db
            .update(prospects)
            .set({ email: null, emailStatus: null, emailSource: null, stage: 'skipped', updatedAt: new Date() })
            .where(eq(prospects.id, p.id));
          continue;
        }
      }
      await this.db
        .update(prospects)
        .set({ emailStatus: status, emailCheckedAt: new Date(), stage: this.finalStage(status, settings.allowRisky), updatedAt: new Date() })
        .where(eq(prospects.id, p.id));
    }
    return true;
  }

  // ── Outreach (R4) ──

  /** The owner edits (or clears) one contact's opening line. */
  async updateOpener(organizationId: string, prospectId: string, opener: unknown) {
    const text = typeof opener === 'string' ? opener : '';
    const clean = text.trim() ? cleanOpener(text) : '';
    if (text.trim() && !clean) throw new BadRequestException('Write one or two plain sentences, without links.');
    const [row] = await this.db
      .update(prospects)
      .set({ opener: clean, updatedAt: new Date() })
      .where(and(eq(prospects.id, prospectId), eq(prospects.organizationId, organizationId)))
      .returning();
    if (!row) throw new NotFoundException('Prospect not found');
    return this.personView(row);
  }

  /**
   * Someone in a Prospecting list answered a cold email: they become a lead (or join the lead
   * that already has their email), with what research found about them, and the prospect shows
   * Replied. Returns the lead id, or null when nobody in the list has that email.
   */
  async leadFromReply(reply: ProspectReply): Promise<string | null> {
    const email = reply.email.trim().toLowerCase();
    const [p] = await this.db
      .select()
      .from(prospects)
      .where(
        and(
          eq(prospects.organizationId, reply.organizationId),
          eq(prospects.listId, reply.prospectListId),
          sql`lower(${prospects.email}) = ${email}`,
        ),
      )
      .limit(1);
    if (!p) return null;
    let leadId = p.leadId;
    if (!leadId) {
      const [existing] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.organizationId, reply.organizationId), sql`lower(${leads.email}) = ${email}`, isNull(leads.deletedAt)))
        .limit(1);
      leadId = existing?.id ?? null;
    }
    if (!leadId) {
      const [company] = p.companyId
        ? await this.db
            .select({ fitReason: prospectCompanies.fitReason, phone: prospectCompanies.phone })
            .from(prospectCompanies)
            .where(eq(prospectCompanies.id, p.companyId))
            .limit(1)
        : [];
      const team = isTeamRef(p.providerRef);
      // Data on the lead, so English (repo rule).
      const lead = (await this.moduleRef.get(LeadsService, { strict: false }).create(reply.organizationId, null, {
        name: team ? `${p.company || 'Company'} purchase team` : p.name,
        email,
        company: p.company ?? undefined,
        source: 'email',
        customerData: {
          prospecting: {
            title: p.title,
            website: p.companyDomain,
            companyPhone: company?.phone ?? null,
            linkedin: p.profileUrl,
            foundOn: p.sourceUrl,
            whyThem: company?.fitReason ?? null,
            opener: p.opener || null,
            campaign: reply.campaignName,
            reply: reply.snippet,
          },
        },
      })) as { id?: string } | null;
      leadId = lead?.id ?? null;
    }
    await this.db
      .update(prospects)
      .set({ repliedAt: p.repliedAt ?? new Date(), leadId: leadId ?? p.leadId, updatedAt: new Date() })
      .where(eq(prospects.id, p.id));
    return leadId;
  }

  // ── Output ──

  /**
   * Puts the list's people who have a LinkedIn profile into the LinkedIn queue (Social Media →
   * LinkedIn). A person still presses LinkedIn's own Send there.
   */
  async sendToLinkedin(actor: ProspectingActor, listId: string, ids?: unknown) {
    const list = await this.findList(actor.organizationId, listId);
    const pick = Array.isArray(ids) ? ids.map(str).filter(Boolean).slice(0, 1000) : [];
    const conds = [
      eq(prospects.listId, listId),
      eq(prospects.organizationId, actor.organizationId),
      isNotNull(prospects.profileUrl),
      isNull(prospects.sentToLinkedinAt),
      inArray(prospects.stage, ['verified', 'no_email', 'invalid', 'enriched']),
    ];
    if (pick.length) conds.push(inArray(prospects.id, pick));
    const rows = await this.db.select().from(prospects).where(and(...conds)).limit(5000);
    if (!rows.length) return { added: 0, updated: 0, alreadyQueued: 0, skipped: 0, people: 0 };
    const linkedin = this.moduleRef.get(LinkedinOutreachService, { strict: false });
    // Research lists: why each company fits goes with the person, for the connection note.
    const companyIds = [...new Set(rows.map((r) => r.companyId).filter((v): v is string => !!v))];
    const fit = new Map<string, string | null>(
      companyIds.length
        ? (
            await this.db
              .select({ id: prospectCompanies.id, fitReason: prospectCompanies.fitReason })
              .from(prospectCompanies)
              .where(inArray(prospectCompanies.id, companyIds))
          ).map((c) => [c.id, c.fitReason])
        : [],
    );
    const total = { added: 0, updated: 0, alreadyQueued: 0, skipped: 0 };
    for (let i = 0; i < rows.length; i += LINKEDIN_CHUNK) {
      const chunk = rows.slice(i, i + LINKEDIN_CHUNK);
      const r = await linkedin.importPeople(
        actor.organizationId,
        actor.userId,
        chunk.map((p) => ({
          name: p.name,
          profileUrl: p.profileUrl,
          title: p.title,
          company: p.company,
          city: p.city,
          notes: linkedinNotes(p, p.companyId ? (fit.get(p.companyId) ?? null) : null),
        })),
        list.source === 'linkedin' ? 'extension' : list.source === 'research' ? 'research' : 'apollo',
      );
      total.added += r.added;
      total.updated += r.updated;
      total.alreadyQueued += r.alreadyQueued;
      total.skipped += r.skipped;
      await this.db
        .update(prospects)
        .set({ sentToLinkedinAt: new Date(), stage: sql<ProspectStage>`case when ${prospects.stage} = 'verified' then 'verified' else 'linkedin' end`, updatedAt: new Date() })
        .where(inArray(prospects.id, chunk.map((p) => p.id)));
    }
    return { ...total, people: rows.length };
  }

  /** CSV of the list. usableOnly (default) = only people with a usable email. */
  async exportCsv(organizationId: string, listId: string, usableOnly = true) {
    const list = await this.findList(organizationId, listId);
    const conds = [eq(prospects.listId, listId), eq(prospects.organizationId, organizationId)];
    if (usableOnly) conds.push(eq(prospects.stage, 'verified'));
    const rows = await this.db
      .select()
      .from(prospects)
      .where(and(...conds))
      .orderBy(asc(prospects.createdAt))
      .limit(EXPORT_MAX);
    const csv = toCsv(
      ['Name', 'Title', 'Company', 'Website', 'City', 'Country', 'Email', 'Email status', 'Email from', 'Company email', 'LinkedIn', 'Stage'],
      rows.map((p) => [p.name, p.title, p.company, p.companyDomain, p.city, p.country, p.email, p.emailStatus, p.emailSource, p.companyEmail, p.profileUrl, p.stage]),
    );
    const safe = list.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'prospects';
    return { filename: `${safe}.csv`, rows: rows.length, csv };
  }
}
