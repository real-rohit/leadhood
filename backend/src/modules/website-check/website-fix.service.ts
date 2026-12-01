import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { websiteChecks } from '../../core/database/schema/marketing_growth.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { products } from '../../core/database/schema/products.js';
import { sites } from '../../core/database/schema/sites.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { displayPhone } from '../social/growth/marketing-link.util.js';
import type { WebsiteReport } from './website-check.util.js';
import {
  altSuggestion,
  checkAnswer,
  checkDescription,
  checkTitle,
  dedupeTitles,
  faqSchema,
  localBusinessSchema,
  productOutline,
  templateDescription,
  templateTitle,
  titleWorthKeeping,
  descriptionWorthKeeping,
  whatsappButtonHtml,
  type AltFix,
  type FaqFix,
  type FixPack,
  type PageFix,
  type PageToFix,
} from './website-fix.util.js';

/** Findings that put a page's title or description in the pack. */
const TITLE_FINDINGS = [
  'no_title_home',
  'name_missing',
  'missing_titles',
  'duplicate_titles',
  'long_titles',
];
const DESCRIPTION_FINDINGS = ['missing_descriptions', 'duplicate_descriptions'];
const PAGE_FINDINGS = [...TITLE_FINDINGS, ...DESCRIPTION_FINDINGS];
/** Home-page findings that carry no page list. */
const HOME_FINDINGS = new Set(['no_title_home', 'name_missing']);
const MAX_PAGES = 15;
const MAX_ALTS = 30;
const MAX_FACTS = 40;

const PAGES_SCHEMA = {
  type: 'object',
  properties: {
    pages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['url', 'title', 'description'],
      },
    },
  },
  required: ['pages'],
};

const FAQ_SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          answer: { type: 'string' },
          factIds: { type: 'array', items: { type: 'string' } },
          fillIn: { type: 'string' },
        },
        required: ['question', 'answer', 'factIds'],
      },
    },
  },
  required: ['answers'],
};

/**
 * G7.2: turns a website check into the fixes themselves. The AI writes titles, descriptions
 * and answers from the page text and the business's own facts; every draft is checked, answers
 * must cite real facts, and templates stand in when there is no AI.
 */
