import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import {
  searchConsoleStats,
  socialInboxInsights,
  websiteConnections,
} from '../../core/database/schema/marketing_growth.js';
import { products } from '../../core/database/schema/products.js';
import {
  aiVisibilityChecks,
  aiVisibilityQuestions,
  sites,
  type AiQuestionSource,
} from '../../core/database/schema/sites.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import {
  MAX_AI_QUESTIONS,
  aiQuestionPrompt,
  cityFromAddress,
  cleanHost,
  parseAiAnswer,
  readAnswer,
  suggestQuestions,
  type Ours,
} from './ai-visibility.util.js';
import { SiteLocalService } from './site-local.service.js';

/** Days between automatic checks of a business's questions. */
export const AI_CHECK_EVERY_DAYS = 7;
/** A "Check now" by hand, at most once a day. */
const MANUAL_KEY = (org: string) => `ai-visibility:manual:${org}`;
const RUN_LOCK = (org: string) => `ai-visibility:lock:${org}`;
const WEEKS_SHOWN = 8;

type CheckRow = typeof aiVisibilityChecks.$inferSelect;

/**
 * G12.4: how often AI answers name the business. Each week, every question the business tracks
 * (up to 20) is asked to Gemini with Google Search, as a customer would ask it; the answer shows
 * whether the business is named, in which place, whether its website is cited, who else is
 * named and which sites are cited. Costs come out of the marketing AI budget (every plan).
 */
