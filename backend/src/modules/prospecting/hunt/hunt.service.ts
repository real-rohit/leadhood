import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { prospectCompanies, prospectLists, prospectingSettings, prospects, type HuntConfig } from '../../../core/database/schema/prospecting.js';
import { huntEvents, huntMonitors, prospectSignals, type HuntEventKind } from '../../../core/database/schema/leadhood.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { users } from '../../../core/database/schema/users.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { isSocialApprover } from '../../social/social.util.js';
import { startOfIndiaDay } from '../../social/linkedin-outreach/linkedin-outreach.util.js';
import { extractPage } from '../../website-check/page-extract.util.js';
import { ScrapingdogService, demoMode } from '../scrapingdog.service.js';
import { cachedLlm } from './llm-cache.js';
import { geminiLlm } from './gemini-llm.js';
import { runFixedPlan, templateOpener } from './hunt.fallback.js';
import { aiProvider, type AiProvider } from './ai-provider.js';
import { ProviderError } from '../providers/provider-error.js';
import { teamRef, isTeamRef } from '../people.util.js';
import type { ProspectingActor } from '../prospecting.service.js';
import { anthropicLlm, runHuntAgent, type AgentEvent, type HuntLlm } from './hunt.agent.js';
import { HuntToolbox, SCRAPINGDOG_DOWN, type HuntCompany, type HuntRepo } from './hunt.tools.js';
import { HOT_SCORE, domainOf, intentScore, nameKey, type NewSignal } from './intent.util.js';
import {
  HUNT_OPENER_SCHEMA,
  HUNT_OPENER_SYSTEM,
  citeable,
  huntOpenerPrompt,
  initialOutreachStatus,
  parseHuntOpeners,
} from './hunt-openers.util.js';
import { LeadhoodMailer } from './leadhood-mailer.js';
import { HUNT_ERRORS, HUNT_QUEUE, type HuntJob, type HuntRunJob } from './hunt.constants.js';

type ListRow = typeof prospectLists.$inferSelect;
type CompanyRow = typeof prospectCompanies.$inferSelect;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

/** Companies that get an opener per run (best scores first), and the lowest score worth one. */
const OPENER_COMPANIES = 15;
const OPENER_MIN_SCORE = 20;

/**
 * Leadhood hunts: a plain-English hunt runs as an agent (Claude plans, Scrapingdog answers),
 * companies get an intent score from stored signals, openers cite one signal each and wait for
 * approval, and monitors re-run saved hunts and alert on new hot companies.
 */
@Injectable()
export class HuntService {
  private readonly logger = new Logger(HuntService.name);
  private readonly mailer = new LeadhoodMailer();