@Injectable()
export class WebsiteFixService {
  private readonly logger = new Logger(WebsiteFixService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly content: SocialContentService,
    private readonly links: MarketingLinksService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async generate(organizationId: string, checkId: string): Promise<FixPack> {
    const [check] = await this.db
      .select()
      .from(websiteChecks)
      .where(
        and(
          eq(websiteChecks.id, checkId),
          eq(websiteChecks.organizationId, organizationId),
        ),
      );
    if (!check) throw new NotFoundException('Website check not found');
    const report = check.report as WebsiteReport | null;
    if (check.status !== 'done' || !report)
      throw new BadRequestException('The check has not finished');
    if (report.pages.length && report.pages[0].excerpt === undefined) {
      throw new BadRequestException(
        'This check is from before fixes were available. Run the check again to get the fixes.',
      );
    }

    const ctx = await this.content.buildContext(organizationId);
    const business = ctx.businessName;
    const banned = ctx.bannedPhrases;
    let usedAi = false;

    // Titles and descriptions
    const finding = (id: string) => report.findings.find((f) => f.id === id);
    const reasonsFor = (url: string, home: boolean) =>
      PAGE_FINDINGS.filter((id) =>
        HOME_FINDINGS.has(id)
          ? home && finding(id)
          : finding(id)?.examples?.includes(url),
      );
    const toFix: PageToFix[] = report.pages
      .filter((p) => p.status >= 200 && p.status < 300)
      .map((p, i) => ({
        url: p.url,
        title: p.title,
        description: p.description ?? '',
        h1: p.h1 ?? '',
        excerpt: p.excerpt ?? '',
        reasons: reasonsFor(p.url, i === 0),
      }))
      // The home page always, then every page with a title/description problem.
      .filter((p, i) => i === 0 || p.reasons.length)
      .slice(0, MAX_PAGES);
    const topic =
      [ctx.industry, ctx.facts.find((f) => f.kind === 'product')?.label].find(
        (v) => v && v.toLowerCase() !== business.toLowerCase(),
      ) ?? null;
    const drafts = new Map<string, { title?: string; description?: string }>();
    try {
      await this.content.assertBudget(organizationId);
      const out = await this.ai.generateStructured<{
        pages: { url: string; title: string; description: string }[];
      }>(
        organizationId,
        MARKETING_OPS.siteFixes,
        pagesPrompt(business, ctx.industry, toFix),
        PAGES_SCHEMA,
        'You write Google titles and search descriptions for a small business website. Plain words, only what the page itself says.',
        'low',
      );
      for (const p of out?.pages ?? []) if (p?.url) drafts.set(p.url, p);
      usedAi = drafts.size > 0;
    } catch (err) {
      this.logger.warn(
        `Fix pack titles by template for ${organizationId}: ${(err as Error).message}`,
      );
    }
    // Descriptions must end up different: the first page keeps a shared one, later pages
    // get their own, and none repeats a page left out of the pack.
    const inPack = new Set(toFix.map((p) => p.url));
    const taken = new Set(
      report.pages
        .filter((p) => !inPack.has(p.url) && p.description)
        .map((p) => p.description!.trim().toLowerCase()),
    );
    const pages: PageFix[] = dedupeTitles(
      toFix.map((p, i) => {
        const draft = drafts.get(p.url);
        // Without a usable AI draft, what the check found no fault with stays as it is.
        const flagged = (ids: string[]) =>
          p.reasons.some((r) => ids.includes(r));
        const title = checkTitle(
          draft?.title,
          !flagged(TITLE_FINDINGS) && titleWorthKeeping(p.title, business)
            ? p.title
            : templateTitle(p, business, topic),
          business,
          i === 0,
          banned,
        );
        let description = checkDescription(
          draft?.description,
          !flagged(DESCRIPTION_FINDINGS) &&
            descriptionWorthKeeping(p.description)
            ? p.description
            : templateDescription(p, business, [...taken]),
          banned,
        );
        if (taken.has(description.text.toLowerCase())) {
          description = {
            text: templateDescription(p, business, [...taken]),
            ok: false,
          };
        }
        taken.add(description.text.toLowerCase());
        return {
          url: p.url,
          current: { title: p.title, description: p.description },
          title: title.text,
          description: description.text,
          reasons: p.reasons,
          source: title.ok && description.ok ? 'ai' : 'template',
        };
      }),
    );

    // Answers to what customers keep asking
    const questions = finding('questions_unanswered')?.examples ?? [];
    const facts = ctx.facts.slice(0, MAX_FACTS);
    const validIds = new Set(facts.map((f) => f.id));
    let faqs: FaqFix[] = questions.map((q) =>
      checkAnswer(q, undefined, validIds, banned),
    );
    if (questions.length && facts.length) {
      try {
        await this.content.assertBudget(organizationId);
        const out = await this.ai.generateStructured<{
          answers: {
            question: string;
            answer: string;
            factIds: string[];
            fillIn?: string;
          }[];
        }>(
          organizationId,
          MARKETING_OPS.siteFixes,
          answersPrompt(business, questions, facts),
          FAQ_SCHEMA,
          'You answer customer questions for a small business website using only the facts given. When the facts do not answer it, you say what the owner must fill in.',
          'low',
        );
        const byQuestion = new Map(
          (out?.answers ?? []).map((a) => [clean(a?.question), a]),
        );
        faqs = questions.map((q, i) =>
          checkAnswer(
            q,
            byQuestion.get(clean(q)) ?? out?.answers?.[i],
            validIds,
            banned,
          ),
        );
        usedAi = true;
      } catch (err) {
        this.logger.warn(
          `Fix pack answers left to the owner for ${organizationId}: ${(err as Error).message}`,
        );
      }
    }

    // Photo descriptions
    const altTexts: AltFix[] = report.pages
      .flatMap((p) =>
        (p.missingAlt ?? []).map((image) => ({
          page: p.url,
          image,
          suggestion: altSuggestion(image, p.h1 ?? ''),
        })),
      )
      .filter((a, i, all) => all.findIndex((b) => b.image === a.image) === i)
      .slice(0, MAX_ALTS);

    // Product page outlines
    const missing = finding('products_missing')?.examples ?? [];
    const productRows = missing.length
      ? await this.db
          .select({
            name: products.name,
            description: products.description,
            price: products.basePrice,
            unit: products.unit,
            currency: products.currency,
          })
          .from(products)
          .where(
            and(
              eq(products.organizationId, organizationId),
              inArray(products.name, missing),
            ),
          )
      : [];
    const productFixes = missing
      .map((name) => productRows.find((r) => r.name === name))
      .filter((r): r is (typeof productRows)[number] => Boolean(r))
      .map((r) =>
        productOutline({ ...r, price: Number(r.price) || null }, business),
      );

    // Google business info and the tracked WhatsApp button
    const [[org], [site], phoneDigits] = await Promise.all([
      this.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId)),
      this.db
        .select({ brand: sites.brand, contact: sites.contact })
        .from(sites)
        .where(eq(sites.organizationId, organizationId)),
      this.links.businessWhatsapp(organizationId),
    ]);
    const legacy = ((org?.settings as Record<string, unknown> | undefined)
      ?.businessProfile ?? {}) as Record<string, string | undefined>;
    const localBusiness = localBusinessSchema({
      name: business,
      url: report.finalUrl,
      description: ctx.description,
      phone: phoneDigits ? displayPhone(phoneDigits) : null,
      address: legacy.address?.trim() || site?.contact?.address || null,
      logo:
        site?.brand?.logoUrl ||
        (legacy.logoUrl && /^https:\/\//.test(legacy.logoUrl)
          ? legacy.logoUrl
          : null),
      hours: site?.contact?.hours || null,
    });
    const link = await this.links.ownWebsiteLink(organizationId, business);