@Injectable()
export class AiVisibilityService {
  private readonly logger = new Logger(AiVisibilityService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly content: SocialContentService,
    private readonly local: SiteLocalService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- questions

  async questions(organizationId: string) {
    return this.db
      .select()
      .from(aiVisibilityQuestions)
      .where(eq(aiVisibilityQuestions.organizationId, organizationId))
      .orderBy(asc(aiVisibilityQuestions.createdAt));
  }

  /** Adds questions (up to 20 in all); ones already there are skipped. */
  async add(
    organizationId: string,
    list: { question: string; source?: AiQuestionSource }[],
  ) {
    const have = await this.questions(organizationId);
    const known = new Set(have.map((q) => q.question.toLowerCase()));
    const clean = list
      .map((q) => ({
        question: String(q.question ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 300),
        source: (['owner', 'inbox', 'search', 'suggested'] as const).includes(
          q.source as AiQuestionSource,
        )
          ? (q.source as AiQuestionSource)
          : 'owner',
      }))
      .filter((q) => q.question.length >= 5)
      .filter((q) => {
        const key = q.question.toLowerCase();
        if (known.has(key)) return false;
        known.add(key);
        return true;
      });
    if (!clean.length) return this.overview(organizationId);
    if (have.length + clean.length > MAX_AI_QUESTIONS)
      throw new BadRequestException(
        'You can track up to 20 questions. Remove some first.',
      );
    await this.db
      .insert(aiVisibilityQuestions)
      .values(clean.map((q) => ({ organizationId, ...q })))
      .onConflictDoNothing();
    return this.overview(organizationId);
  }

  async remove(organizationId: string, id: string) {
    const [row] = await this.db
      .delete(aiVisibilityQuestions)
      .where(
        and(
          eq(aiVisibilityQuestions.id, id),
          eq(aiVisibilityQuestions.organizationId, organizationId),
        ),
      )
      .returning({ id: aiVisibilityQuestions.id });
    if (!row) throw new NotFoundException('Question not found');
    return this.overview(organizationId);
  }

  /** Questions worth tracking: Google searches, customers' questions, "best … in <city>". */
  async suggestions(organizationId: string) {
    const [profile] = await this.db
      .select({
        name: businessProfiles.companyName,
        industry: businessProfiles.industry,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const [site] = await this.db
      .select({ contact: sites.contact })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const since = new Date(Date.now() - 60 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const [cities, productRows, searchRows, insight, have] = await Promise.all([
      this.local.cities(organizationId),
      this.db
        .select({ name: products.name })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        )
        .orderBy(desc(products.updatedAt))
        .limit(3),
      this.db
        .select({
          key: searchConsoleStats.key,
          impressions: sql<number>`sum(${searchConsoleStats.impressions})::int`,
        })
        .from(searchConsoleStats)
        .where(
          and(
            eq(searchConsoleStats.organizationId, organizationId),
            eq(searchConsoleStats.kind, 'query'),
            gte(searchConsoleStats.date, since),
          ),
        )
        .groupBy(searchConsoleStats.key)
        .orderBy(desc(sql`sum(${searchConsoleStats.impressions})`))
        .limit(15),
      this.db
        .select({ topics: socialInboxInsights.topics })
        .from(socialInboxInsights)
        .where(eq(socialInboxInsights.organizationId, organizationId))
        .then((r) => r[0]),
      this.questions(organizationId),
    ]);
    const city = cityFromAddress(site?.contact?.address);
    return suggestQuestions({
      businessNames: profile?.name ? [profile.name] : [],
      industry: profile?.industry ?? null,
      cities: [...cities, ...(city && !cities.includes(city) ? [city] : [])],
      products: productRows.map((p) => p.name),
      // Searches of 3+ words read like questions to an assistant; one-word ones don't.
      searches: searchRows
        .map((r) => r.key)
        .filter((k) => k.trim().split(/\s+/).length >= 3),
      inbox: (insight?.topics ?? []).map((t) => t.example || t.title),
      existing: have.map((q) => q.question),
    });
  }

  // ---------------------------------------------------------------- checking

  /** The business's names and website addresses, to spot it in an answer. */
  private async ours(organizationId: string): Promise<Ours> {
    const [profile] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const [site] = await this.db
      .select({
        subdomain: sites.subdomain,
        customDomain: sites.customDomain,
      })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const connections = await this.db
      .select({ siteUrl: websiteConnections.siteUrl })
      .from(websiteConnections)
      .where(eq(websiteConnections.organizationId, organizationId));
    const root = (process.env.SITES_ROOT_DOMAIN || '').trim();
    const hosts = [
      site?.customDomain,
      site && root ? `${site.subdomain}.${root}` : null,
      ...connections.map((c) => c.siteUrl),
    ]
      .map((h) => cleanHost(h))
      .filter((h): h is string => Boolean(h));
    return {
      names: profile?.name ? [profile.name] : [],
      hosts: [...new Set(hosts)],
    };
  }

  /** Asks one question and keeps what the answer says about the business. */
  private async check(
    organizationId: string,
    q: { id: string; question: string },
    ours: Ours,
  ) {
    try {
      const out = await this.ai.generateGroundedText(
        organizationId,
        MARKETING_OPS.aiVisibility,
        aiQuestionPrompt(q.question),
      );
      const parsed = parseAiAnswer(out.text);
      const read = readAnswer(parsed, out.sources, ours);
      await this.db.insert(aiVisibilityChecks).values({
        organizationId,
        questionId: q.id,
        question: q.question,
        engine: 'gemini',
        ...read,
        answer: parsed.answer.slice(0, 4000),
      });
      return true;
    } catch (err) {
      const message = (err as Error).message || 'The AI did not answer';
      this.logger.warn(`AI visibility check failed: ${message}`);
      await this.db.insert(aiVisibilityChecks).values({
        organizationId,
        questionId: q.id,
        question: q.question,
        engine: 'gemini',
        error: message.slice(0, 300),
      });
      return false;
    }
  }

  /**
   * Asks every question once (in the background for "Check now", in the weekly job). One run
   * per business at a time; stops when the marketing AI budget runs out.
   */
  async run(organizationId: string) {
    const claimed = await this.redis.setIfNotExists(
      RUN_LOCK(organizationId),
      new Date().toISOString(),
      30 * 60,
    );
    if (!claimed) return { started: false, asked: 0 };
    let asked = 0;
    try {
      const list = await this.questions(organizationId);
      if (!list.length) return { started: true, asked: 0 };
      const ours = await this.ours(organizationId);
      for (const q of list) {
        try {
          await this.content.assertBudget(organizationId);
        } catch (err) {
          this.logger.log(
            `AI visibility for ${organizationId} stopped: ${(err as Error).message}`,
          );
          break;
        }
        if (await this.check(organizationId, q, ours)) asked += 1;
      }
      return { started: true, asked };
    } finally {
      await this.redis.del(RUN_LOCK(organizationId)).catch(() => 0);
    }
  }

  /** "Check now": once a day by hand, within the budget; the answers come in the background. */
  async checkNow(organizationId: string) {
    if (!(await this.questions(organizationId)).length)
      throw new BadRequestException('Add a question first');
    await this.content.assertBudget(organizationId);
    const free = await this.redis.setIfNotExists(
      MANUAL_KEY(organizationId),
      new Date().toISOString(),
      24 * 3600,
    );
    if (!free)
      throw new BadRequestException(
        'Checked by hand today already. The next check by hand is possible tomorrow; the weekly check runs by itself.',
      );
    void this.run(organizationId).catch((err: Error) =>
      this.logger.warn(`AI visibility run failed: ${err.message}`),
    );
    return { started: true };
  }

  /** Businesses whose questions are due (last asked a week ago or never), for the daily job. */
  async due(limit = 50): Promise<string[]> {
    const since = new Date(Date.now() - AI_CHECK_EVERY_DAYS * 86_400_000);
    const rows = await this.db.execute<{ organization_id: string }>(sql`
      SELECT q.organization_id
      FROM ${aiVisibilityQuestions} q
      LEFT JOIN ${aiVisibilityChecks} c ON c.organization_id = q.organization_id
      GROUP BY q.organization_id
      HAVING max(c.checked_at) IS NULL OR max(c.checked_at) < ${since.toISOString()}
      LIMIT ${limit}`);
    return (rows as unknown as { organization_id: string }[]).map(
      (r) => r.organization_id,
    );
  }

  /** The daily job: asks the questions of every business that is due. */
  async runDue() {
    let businesses = 0;
    for (const org of await this.due()) {
      await this.run(org).catch((err: Error) =>
        this.logger.warn(`AI visibility for ${org} failed: ${err.message}`),
      );
      businesses += 1;
    }
    return businesses;
  }

  // ---------------------------------------------------------------- overview

  /**
   * Each question with its latest answer; the share of questions where the business is named
   * and where its website is cited, week by week; the businesses AI names instead; and the
   * sites AI cites for these questions (where it helps to be listed).
   */
  async overview(organizationId: string) {
    const list = await this.questions(organizationId);
    const since = new Date(Date.now() - WEEKS_SHOWN * 7 * 86_400_000);
    const checks: CheckRow[] = list.length
      ? await this.db
          .select()
          .from(aiVisibilityChecks)
          .where(
            and(
              eq(aiVisibilityChecks.organizationId, organizationId),
              inArray(
                aiVisibilityChecks.questionId,
                list.map((q) => q.id),
              ),
              gte(aiVisibilityChecks.checkedAt, since),
            ),
          )
          .orderBy(desc(aiVisibilityChecks.checkedAt))
      : [];
    const answered = checks.filter((c) => !c.error);
    const latest = new Map<string, CheckRow>();
    for (const c of checks)
      if (!latest.has(c.questionId)) latest.set(c.questionId, c);
    const current = [...latest.values()].filter((c) => !c.error);
    const pct = (n: number, of: number) =>
      of ? Math.round((n * 100) / of) : null;
    const ours = await this.ours(organizationId);
    const count = (values: string[]) => {
      const m = new Map<string, number>();
      for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
      return [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([name, n]) => ({ name, answers: n }));
    };
    // Weeks (Monday first), oldest first: the share of answers that named the business.
    const weekOf = (d: Date) => {
      const day = new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
      );
      day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
      return day.toISOString().slice(0, 10);
    };
    const weeks = new Map<
      string,
      { asked: number; named: number; cited: number }
    >();
    for (const c of answered) {
      const w = weekOf(c.checkedAt);
      const row = weeks.get(w) ?? { asked: 0, named: 0, cited: 0 };
      row.asked += 1;
      if (c.mentioned) row.named += 1;
      if (c.cited) row.cited += 1;
      weeks.set(w, row);
    }
    const lastRun = checks[0]?.checkedAt ?? null;
    return {
      engine: 'gemini' as const,
      limit: MAX_AI_QUESTIONS,
      everyDays: AI_CHECK_EVERY_DAYS,
      lastCheckedAt: lastRun?.toISOString() ?? null,
      nextCheckAt: list.length
        ? new Date(
            (lastRun?.getTime() ?? Date.now()) +
              (lastRun ? AI_CHECK_EVERY_DAYS * 86_400_000 : 0),
          ).toISOString()
        : null,
      running: Boolean(await this.redis.get(RUN_LOCK(organizationId))),
      hosts: ours.hosts,
      summary: {
        questions: list.length,
        answered: current.length,
        namedPct: pct(
          current.filter((c) => c.mentioned).length,
          current.length,
        ),
        citedPct: pct(current.filter((c) => c.cited).length, current.length),
        firstPct: pct(
          current.filter((c) => c.rank === 1).length,
          current.length,
        ),
      },
      weeks: [...weeks.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([week, w]) => ({
          week,
          asked: w.asked,
          namedPct: pct(w.named, w.asked),
          citedPct: pct(w.cited, w.asked),
        })),
      questions: list.map((q) => {
        const c = latest.get(q.id) ?? null;
        return {
          id: q.id,
          question: q.question,
          source: q.source,
          latest: c
            ? {
                checkedAt: c.checkedAt.toISOString(),
                error: c.error,
                mentioned: c.mentioned,
                rank: c.rank,
                cited: c.cited,
                competitors: c.competitors,
                sources: c.sources,
                answer: c.answer,
              }
            : null,
        };
      }),
      competitors: count(current.flatMap((c) => c.competitors)),
      // Sites AI cites for these questions that are not the business's own: places to be listed.
      citedSites: count(
        current.flatMap((c) =>
          [...new Set(c.sources.map((s) => s.domain))].filter(
            (d) => !ours.hosts.some((h) => d === h || d.endsWith(`.${h}`)),
          ),
        ),
      ),
    };
  }
}