  constructor(
    private readonly database: DatabaseService,
    private readonly scrapingdog: ScrapingdogService,
    private readonly moduleRef: ModuleRef,
    @Optional() @InjectQueue(HUNT_QUEUE) private readonly queue?: Queue<HuntJob>,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Which brain plans the hunt: Claude, Gemini, or none (the fixed plan). Swapped in tests. */
  protected aiProvider(): AiProvider {
    return aiProvider();
  }

  /** Swapped in tests. Answers are recorded; in demo mode only recorded answers are served (offline replay). */
  protected llm(): HuntLlm {
    if (demoMode()) return cachedLlm(this.db, null);
    return cachedLlm(this.db, this.aiProvider() === 'gemini' ? geminiLlm() : anthropicLlm());
  }

  // ── Hunts ──

  /** Owner or admin. Saves the hunt and starts it. */
  async create(actor: ProspectingActor, input: Record<string, unknown>) {
    if (!isSocialApprover(actor.role)) throw new ForbiddenException('Only the owner or an admin can start a hunt.');
    const query = str(input.query).replace(/\s+/g, ' ').trim();
    if (query.length < 8) throw new BadRequestException('Describe the businesses to find in a few words.');
    const hunt: HuntConfig = {
      query: query.slice(0, 300),
      country: /^[a-z]{2}$/i.test(str(input.country)) ? str(input.country).toLowerCase() : 'in',
      maxCompanies: clampInt(input.maxCompanies, 5, 60, 20),
      creditBudget: clampInt(input.creditBudget, 50, 2000, 400),
      summary: null,
    };
    const name = (str(input.name).trim() || query).slice(0, 200);
    const [list] = await this.db
      .insert(prospectLists)
      .values({
        organizationId: actor.organizationId,
        name,
        source: 'hunt',
        hunt,
        maxPeople: hunt.maxCompanies * 3,
        status: 'draft',
        createdBy: actor.userId,
      })
      .returning();
    if (input.start !== false) await this.start(actor.organizationId, list.id);
    return this.get(actor.organizationId, list.id);
  }

  /**
   * The org whose hunts every account can open read-only (LEADHOOD_SAMPLE_ORG_ID): the demo hunts
   * a new account sees before it adds a Scrapingdog key. Unset = no demo hunts.
   */
  sampleOrgId(): string | null {
    const v = (process.env.LEADHOOD_SAMPLE_ORG_ID || '').trim();
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null;
  }

  /** The org to read a hunt from: the caller's own, or the demo org when it is a demo hunt. */
  async readOrgForList(organizationId: string, listId: string): Promise<string> {
    const sample = this.sampleOrgId();
    if (!sample || sample === organizationId) return organizationId;
    const [row] = await this.db
      .select({ id: prospectLists.id })
      .from(prospectLists)
      .where(and(eq(prospectLists.id, listId), eq(prospectLists.organizationId, sample), eq(prospectLists.source, 'hunt')))
      .limit(1);
    return row ? sample : organizationId;
  }

  /** Same as readOrgForList, for a company's research brief. */
  async readOrgForCompany(organizationId: string, companyId: string): Promise<string> {
    const sample = this.sampleOrgId();
    if (!sample || sample === organizationId) return organizationId;
    const [row] = await this.db
      .select({ id: prospectCompanies.id })
      .from(prospectCompanies)
      .where(and(eq(prospectCompanies.id, companyId), eq(prospectCompanies.organizationId, sample)))
      .limit(1);
    return row ? sample : organizationId;
  }

  /** The org's own hunts, then the finished demo hunts (marked sample, read-only). */
  async listWithSamples(organizationId: string) {
    const own = await this.list(organizationId);
    const sample = this.sampleOrgId();
    if (!sample || sample === organizationId) return own;
    // An account that has its own copy of a demo hunt (a showcase account) doesn't see it twice.
    const ownNames = new Set(own.map((h) => h.name));
    const demos = (await this.list(sample))
      .filter((h) => h.status !== 'building' && !ownNames.has(h.name))
      .map((h) => ({ ...h, sample: true, monitor: null, lastError: null }));
    return [...own, ...demos];
  }

  async list(organizationId: string) {
    const rows = await this.db
      .select()
      .from(prospectLists)
      .where(and(eq(prospectLists.organizationId, organizationId), eq(prospectLists.source, 'hunt')))
      .orderBy(desc(prospectLists.createdAt))
      .limit(100);
    const ids = rows.map((r) => r.id);
    const counts = ids.length
      ? await this.db
          .select({
            listId: prospectCompanies.listId,
            companies: sql<number>`count(*)::int`,
            hot: sql<number>`count(*) filter (where ${prospectCompanies.intentScore} >= ${HOT_SCORE})::int`,
            top: sql<number>`coalesce(max(${prospectCompanies.intentScore}), 0)::int`,
          })
          .from(prospectCompanies)
          .where(inArray(prospectCompanies.listId, ids))
          .groupBy(prospectCompanies.listId)
      : [];
    const monitors = ids.length ? await this.db.select().from(huntMonitors).where(inArray(huntMonitors.listId, ids)) : [];
    const byList = new Map(counts.map((c) => [c.listId, c]));
    const monByList = new Map(monitors.map((m) => [m.listId, m]));
    return rows.map((r) => this.view(r, byList.get(r.id), monByList.get(r.id)));
  }

  private view(r: ListRow, counts?: { companies: number; hot: number; top: number }, monitor?: typeof huntMonitors.$inferSelect) {
    return {
      id: r.id,
      name: r.name,
      status: r.status,
      phase: r.phase,
      hunt: r.hunt,
      lastError: r.lastError,
      companies: counts?.companies ?? 0,
      hotCompanies: counts?.hot ?? 0,
      topScore: counts?.top ?? 0,
      monitor: monitor ? this.monitorView(monitor) : null,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      createdAt: r.createdAt,
    };
  }

  private async findHunt(organizationId: string, id: string): Promise<ListRow> {
    const [row] = await this.db
      .select()
      .from(prospectLists)
      .where(and(eq(prospectLists.id, id), eq(prospectLists.organizationId, organizationId), eq(prospectLists.source, 'hunt')))
      .limit(1);
    if (!row) throw new NotFoundException('Hunt not found');
    return row;
  }

  async get(organizationId: string, id: string) {
    const r = await this.findHunt(organizationId, id);
    const [counts] = await this.db
      .select({
        companies: sql<number>`count(*)::int`,
        hot: sql<number>`count(*) filter (where ${prospectCompanies.intentScore} >= ${HOT_SCORE})::int`,
        top: sql<number>`coalesce(max(${prospectCompanies.intentScore}), 0)::int`,
      })
      .from(prospectCompanies)
      .where(eq(prospectCompanies.listId, id));
    const [monitor] = await this.db.select().from(huntMonitors).where(eq(huntMonitors.listId, id)).limit(1);
    return this.view(r, counts, monitor);
  }

  /** Starts (or re-runs) a hunt. One run at a time per hunt. */
  async start(organizationId: string, id: string, opts: { monitor?: boolean } = {}) {
    const list = await this.findHunt(organizationId, id);
    if (list.status === 'building') throw new BadRequestException('This hunt is already running.');
    const { key } = await this.scrapingdog.keyFor(organizationId);
    if (!key && !demoMode()) throw new BadRequestException(HUNT_ERRORS.noScrapingdogKey);
    const runId = randomUUID();
    await this.db
      .update(prospectLists)
      .set({ status: 'building', phase: 'hunt', runId, lastError: null, startedAt: new Date(), finishedAt: null, updatedAt: new Date() })
      .where(eq(prospectLists.id, id));
    await this.event(id, runId, 'plan', opts.monitor ? `Monitor run: ${list.hunt?.query ?? list.name}` : `Hunt: ${list.hunt?.query ?? list.name}`);
    const job: HuntRunJob = { type: 'run', organizationId, listId: id, runId, monitor: !!opts.monitor };
    if (this.queue && process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
      await this.queue.add('run', job, { attempts: 1, removeOnComplete: 100, removeOnFail: 100, jobId: `hunt-${runId}` });
    } else {
      // No workers (local / demo): run in this process.
      setImmediate(() => void this.run(job).catch((err) => this.logger.error(`Hunt ${id} failed: ${err?.message || err}`)));
    }
    return this.get(organizationId, id);
  }

  async pause(organizationId: string, id: string) {
    await this.findHunt(organizationId, id);
    await this.db
      .update(prospectLists)
      .set({ status: 'paused', runId: null, updatedAt: new Date() })
      .where(and(eq(prospectLists.id, id), eq(prospectLists.status, 'building')));
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    await this.findHunt(organizationId, id);
    await this.db.delete(prospectLists).where(eq(prospectLists.id, id));
    return { ok: true };
  }

  private async event(listId: string, runId: string | null, kind: HuntEventKind, text: string, tool: string | null = null, data: Record<string, unknown> | null = null) {
    await this.db.insert(huntEvents).values({ listId, runId, kind, text: text.slice(0, 2000), tool, data });
  }

  /** The step log after a sequence number (the screen streams it). */
  async events(organizationId: string, id: string, after = 0) {
    const list = await this.findHunt(organizationId, id);
    const rows = await this.db
      .select()
      .from(huntEvents)
      .where(and(eq(huntEvents.listId, id), gt(huntEvents.seq, Number(after) || 0)))
      .orderBy(asc(huntEvents.seq))
      .limit(500);
    return { status: list.status, events: rows.map((e) => ({ seq: e.seq, kind: e.kind, tool: e.tool, text: e.text, at: e.createdAt })) };
  }

  // ── The run ──

  /** One hunt run (the worker or setImmediate calls it). */
  async run(job: HuntRunJob): Promise<void> {
    const [list] = await this.db.select().from(prospectLists).where(eq(prospectLists.id, job.listId)).limit(1);
    if (!list || list.runId !== job.runId || list.status !== 'building' || !list.hunt) return;
    const hunt = list.hunt;
    const sd = await this.scrapingdog.client(list.organizationId, list.id);
    const toolbox = new HuntToolbox(sd, this.repo(list, job.runId), { country: hunt.country, maxCompanies: hunt.maxCompanies });
    const seller = await this.sellerLine(list.organizationId);
    const stillMine = async () => {
      const [r] = await this.db.select({ runId: prospectLists.runId, status: prospectLists.status }).from(prospectLists).where(eq(prospectLists.id, list.id)).limit(1);
      return !r || r.runId !== job.runId || r.status !== 'building';
    };
    try {
      const onEvent = (e: AgentEvent) =>
        this.event(list.id, job.runId, e.kind, e.text, 'tool' in e ? e.tool : null, e.kind === 'tool' ? e.data : e.kind === 'tool_result' ? { isError: e.isError } : null);
      const brief = { query: hunt.query, country: hunt.country, maxCompanies: hunt.maxCompanies, creditBudget: hunt.creditBudget, seller };
      // No AI key: the fixed plan over the same Scrapingdog tools.
      const result =
        this.aiProvider() === 'none'
          ? await runFixedPlan({ toolbox, brief, onEvent, shouldStop: stillMine })
          : await runHuntAgent({ llm: this.llm(), toolbox, brief, shouldStop: stillMine, onEvent });
      if (result.stopReason === 'paused') return;
      await this.rescoreAll(list.id);
      const mode = await this.outreachMode(list.organizationId);
      if (mode.mode !== 'watch') {
        await this.event(list.id, job.runId, 'plan', 'Writing openers that cite each company’s strongest signal');
        const n = await this.writeOpenersFor(list, job.runId).catch(async (err) => {
          await this.event(list.id, job.runId, 'error', `Openers failed: ${String(err?.message || err).slice(0, 200)}`);
          return 0;
        });
        await this.event(list.id, job.runId, 'thought', `${n} opener${n === 1 ? '' : 's'} written${mode.mode === 'approve' ? ', waiting for your approval' : ''}`);
      }
      const newHot = job.monitor ? await this.alertNewHot(list, job.runId) : 0;
      await this.db
        .update(prospectLists)
        .set({
          status: 'ready',
          runId: null,
          finishedAt: new Date(),
          updatedAt: new Date(),
          hunt: { ...hunt, summary: result.summary, lastCredits: toolbox.credits, lastCalls: toolbox.calls },
        })
        .where(eq(prospectLists.id, list.id));
      await this.event(list.id, job.runId, 'done', `${result.summary}${job.monitor ? ` (${newHot} new hot compan${newHot === 1 ? 'y' : 'ies'})` : ''} · ${toolbox.calls} Scrapingdog calls, ${toolbox.credits} credits`);
    } catch (err: any) {
      const msg = String(err?.message || '').startsWith('Demo mode')
        ? HUNT_ERRORS.demoMiss
        : String(err?.message || '').startsWith(SCRAPINGDOG_DOWN)
          ? HUNT_ERRORS.scrapingdogDown
          : err instanceof ProviderError
          ? err.code === 'bad_key'
            ? HUNT_ERRORS.scrapingdogBadKey
            : err.code === 'no_credits'
              ? HUNT_ERRORS.scrapingdogNoCredits
              : HUNT_ERRORS.failed
          : /api[_ ]key|authentication|401/i.test(String(err?.message))
            ? HUNT_ERRORS.noAiKey
            : HUNT_ERRORS.failed;
      this.logger.warn(`Hunt ${list.id} stopped: ${err?.message || err}`);
      await this.event(list.id, job.runId, 'error', msg);
      await this.rescoreAll(list.id).catch(() => undefined);
      await this.db
        .update(prospectLists)
        .set({ status: 'failed', runId: null, lastError: msg, finishedAt: new Date(), updatedAt: new Date() })
        .where(eq(prospectLists.id, list.id));
    }
  }

  private async sellerLine(organizationId: string): Promise<string | null> {
    const [p] = await this.db
      .select({ name: businessProfiles.companyName, industry: businessProfiles.industry, description: businessProfiles.description })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    if (!p?.name && !p?.description) return null;
    return [p.name, p.industry ? `(${p.industry})` : '', p.description ? `— ${String(p.description).slice(0, 500)}` : ''].filter(Boolean).join(' ');
  }

  /** The database side of the toolbox, for one list and run. */
  private repo(list: ListRow, runId: string): HuntRepo {
    const db = this.db;
    const orgId = list.organizationId;
    const toHunt = (c: CompanyRow): HuntCompany => ({
      id: c.id,
      name: c.name,
      website: c.website,
      domain: c.domain,
      phone: c.phone,
      rating: c.rating,
      reviewCount: c.reviewCount,
      address: c.address,
      mapsDataId: c.mapsDataId,
      linkedinId: c.linkedinId,
    });
    return {
      upsertCompany: async (p) => {
        const key = nameKey(p.name).slice(0, 300);
        if (!key) return null;
        const values = {
          organizationId: orgId,
          listId: list.id,
          name: p.name,
          nameKey: key,
          domain: domainOf(p.website),
          website: p.website,
          phone: p.phone?.slice(0, 40) ?? null,
          rating: p.rating,
          reviewCount: p.reviewCount,
          address: p.address,
          mapsDataId: p.mapsDataId?.slice(0, 120) ?? null,
          industry: p.industry?.slice(0, 200) ?? null,
          country: list.hunt?.country?.toUpperCase() ?? null,
          firstRunId: runId,
        };
        const [inserted] = await db.insert(prospectCompanies).values(values).onConflictDoNothing().returning({ id: prospectCompanies.id });
        if (inserted) return { id: inserted.id, isNew: true };
        const [existing] = await db
          .select({ id: prospectCompanies.id })
          .from(prospectCompanies)
          .where(and(eq(prospectCompanies.listId, list.id), eq(prospectCompanies.nameKey, key)))
          .limit(1);
        if (!existing) return null;
        // Refresh what Maps says now (rating and reviews move).
        await db
          .update(prospectCompanies)
          .set({ rating: p.rating, reviewCount: p.reviewCount, updatedAt: new Date() })
          .where(eq(prospectCompanies.id, existing.id));
        return { id: existing.id, isNew: false };
      },
      company: async (id) => {
        if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
        const [c] = await db
          .select()
          .from(prospectCompanies)
          .where(and(eq(prospectCompanies.id, id), eq(prospectCompanies.listId, list.id)))
          .limit(1);
        return c ? toHunt(c) : null;
      },
      companyCount: async () => {
        const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(prospectCompanies).where(eq(prospectCompanies.listId, list.id));
        return Number(n);
      },
      updateCompany: async (id, patch) => {
        const allowed = ['audit', 'linkedinId', 'companySize', 'industry', 'website', 'generalEmail'];
        const set: Record<string, unknown> = { updatedAt: new Date() };
        for (const k of allowed) if (k in patch) set[k] = patch[k];
        if (typeof set.website === 'string') set.domain = domainOf(set.website as string);
        await db.update(prospectCompanies).set(set as any).where(and(eq(prospectCompanies.id, id), eq(prospectCompanies.listId, list.id)));
      },
      addSignals: (companyId, signals) => this.addSignals(list, companyId, signals),
      addPerson: async (companyId, person) => {
        const [c] = await db.select().from(prospectCompanies).where(eq(prospectCompanies.id, companyId)).limit(1);
        if (!c) return false;
        const ref = person.team ? teamRef(companyId) : `li:${(person.url || person.name).replace(/^https?:\/\/([a-z]+\.)?linkedin\.com\/in\//i, '')}`.slice(0, 64);
        const [row] = await db
          .insert(prospects)
          .values({
            organizationId: orgId,
            listId: list.id,
            providerRef: ref,
            name: person.name.slice(0, 200),
            title: person.title?.slice(0, 300) ?? null,
            company: c.name,
            companyDomain: c.domain,
            country: c.country,
            profileUrl: person.team ? null : person.url,
            email: person.email,
            emailSource: person.email ? 'website' : null,
            companyEmail: c.generalEmail,
            source: 'hunt',
            companyId,
            sourceUrl: person.url,
            outreachStatus: 'draft',
          })
          .onConflictDoNothing()
          .returning({ id: prospects.id });
        return !!row;
      },
    };
  }

  /** Stores new signals (a repeat in the same hunt is skipped) and rescores the company. */
  private async addSignals(list: ListRow, companyId: string | null, signals: NewSignal[]): Promise<number> {
    let added = 0;
    for (const s of signals) {
      const [row] = await this.db
        .insert(prospectSignals)
        .values({
          organizationId: list.organizationId,
          listId: list.id,
          companyId,
          type: s.type,
          text: s.text,
          sourceUrl: s.sourceUrl,
          endpoint: s.endpoint,
          points: s.points,
          dedupeKey: `${companyId ?? 'hunt'}:${s.dedupeKey}`.slice(0, 200),
        })
        .onConflictDoNothing()
        .returning({ id: prospectSignals.id });
      if (row) added++;
    }
    if (companyId && added) await this.rescore(companyId);
    return added;
  }

  private async rescore(companyId: string) {
    const rows = await this.db.select({ type: prospectSignals.type, points: prospectSignals.points }).from(prospectSignals).where(eq(prospectSignals.companyId, companyId));
    const score = intentScore(rows);
    const reasons = rows.length;
    await this.db
      .update(prospectCompanies)
      .set({ intentScore: score, fitScore: score, fitReason: reasons ? `${reasons} buying signal${reasons === 1 ? '' : 's'}` : null, updatedAt: new Date() })
      .where(eq(prospectCompanies.id, companyId));
  }

  private async rescoreAll(listId: string) {
    const rows = await this.db.select({ id: prospectCompanies.id }).from(prospectCompanies).where(eq(prospectCompanies.listId, listId));
    for (const r of rows) await this.rescore(r.id);
  }

  // ── Companies, signals, brief ──

  /** Companies, best intent first, each with its signals and contacts (openers included). */
  async companies(organizationId: string, id: string, opts: { minScore?: number } = {}) {
    await this.findHunt(organizationId, id);
    const conds = [eq(prospectCompanies.listId, id)];
    if (opts.minScore) conds.push(gte(prospectCompanies.intentScore, opts.minScore));
    const companies = await this.db
      .select()
      .from(prospectCompanies)
      .where(and(...conds))
      .orderBy(desc(prospectCompanies.intentScore), asc(prospectCompanies.name))
      .limit(200);
    const ids = companies.map((c) => c.id);
    const signals = ids.length
      ? await this.db.select().from(prospectSignals).where(inArray(prospectSignals.companyId, ids)).orderBy(desc(prospectSignals.points))
      : [];
    const people = ids.length ? await this.db.select().from(prospects).where(inArray(prospects.companyId, ids)).orderBy(asc(prospects.createdAt)) : [];
    const huntSignals = await this.db
      .select()
      .from(prospectSignals)
      .where(and(eq(prospectSignals.listId, id), isNull(prospectSignals.companyId)))
      .orderBy(desc(prospectSignals.createdAt))
      .limit(20);
    return {
      companies: companies.map((c) => this.companyView(c, signals.filter((s) => s.companyId === c.id), people.filter((p) => p.companyId === c.id))),
      insights: huntSignals.map((s) => this.signalView(s)),
    };
  }

  private signalView(s: typeof prospectSignals.$inferSelect) {
    return { id: s.id, type: s.type, text: s.text, sourceUrl: s.sourceUrl, endpoint: s.endpoint, points: s.points, createdAt: s.createdAt };
  }

  private companyView(c: CompanyRow, signals: Array<typeof prospectSignals.$inferSelect>, people: Array<typeof prospects.$inferSelect>) {
    return {
      id: c.id,
      name: c.name,
      website: c.website,
      domain: c.domain,
      phone: c.phone,
      address: c.address,
      industry: c.industry,
      rating: c.rating,
      reviewCount: c.reviewCount,
      companySize: c.companySize,
      linkedinUrl: c.linkedinId ? `https://www.linkedin.com/company/${c.linkedinId}/` : null,
      intentScore: c.intentScore,
      email: c.generalEmail,
      audit: c.audit,
      signals: signals.map((s) => this.signalView(s)),
      contacts: people.map((p) => ({
        id: p.id,
        name: p.name,
        title: p.title,
        team: isTeamRef(p.providerRef),
        email: p.email,
        profileUrl: p.profileUrl,
        opener: p.opener,
        openerSignalId: p.openerSignalId,
        outreachStatus: p.outreachStatus,
        approvedAt: p.approvedAt,
      })),
      createdAt: c.createdAt,
    };
  }

  /** The research brief for one company: everything the hunt found, with sources. */
  async brief(organizationId: string, companyId: string) {
    const [c] = await this.db
      .select()
      .from(prospectCompanies)
      .where(and(eq(prospectCompanies.id, companyId), eq(prospectCompanies.organizationId, organizationId)))
      .limit(1);
    if (!c) throw new NotFoundException('Company not found');
    const signals = await this.db.select().from(prospectSignals).where(eq(prospectSignals.companyId, c.id)).orderBy(desc(prospectSignals.points));
    const people = await this.db.select().from(prospects).where(eq(prospects.companyId, c.id));
    return this.companyView(c, signals, people);
  }

  // ── Openers ──

  private async outreachMode(organizationId: string): Promise<{ mode: string; cap: number }> {
    const [s] = await this.db
      .select({ mode: prospectingSettings.outreachMode, cap: prospectingSettings.autoDailyCap })
      .from(prospectingSettings)
      .where(eq(prospectingSettings.organizationId, organizationId))
      .limit(1);
    return { mode: s?.mode ?? 'approve', cap: s?.cap ?? 20 };
  }

  private async approvedToday(organizationId: string): Promise<number> {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(prospects)
      .where(and(eq(prospects.organizationId, organizationId), eq(prospects.outreachStatus, 'approved'), gte(prospects.approvedAt, startOfIndiaDay())));
    return Number(n);
  }

  /** (Re)writes openers for a hunt now; the owner presses it after editing signals or contacts. */
  async writeOpeners(organizationId: string, id: string) {
    const list = await this.findHunt(organizationId, id);
    if (list.status === 'building') throw new BadRequestException('This hunt is running; openers are written when it ends.');
    const written = await this.writeOpenersFor(list, null);
    return { written };
  }

  /**
   * One Claude call per company (best scores first): one line per contact, each citing one of the
   * company's signals by id. Companies without a contact get their team as one (website address).
   */
  private async writeOpenersFor(list: ListRow, runId: string | null): Promise<number> {
    const companies = await this.db
      .select()
      .from(prospectCompanies)
      .where(and(eq(prospectCompanies.listId, list.id), gte(prospectCompanies.intentScore, OPENER_MIN_SCORE)))
      .orderBy(desc(prospectCompanies.intentScore))
      .limit(OPENER_COMPANIES);
    if (!companies.length) return 0;
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName, description: businessProfiles.description })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, list.organizationId))
      .limit(1);
    const repo = this.repo(list, runId ?? randomUUID());
    const { mode, cap } = await this.outreachMode(list.organizationId);
    let written = 0;
    for (const c of companies) {
      let contacts = await this.db.select().from(prospects).where(and(eq(prospects.companyId, c.id), isNull(prospects.opener)));
      if (!contacts.length) {
        const [any] = await this.db.select({ id: prospects.id }).from(prospects).where(eq(prospects.companyId, c.id)).limit(1);
        if (any) continue; // every contact already has an opener
        await repo.addPerson(c.id, { name: `${c.name} team`, title: null, url: c.website, email: c.generalEmail, team: true });
        contacts = await this.db.select().from(prospects).where(and(eq(prospects.companyId, c.id), isNull(prospects.opener)));
      }
      const signals = citeable(await this.db.select().from(prospectSignals).where(eq(prospectSignals.companyId, c.id)));
      if (!signals.length || !contacts.length) continue;
      if (this.aiProvider() === 'none') {
        // No AI: a template line per contact, each citing a different signal where there are several.
        for (const [i, p] of contacts.entries()) {
          const sig = signals[i % signals.length];
          const status = initialOutreachStatus(mode, await this.approvedToday(list.organizationId), cap);
          await this.db
            .update(prospects)
            .set({ opener: templateOpener(sig, c.name, profile?.name ?? null).slice(0, 300), openerSignalId: sig.id, outreachStatus: status, approvedAt: status === 'approved' ? new Date() : null, updatedAt: new Date() })
            .where(eq(prospects.id, p.id));
          written++;
        }
        continue;
      }
      const response = await this.llm().create({
        model: process.env.LEADHOOD_OPENER_MODEL?.trim() || 'claude-opus-5-5',
        max_tokens: 4000,
        system: HUNT_OPENER_SYSTEM,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: HUNT_OPENER_SCHEMA as any } },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [
          {
            role: 'user',
            content: huntOpenerPrompt(
              { name: profile?.name, description: profile?.description, hunt: list.hunt?.query ?? list.name },
              { name: c.name, industry: c.industry, signals: signals.map((s) => ({ id: s.id, type: s.type, text: s.text })) },
              contacts.map((p) => ({ id: p.id, name: p.name, title: p.title, team: isTeamRef(p.providerRef) })),
            ),
          },
        ],
      });
      if (response.stop_reason === 'refusal') continue;
      const text = response.content.map((b: any) => (b.type === 'text' ? b.text : '')).join('');
      let raw: unknown = null;
      try {
        raw = JSON.parse(text);
      } catch {
        continue;
      }
      const lines = parseHuntOpeners(raw, contacts.map((p) => p.id), signals.map((s) => s.id));
      for (const p of contacts) {
        const line = lines.get(p.id);
        if (!line) continue;
        const status = initialOutreachStatus(mode, await this.approvedToday(list.organizationId), cap);
        await this.db
          .update(prospects)
          .set({ opener: line.opener, openerSignalId: line.signalId, outreachStatus: status, approvedAt: status === 'approved' ? new Date() : null, updatedAt: new Date() })
          .where(eq(prospects.id, p.id));
        written++;
      }
    }
    return written;
  }

  /** Approve or reject openers (approved ones are the only ones cold email will use). */
  async reviewOpeners(actor: ProspectingActor, id: string, ids: unknown, status: unknown) {
    if (!isSocialApprover(actor.role)) throw new ForbiddenException('Only the owner or an admin can approve openers.');
    await this.findHunt(actor.organizationId, id);
    const s = str(status);
    if (!['approved', 'rejected', 'draft'].includes(s)) throw new BadRequestException('status must be approved, rejected or draft');
    const list = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === 'string').slice(0, 200);
    if (!list.length) return { updated: 0 };
    const rows = await this.db
      .update(prospects)
      .set({ outreachStatus: s, approvedAt: s === 'approved' ? new Date() : null, updatedAt: new Date() })
      .where(and(eq(prospects.listId, id), eq(prospects.organizationId, actor.organizationId), inArray(prospects.id, list)))
      .returning({ id: prospects.id });
    return { updated: rows.length };
  }

  // ── Monitors ──

  private monitorView(m: typeof huntMonitors.$inferSelect) {
    return { everyHours: m.everyHours, minScore: m.minScore, enabled: m.enabled, lastRunAt: m.lastRunAt, nextRunAt: m.nextRunAt, lastNewCount: m.lastNewCount };
  }

  async saveMonitor(actor: ProspectingActor, id: string, input: Record<string, unknown>) {
    if (!isSocialApprover(actor.role)) throw new ForbiddenException('Only the owner or an admin can set a monitor.');
    await this.findHunt(actor.organizationId, id);
    const everyHours = clampInt(input.everyHours, 1, 168, 24);
    const minScore = clampInt(input.minScore, 1, 100, HOT_SCORE);
    const enabled = input.enabled !== false;
    const nextRunAt = new Date(Date.now() + everyHours * 3_600_000);
    await this.db
      .insert(huntMonitors)
      .values({ organizationId: actor.organizationId, listId: id, everyHours, minScore, enabled, notifyUserId: actor.userId, nextRunAt })
      .onConflictDoUpdate({ target: huntMonitors.listId, set: { everyHours, minScore, enabled, notifyUserId: actor.userId, nextRunAt, updatedAt: new Date() } });
    return this.get(actor.organizationId, id);
  }

  async deleteMonitor(organizationId: string, id: string) {
    await this.findHunt(organizationId, id);
    await this.db.delete(huntMonitors).where(eq(huntMonitors.listId, id));
    return this.get(organizationId, id);
  }

  /** Starts every due monitor (the worker calls this every few minutes). */
  async tickMonitors(now = new Date()): Promise<number> {
    const due = await this.db
      .select()
      .from(huntMonitors)
      .where(and(eq(huntMonitors.enabled, true), lte(huntMonitors.nextRunAt, now)))
      .limit(20);
    let started = 0;
    for (const m of due) {
      await this.db
        .update(huntMonitors)
        .set({ lastRunAt: now, nextRunAt: new Date(now.getTime() + m.everyHours * 3_600_000), updatedAt: now })
        .where(eq(huntMonitors.id, m.id));
      try {
        await this.start(m.organizationId, m.listId, { monitor: true });
        started++;
      } catch (err: any) {
        this.logger.warn(`Monitor ${m.id} not started: ${err?.message || err}`);
      }
    }
    return started;
  }

  /** Runs a monitor now (the "Run now" button). */
  async runMonitorNow(organizationId: string, id: string) {
    return this.start(organizationId, id, { monitor: true });
  }

  /** After a monitor run: companies first found in this run at or above the threshold → notification + email. */
  private async alertNewHot(list: ListRow, runId: string): Promise<number> {
    const [m] = await this.db.select().from(huntMonitors).where(eq(huntMonitors.listId, list.id)).limit(1);
    if (!m) return 0;
    const hot = await this.db
      .select({ name: prospectCompanies.name, score: prospectCompanies.intentScore })
      .from(prospectCompanies)
      .where(and(eq(prospectCompanies.listId, list.id), eq(prospectCompanies.firstRunId, runId), gte(prospectCompanies.intentScore, m.minScore)))
      .orderBy(desc(prospectCompanies.intentScore))
      .limit(20);
    await this.db.update(huntMonitors).set({ lastNewCount: hot.length, updatedAt: new Date() }).where(eq(huntMonitors.id, m.id));
    if (!hot.length || !m.notifyUserId) return hot.length;
    const title = `${hot.length} new hot lead${hot.length === 1 ? '' : 's'}: ${list.name}`.slice(0, 255);
    const content = hot.map((h) => `${h.name} (${h.score})`).join(', ').slice(0, 1000);
    try {
      const notifications = this.moduleRef.get(NotificationsService, { strict: false });
      await notifications.createNotification(list.organizationId, m.notifyUserId, title, content, 'hunt_match', { listId: list.id, runId });
    } catch (err: any) {
      this.logger.warn(`Monitor notification failed: ${err?.message || err}`);
    }
    const [u] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, m.notifyUserId)).limit(1);
    if (u?.email) {
      const base = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
      await this.mailer.send(u.email, `Leadhood: ${title}`, `${content}\n\nOpen the hunt: ${base}/dashboard/prospecting/hunts/${list.id}\n`);
    }
    return hot.length;
  }

  // ── Draft a hunt ──

  /**
   * Suggests hunts from what the user typed, the business profile and (when given) the seller's
   * website read through Scrapingdog. One Claude call; nothing is saved.
   */
  async draft(organizationId: string, input: { goal?: unknown; website?: unknown }) {
    if (this.aiProvider() === 'none' && !demoMode()) throw new BadRequestException(HUNT_ERRORS.draftNeedsAi);
    const goal = str(input.goal).trim().slice(0, 1000);
    const site = str(input.website).trim();
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName, industry: businessProfiles.industry, description: businessProfiles.description })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    const url = site;
    let siteText = '';
    if (url) {
      try {
        const sd = await this.scrapingdog.client(organizationId);
        const { data } = await sd.scrape(/^https?:\/\//i.test(url) ? url : `https://${url}`);
        const facts = extractPage(typeof data === 'string' ? data : '', /^https?:\/\//i.test(url) ? url : `https://${url}`, 200);
        siteText = [facts.title, facts.description, facts.excerpt].filter(Boolean).join(' — ').slice(0, 1500);
      } catch {
        siteText = '';
      }
    }
    if (!goal && !siteText && !profile?.description) throw new BadRequestException('Say in a sentence what you sell and to whom, or give your website.');
    const response = await this.llm().create({
      model: process.env.LEADHOOD_OPENER_MODEL?.trim() || 'claude-opus-5-5',
      max_tokens: 2000,
      system:
        'You turn a seller description into hunts for Leadhood. A hunt is one plain-English line naming the kind of business to find, where, and one live buying signal (hiring, funding, new stores, weak website, missing from Google or AI answers, unhappy reviews). Example: "D2C skincare brands in Jaipur hiring marketers". Give 3 different hunts, each under 15 words, and a two-letter Google country code.',
      output_config: {
        effort: 'low',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: {
              country: { type: 'string' },
              hunts: { type: 'array', items: { type: 'string' } },
            },
            required: ['country', 'hunts'],
            additionalProperties: false,
          },
        },
      },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [
        {
          role: 'user',
          content: [
            goal ? `What the user typed: ${goal}` : '',
            profile?.name || profile?.description ? `Business profile: ${[profile?.name, profile?.industry, profile?.description].filter(Boolean).join(' — ').slice(0, 800)}` : '',
            siteText ? `Their website says: ${siteText}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
    });
    const text = response.content.map((b: any) => (b.type === 'text' ? b.text : '')).join('');
    let out: any = {};
    try {
      out = JSON.parse(text);
    } catch {
      out = {};
    }
    const hunts = (Array.isArray(out.hunts) ? out.hunts : []).filter((h: unknown) => typeof h === 'string' && h.trim()).map((h: string) => h.trim().slice(0, 300)).slice(0, 3);
    return { hunts, country: /^[a-z]{2}$/i.test(str(out.country)) ? str(out.country).toLowerCase() : 'in', readWebsite: !!siteText };
  }
}