    const pack: FixPack = {
      createdAt: new Date().toISOString(),
      source: usedAi ? 'ai' : 'template',
      pages,
      faqs,
      altTexts,
      products: productFixes,
      schema: { localBusiness, faq: faqSchema(faqs) },
      whatsapp: link
        ? { url: link.url, code: link.code, html: whatsappButtonHtml(link.url) }
        : null,
    };
    await this.db
      .update(websiteChecks)
      .set({ fixPack: pack as unknown as Record<string, unknown> })
      .where(eq(websiteChecks.id, check.id));
    return pack;
  }
}

const clean = (v: unknown) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().toLowerCase() : '';

function pagesPrompt(
  business: string,
  industry: string | null,
  pages: PageToFix[],
): string {
  return [
    `Business: ${business}${industry ? ` (${industry})` : ''}.`,
    'For each page below write:',
    '- title: at most 60 characters; what the page is about first, the place if the page says it; for the home page end with the business name.',
    '- description: 120 to 155 characters; one or two plain sentences with a concrete detail from the page; end with a reason to get in touch (e.g. ask on WhatsApp).',
    'Use only what the page text says. No prices, years or claims that are not in it. No "best", "leading", "one-stop", "unparalleled" or similar. Every title and description must be different.',
    '',
    ...pages.map((p) =>
      [
        `URL: ${p.url}`,
        `Current title: ${p.title || '(none)'}`,
        `Current description: ${p.description || '(none)'}`,
        `Main heading: ${p.h1 || '(none)'}`,
        `Page text: ${p.excerpt.slice(0, 400) || '(none)'}`,
        '',
      ].join('\n'),
    ),
  ].join('\n');
}

function answersPrompt(
  business: string,
  questions: string[],
  facts: { id: string; kind: string; label: string; text: string }[],
): string {
  return [
    `Customers of ${business} keep asking the questions below. Write a short answer (2–4 plain sentences) for each, for the website's FAQ.`,
    'Use ONLY the facts listed, and list the ids of the facts you used in factIds. Never guess prices, sizes, delivery areas, times or guarantees.',
    'If the facts do not answer a question, return answer "" and factIds [], and in fillIn say in a few words what the owner needs to write (e.g. "which cities you deliver to and how long it takes").',
    '',
    'QUESTIONS:',
    ...questions.map((q) => `- ${q}`),
    '',
    'FACTS:',
    ...facts.map(
      (f) => `${f.id} [${f.kind}] ${f.label}: ${f.text.slice(0, 300)}`,
    ),
  ].join('\n');
}
