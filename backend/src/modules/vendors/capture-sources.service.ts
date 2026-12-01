import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { captureRuns, captureSources } from '../../core/database/schema/capture_runs.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { checkableUrl, safeFetch } from '../website-check/safe-fetch.util.js';
import {
  applyDetailRecipe,
  applyListRecipe,
  applyRecipe,
  cleanPagerHint,
  datasetKeyColumns,
  detectPager,
  DETAIL_DEFAULT_PER_RUN,
  detailLinksFromRows,
  detailUrl,
  OFFERING_FIELDS,
  pageOutline,
  pagingLabel,
  recipeListLinks,
  validateRecipe,
  VENDOR_FIELDS,
  type CaptureRecipe,
  type FieldSpec,
  type PagerRead,
} from './capture-recipe.util.js';
import { CaptureHealthService } from './capture-health.service.js';

/** AI page reads (extract) and AI recipe proposals (propose) share this daily cap per organization. */
export const AI_READS_PER_DAY = 100;
/** AI recipe proposals alone, inside the shared cap above (plan D5). */
export const RECIPE_PROPOSALS_PER_DAY = 20;
const AI_RUN_KINDS = ['ai_read', 'ai_recipe'];
const MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin', 'manager']);
/** Detail pages test_capture_recipe opens. */
const TEST_DETAIL_PAGES = 2;
/** Sample pages one proposal reads. */
const PROPOSE_PAGES = 2;
const OUTLINE_CHARS = 9000;
export const PROPOSE_WANTS = ['product', 'list', 'detail'] as const;
export type ProposeWant = (typeof PROPOSE_WANTS)[number];

export interface ProposeRecipeInput {
  want: string;
  /** A public sample page Leadhood fetches itself. */
  url?: string;
  /** One or two public sample pages (with url, two at most in all). */
  sampleUrls?: unknown[];
  /** Pages behind a login, sent by the extension as text outlines ({url, outline}). */
  pages?: unknown[];
  /** What the recipe should read, in the person's words or column names. */
  fields?: unknown[];
  /** want=detail: the saved list recipe whose rows open these detail pages. */
  listRecipeKey?: string;
  /**
   * want=list with outline-only pages: the pager the extension found in the tab
   * ({ kind: next | numbered | postback | none, nextSelector? }). Pages Leadhood fetches are checked here instead.
   */
  pagerHint?: unknown;
}

const clean = (v: unknown, max: number) =>
  typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '';

const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    isSupplierPage: { type: 'boolean' },
    company: { type: 'string' },
    contactName: { type: 'string' },
    title: { type: 'string' },
    phone: { type: 'string' },
    country: { type: 'string' },
    city: { type: 'string' },
    address: { type: 'string' },
    website: { type: 'string' },
    established: { type: 'string' },
    mainProducts: { type: 'string' },
    productName: { type: 'string' },
    price: { type: 'string' },
    minOrder: { type: 'string' },
    grade: { type: 'string' },
    sizes: { type: 'string' },
  },
  required: ['isSupplierPage', 'company'],
};

const EXTRACT_SYSTEM = [
  'You read the visible text of one web page from a B2B directory and extract the supplier details.',
  'Return only what the text actually says; never guess or invent a value, leave it empty instead.',
  'isSupplierPage is true only when the page is about one supplier or one product of a supplier.',
  'phone is the supplier\'s own telephone number exactly as written, with country code when shown.',
  'price is the price text as shown (a range stays a range, with currency and unit).',
].join(' ');

const REPAIR_SCHEMA = {
  type: 'object',
  properties: {
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string' },
          selector: { type: 'string' },
          attr: { type: 'string' },
          regex: { type: 'string' },
          strip: { type: 'string' },
        },
        required: ['field', 'selector'],
      },
    },
  },
  required: ['fixes'],
};

const REPAIR_SYSTEM = [
  'You repair a recipe that reads a web page. The page layout changed, so some fields are no longer found.',
  'You are given an outline of the page (tag, id, classes and the text inside) and the fields that failed.',
  'For each failed field give one CSS selector that picks the element holding that value, using the ids and',
  'classes you can see in the outline. Use attr only for a link or attribute value (href, src, content).',
  'Use strip to remove a label such as "Tel:" and regex to keep only part of the text. Never invent classes',
  'that are not in the outline. If you cannot find a field, leave it out.',
].join(' ');

const SPEC_PROPS = {
  selector: { type: 'string' },
  attr: { type: 'string' },
  regex: { type: 'string' },
  strip: { type: 'string' },
};
const FIELD_ITEMS = {
  type: 'array',
  items: { type: 'object', properties: { field: { type: 'string' }, ...SPEC_PROPS }, required: ['field', 'selector'] },
};
const COLUMN_ITEMS = {
  type: 'array',
  items: { type: 'object', properties: { name: { type: 'string' }, ...SPEC_PROPS }, required: ['name', 'selector'] },
};

export const PROPOSE_SCHEMA = {
  type: 'object',
  properties: {
    key: { type: 'string' },
    label: { type: 'string' },
    productDetect: { type: 'string' },
    listLinks: { type: 'string' },
    challenge: { type: 'string' },
    vendor: FIELD_ITEMS,
    offering: FIELD_ITEMS,
    list: {
      type: 'object',
      properties: {
        rows: { type: 'string' },
        next: { type: 'string' },
        keyColumns: { type: 'array', items: { type: 'string' } },
        columns: COLUMN_ITEMS,
      },
    },
    detail: {
      type: 'object',
      properties: {
        linkColumn: { type: 'string' },
        link: { type: 'object', properties: SPEC_PROPS },
        columns: COLUMN_ITEMS,
      },
    },
  },
  required: ['key', 'label'],
};

const PROPOSE_SYSTEM = [
  'You write a capture recipe: CSS selectors that read a web page without code.',
  'You get an outline of one or two sample pages; each line is tag#id.classes: the text directly inside that element.',
  'Use only ids, classes and tags that appear in the outline; never invent them. Prefer ids and classes to positions such as nth-child.',
  'attr is empty to read the text, or an attribute name: href for a link address, src for an image, content for a meta tag.',
  'strip removes a label such as "Tel:"; regex keeps only part of the text (group 1 when it has one). Keep expressions short and simple.',
  'key is 2 to 40 lowercase letters, numbers or dashes (from the site name); label is a short name for the site.',
  'want=product: the pages are product pages of one supplier. Give productDetect (a selector found only on a product page),',
  `vendor fields (field is one of ${VENDOR_FIELDS.join(', ')}; company is required) and offering fields (field is one of ${OFFERING_FIELDS.join(', ')}) that the page shows.`,
  'want=list: the pages are list pages. Give list.rows (a selector that matches each data row and not the header), list.columns',
  '(name: a short camelCase name of letters, numbers and _; selector inside the row), list.keyColumns (the columns that tell rows apart, such as company and address)',
  'and list.next (the next-page link or button) when the outline shows one.',
  'For page numbers without a Next link (ASP.NET GridView), leave list.next out; Leadhood follows the numbers itself.',
  'In the outline a line ending with [postback=Page$2] is an ASP.NET page-number link and [current] marks the page being shown; never use them as rows or columns.',
  'want=detail: the pages are detail pages that each row of the given list recipe opens. Give detail.columns (selectors on the whole page)',
  'with names that are not already list columns, and detail.linkColumn: the list column that holds the detail page address, when the list recipe has one.',
  'Leave out any field you cannot find in the outline.',
].join(' ');

/** A test of a recipe on one page's HTML: what test_capture_recipe shows (without the detail pages). */
export function recipeTestOnPage(recipe: CaptureRecipe, html: string, url: string) {
  const read = applyRecipe(html, url, recipe);
  const challenge = recipe.challenge ? new RegExp(recipe.challenge, 'i').test(html) : false;
  const list = recipe.list ? applyListRecipe(html, url, recipe.list) : null;
  return {
    url,
    challenge,
    ...read,
    listLinks: recipeListLinks(html, url, recipe).length,
    ...(list
      ? {
          list: {
            rowsFound: list.rows.length,
            sample: list.rows.slice(0, 5),
            emptyColumns: list.emptyColumns,
            hasNext: list.hasNext,
            /** How the next page is opened, in words: "page numbers (auto)", "next button (auto)" … */
            paging: pagingLabel(list.pager, recipe.list),
            pager: list.pager,
          },
        }
      : {}),
  };
}

const specOf = (o: Record<string, unknown>): FieldSpec => {
  const out: FieldSpec = { selector: clean(o.selector, 200) };
  const attr = clean(o.attr, 30);
  if (attr && attr !== 'text') out.attr = attr;
  for (const k of ['regex', 'strip'] as const) {
    const v = clean(o[k], 200);
    if (v) out[k] = v;
  }
  return out;
};
const arr = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
const keyFromHost = (host: string) =>
  host.replace(/^www\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'site';

/**
 * Turns the AI's answer (PROPOSE_SCHEMA: fields as arrays) into a recipe object for validateRecipe.
 * want=detail keeps the base list recipe and adds the detail block to it.
 */
export function recipeFromProposal(
  raw: Record<string, unknown> | null | undefined,
  want: ProposeWant,
  ctx: { hosts: string[]; base?: CaptureRecipe },
): Record<string, unknown> {
  const r = raw ?? {};
  if (want === 'detail') {
    const base = JSON.parse(JSON.stringify(ctx.base ?? {})) as Record<string, unknown> & Partial<CaptureRecipe>;
    const d = (r.detail && typeof r.detail === 'object' ? r.detail : {}) as Record<string, unknown>;
    const detail: Record<string, unknown> = {
      columns: arr(d.columns).map((c) => ({ name: clean(c.name, 40), spec: specOf(c) })),
    };
    const listCols = base.list?.columns ?? [];
    const linkColumn = clean(d.linkColumn, 40);
    const link = d.link && typeof d.link === 'object' ? specOf(d.link as Record<string, unknown>) : null;
    if (base.list) {
      if (linkColumn && listCols.some((c) => c.name === linkColumn)) detail.linkColumn = linkColumn;
      else if (link?.selector) detail.link = link;
      else {
        // The AI saw only detail pages: the list column that already reads a link is the best guess.
        const hrefCol = listCols.find((c) => c.spec.attr === 'href');
        if (hrefCol) detail.linkColumn = hrefCol.name;
      }
    }
    return { ...base, detail };
  }
  const host = ctx.hosts[0] ?? '';
  const key = /^[a-z0-9-]{2,40}$/.test(clean(r.key, 40).toLowerCase()) ? clean(r.key, 40).toLowerCase() : keyFromHost(host);
  const out: Record<string, unknown> = {
    key,
    label: clean(r.label, 60) || host || key,
    hosts: ctx.hosts,
  };
  const challenge = clean(r.challenge, 200);
  if (challenge) out.challenge = challenge;
  if (want === 'product') {
    out.productDetect = clean(r.productDetect, 200);
    const listLinks = clean(r.listLinks, 200);
    if (listLinks) out.listLinks = listLinks;
    const fields = (v: unknown, names: readonly string[]) =>
      Object.fromEntries(arr(v).filter((f) => names.includes(clean(f.field, 40))).map((f) => [clean(f.field, 40), specOf(f)]));
    out.vendor = fields(r.vendor, VENDOR_FIELDS);
    const offering = fields(r.offering, OFFERING_FIELDS);
    if (Object.keys(offering).length) out.offering = offering;
    return out;
  }
  const l = (r.list && typeof r.list === 'object' ? r.list : {}) as Record<string, unknown>;
  const columns = arr(l.columns).map((c) => ({ name: clean(c.name, 40), spec: specOf(c) }));
  const names = new Set(columns.map((c) => c.name));
  const keyColumns = (Array.isArray(l.keyColumns) ? l.keyColumns : []).map((k) => clean(k, 40)).filter((k) => names.has(k));
  out.list = {
    rows: clean(l.rows, 200),
    columns,
    ...(clean(l.next, 200) ? { next: clean(l.next, 200) } : {}),
    ...(keyColumns.length ? { keyColumns } : {}),
  };
  out.vendor = {};
  return out;
}

/** Field paths a repair may fix, taken from validation errors ("list.columns.x: …" → "list.x"). */
export function fieldsFromErrors(errors: string[]): string[] {
  const out = new Set<string>();
  for (const e of errors) {
    const m = e.match(/^(vendor|offering)\.(\w+)|^(list|detail)\.columns\.(\w+)|^(productDetect|listLinks|list\.rows|list\.next|detail\.link)\b/);
    if (!m) continue;
    if (m[1]) out.add(`${m[1]}.${m[2]}`);
    else if (m[3]) out.add(`${m[3]}.${m[4]}`);
    else out.add(m[5]);
  }
  return [...out];
}

/** Puts the repair's selectors into a recipe object, only for the fields that failed. */
export function applyRepairFixes(
  candidate: Record<string, unknown>,
  fixes: Array<Record<string, unknown>>,
  failed: string[],
): Record<string, unknown> {
  const out = JSON.parse(JSON.stringify(candidate)) as Record<string, any>;
  for (const f of fixes) {
    const field = clean(f.field, 60);
    if (!failed.includes(field)) continue;
    const spec = specOf(f);
    if (!spec.selector) continue;
    const [group, name] = field.split('.');
    if (field === 'productDetect' || field === 'listLinks') out[field] = spec.selector;
    else if (field === 'list.rows' || field === 'list.next') (out.list ??= {})[name] = spec.selector;
    else if (field === 'detail.link') (out.detail ??= {}).link = { ...spec, attr: spec.attr ?? 'href' };
    else if (group === 'vendor' || group === 'offering') (out[group] ??= {})[name] = spec;
    else if (group === 'list' || group === 'detail') {
      const cols: Array<{ name: string; spec: FieldSpec }> = (out[group] ??= {}).columns ?? [];
      const col = cols.find((c) => c.name === name);
      if (col) col.spec = spec;
      else cols.push({ name, spec });
      out[group].columns = cols;
    }
  }
  return out;
}

type SamplePage = { url: string; html?: string; outline: string };

/**
 * How a run of a recipe with a detail block saves and reads: the data-set key columns (the link for a
 * links-only recipe) and the detail pages one run opens. The extension makes the same choice
 * (sites/recipe-reader.js linkRows and maxPerRun), so a test shows what a real run will do.
 */
export function detailRunPlan(recipe: CaptureRecipe) {
  return {
    keyColumns: datasetKeyColumns(recipe) ?? null,
    maxPerRun: recipe.detail?.maxPerRun ?? DETAIL_DEFAULT_PER_RUN,
  };
}

/** Tests a proposed recipe on the sample pages that have HTML; problems are the fields a repair should fix. */
export function testProposal(recipe: CaptureRecipe, want: ProposeWant, pages: SamplePage[]) {
  const withHtml = pages.filter((p): p is SamplePage & { html: string } => !!p.html);
  if (!withHtml.length) {
    return { test: null, emptyColumns: [] as string[], problems: [] as string[] };
  }
  const everyPage = (lists: string[][]) => (lists[0] ?? []).filter((x) => lists.every((l) => l.includes(x)));
  if (want === 'detail' && recipe.detail) {
    const detail = withHtml.map((p) => {
      const d = applyDetailRecipe(p.html, p.url, recipe.detail!);
      return { url: p.url, values: d.values, emptyColumns: d.emptyColumns, challenge: d.challenge };
    });
    const emptyColumns = everyPage(detail.map((d) => d.emptyColumns));
    return { test: { detail, detailRun: detailRunPlan(recipe), emptyColumns }, emptyColumns, problems: emptyColumns.map((c) => `detail.${c}`) };
  }
  const tests = withHtml.map((p) => recipeTestOnPage(recipe, p.html, p.url));
  const first = tests[0];
  const extra = tests[1] ? { secondPage: tests[1] } : {};
  if (want === 'list' && recipe.list) {
    const all = recipe.list.columns.map((c) => c.name);
    const emptyColumns = everyPage(tests.map((t) => (t.list && t.list.rowsFound ? t.list.emptyColumns : all)));
    const keys = recipe.list.keyColumns?.length ? recipe.list.keyColumns : all;
    const problems = [
      ...(first.list?.rowsFound ? [] : ['list.rows']),
      ...(keys.some((k) => emptyColumns.includes(k)) ? emptyColumns.map((c) => `list.${c}`) : []),
    ];
    return { test: { ...first, ...extra, emptyColumns }, emptyColumns, problems };
  }
  const emptyColumns = everyPage(tests.map((t) => t.missing));
  const problems = [
    ...(tests.every((t) => t.isProductPage) ? [] : ['productDetect']),
    ...(emptyColumns.includes('vendor.company') ? emptyColumns : []),
  ];
  return { test: { ...first, ...extra, emptyColumns }, emptyColumns, problems };
}

/** Recipes for other directory sites, their tests, the AI reader for pages a recipe cannot read, and repair proposals. */
@Injectable()
export class CaptureSourcesService {
  private readonly logger = new Logger(CaptureSourcesService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly moduleRef: ModuleRef,
    private readonly health: CaptureHealthService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private ai(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  private assertManager(role: string) {
    if (!MANAGER_ROLES.has(role)) throw new ForbiddenException('Only an owner, admin or manager can change capture sites.');
  }

  /** Members get the active recipes the extension runs; managers get all of them with their health light. */
  async list(organizationId: string, role: string) {
    const rows = await this.db
      .select()
      .from(captureSources)
      .where(eq(captureSources.organizationId, organizationId))
      .orderBy(asc(captureSources.label));
    if (!MANAGER_ROLES.has(role)) {
      return {
        items: rows
          .filter((r) => r.status === 'active')
          .map((r) => ({ key: r.key, label: r.label, version: r.recipeVersion, recipe: r.recipe })),
      };
    }
    const lights = new Map((await this.health.health(organizationId, 30)).sites.map((s) => [s.site, s]));
    return {
      items: rows.map((r) => ({
        key: r.key,
        label: r.label,
        status: r.status,
        version: r.recipeVersion,
        recipe: r.recipe,
        updatedAt: r.updatedAt,
        health: lights.get(r.key) ?? null,
      })),
    };
  }

  async save(organizationId: string, userId: string, role: string, raw: unknown, status?: string) {
    this.assertManager(role);
    const { recipe, errors } = validateRecipe(raw);
    if (!recipe) throw new BadRequestException(errors.join('. '));
    const next = status === 'off' ? 'off' : 'active';
    const [existing] = await this.db
      .select()
      .from(captureSources)
      .where(and(eq(captureSources.organizationId, organizationId), eq(captureSources.key, recipe.key)))
      .limit(1);
    if (existing) {
      const changed = JSON.stringify(existing.recipe) !== JSON.stringify(recipe);
      await this.db
        .update(captureSources)
        .set({
          label: recipe.label,
          recipe: recipe as unknown as Record<string, unknown>,
          status: status ? next : existing.status,
          recipeVersion: changed ? existing.recipeVersion + 1 : existing.recipeVersion,
          updatedAt: new Date(),
        })
        .where(eq(captureSources.id, existing.id));
    } else {
      await this.db.insert(captureSources).values({
        organizationId,
        key: recipe.key,
        label: recipe.label,
        status: next,
        recipe: recipe as unknown as Record<string, unknown>,
        createdBy: userId,
      });
    }
    return this.list(organizationId, role);
  }

  async remove(organizationId: string, role: string, key: string) {
    this.assertManager(role);
    await this.db
      .delete(captureSources)
      .where(and(eq(captureSources.organizationId, organizationId), eq(captureSources.key, key)));
    return this.list(organizationId, role);
  }

  private async recipeFor(organizationId: string, key: string): Promise<CaptureRecipe> {
    const [row] = await this.db
      .select()
      .from(captureSources)
      .where(and(eq(captureSources.organizationId, organizationId), eq(captureSources.key, key)))
      .limit(1);
    if (!row) throw new NotFoundException('That capture site was not found.');
    const { recipe } = validateRecipe(row.recipe);
    if (!recipe) throw new BadRequestException('The saved recipe is not valid any more; save it again.');
    return recipe;
  }

  private async fetchPage(url: string) {
    if (!checkableUrl(url)) throw new BadRequestException('That is not a public website address.');
    let res: Awaited<ReturnType<typeof safeFetch>>;
    try {
      res = await safeFetch(url, 15_000);
    } catch (err) {
      throw new BadRequestException(`The page did not load (${(err as Error).message}).`);
    }
    if (!res.body || res.status >= 400) {
      throw new BadRequestException(`The page did not load (${res.status || 'no answer'}).`);
    }
    return res;
  }

  /**
   * Runs a recipe (saved by key, or given) on one public page and shows what it finds. A recipe with a
   * detail block also opens up to 2 detail pages (from the rows' links, or detailUrls) and reads them.
   */
  async test(
    organizationId: string,
    role: string,
    input: { key?: string; recipe?: unknown; url: string; detailUrls?: unknown[] },
  ) {
    this.assertManager(role);
    let recipe: CaptureRecipe;
    if (input.recipe) {
      const v = validateRecipe(input.recipe);
      if (!v.recipe) throw new BadRequestException(v.errors.join('. '));
      recipe = v.recipe;
    } else if (input.key) recipe = await this.recipeFor(organizationId, input.key);
    else throw new BadRequestException('Give key or recipe.');
    const page = await this.fetchPage(input.url);
    const html = page.body as string;
    const result = recipeTestOnPage(recipe, html, page.finalUrl);
    if (!recipe.detail) return result;
    const detail = recipe.detail;
    let links = (Array.isArray(input.detailUrls) ? input.detailUrls : [])
      .map((u) => clean(u, 2000))
      .filter(Boolean)
      .slice(0, TEST_DETAIL_PAGES);
    let detailLinksFound = links.length;
    if (!links.length) {
      const found = recipe.list
        ? detailLinksFromRows(applyListRecipe(html, page.finalUrl, recipe.list).rows, recipe.list, detail, page.finalUrl, html).map((x) => x.url)
        : recipeListLinks(html, page.finalUrl, recipe)
            .map((u) => detailUrl(u, page.finalUrl))
            .filter((u): u is string => !!u);
      detailLinksFound = found.length;
      links = [...new Set(found)].slice(0, TEST_DETAIL_PAGES);
    }
    const all = detail.columns.map((c) => c.name);
    const reads = await Promise.all(
      links.map(async (u) => {
        try {
          const p = await this.fetchPage(u);
          const body = p.body as string;
          const d = applyDetailRecipe(body, p.finalUrl, detail);
          const challenge = d.challenge || (recipe.challenge ? new RegExp(recipe.challenge, 'i').test(body) : false);
          return { url: p.finalUrl, values: d.values, emptyColumns: d.emptyColumns, challenge };
        } catch (err) {
          return { url: u, values: {}, emptyColumns: all, challenge: false, error: (err as Error).message };
        }
      }),
    );
    return {
      ...result,
      detailLinksFound,
      detailRun: detailRunPlan(recipe),
      detail: reads,
      ...(links.length ? {} : { detailNote: 'No detail page links were found on this page.' }),
    };
  }

  /** Counts one AI use against the daily cap shared by the AI reader and AI recipes, or refuses it. */
  private async takeAiUse(
    organizationId: string,
    userId: string | null,
    run: { kind: 'ai_read' | 'ai_recipe'; site: string; url: string | null; read: number },
    limitMessage: string,
  ) {
    const [used] = await this.db
      .select({
        n: sql<number>`count(*)::int`,
        recipes: sql<number>`(count(*) filter (where ${captureRuns.kind} = 'ai_recipe'))::int`,
      })
      .from(captureRuns)
      .where(
        and(
          eq(captureRuns.organizationId, organizationId),
          inArray(captureRuns.kind, AI_RUN_KINDS),
          gte(captureRuns.createdAt, new Date(Date.now() - 86_400_000)),
        ),
      );
    if (Number(used?.n ?? 0) >= AI_READS_PER_DAY) throw new BadRequestException(limitMessage);
    if (run.kind === 'ai_recipe' && Number(used?.recipes ?? 0) >= RECIPE_PROPOSALS_PER_DAY) {
      throw new BadRequestException(
        `AI recipe proposals are limited to ${RECIPE_PROPOSALS_PER_DAY} a day. Try again tomorrow, or edit the last proposal by hand.`,
      );
    }
    await this.db.insert(captureRuns).values({
      organizationId,
      userId,
      site: clean(run.site, 40).toLowerCase() || 'unknown',
      kind: run.kind,
      read: run.read,
      url: run.url ? clean(run.url, 500) : null,
    });
  }

  /**
   * AI reader for a page the recipe (or built-in reader) could not read: the extension sends the
   * page's visible text, Leadhood answers with the supplier details found in it. Limited per day.
   */
  async extract(
    organizationId: string,
    userId: string | null,
    input: { url: string; text: string; site?: string },
  ) {
    const text = clean(input.text, 12_000);
    if (text.length < 80) throw new BadRequestException('There is not enough text on the page to read.');
    await this.takeAiUse(
      organizationId,
      userId,
      { kind: 'ai_read', site: clean(input.site, 40) || 'unknown', url: clean(input.url, 500) || null, read: 1 },
      `The AI reader is limited to ${AI_READS_PER_DAY} pages a day (AI recipes count too).`,
    );
    const raw = await this.ai().generateStructured<Record<string, unknown>>(
      organizationId,
      'capture_page_extract',
      `PAGE ${clean(input.url, 300)}\n\nVISIBLE TEXT\n${text}`,
      EXTRACT_SCHEMA,
      EXTRACT_SYSTEM,
      'low',
    );
    const company = clean(raw?.company, 255);
    if (raw?.isSupplierPage !== true || !company) return { found: false as const };
    // Only values that really are in the page text count, so an invented phone or name is dropped.
    const inText = (v: string) => !v || text.toLowerCase().includes(v.toLowerCase().slice(0, 40));
    const field = (k: string, max: number) => {
      const v = clean(raw?.[k], max);
      return v && inText(v) ? v : '';
    };
    if (!inText(company)) return { found: false as const };
    const phone = field('phone', 40);
    const digits = phone.replace(/\D/g, '');
    const vendor: Record<string, string> = {
      company,
      contactName: field('contactName', 120),
      title: field('title', 120),
      phone: digits.length >= 7 && digits.length <= 15 ? phone : '',
      country: field('country', 80),
      city: field('city', 80),
      address: field('address', 400),
      website: field('website', 200),
      established: field('established', 40),
      mainProducts: field('mainProducts', 300),
    };
    const offering: Record<string, string> = {
      name: field('productName', 300),
      price: field('price', 100),
      minOrder: field('minOrder', 100),
      grade: field('grade', 64),
      sizes: field('sizes', 300),
    };
    return {
      found: true as const,
      aiRead: true,
      vendor: Object.fromEntries(Object.entries(vendor).filter(([, v]) => v)),
      offering: offering.name ? { ...Object.fromEntries(Object.entries(offering).filter(([, v]) => v)), url: clean(input.url, 500) } : null,
    };
  }

  /**
   * A site changed and a field stopped reading: the AI proposes new selectors from an outline of the
   * live page, Leadhood tests them on that page, and shows the fixed recipe. Nothing is saved.
   */
  async proposeRepair(organizationId: string, role: string, input: { key: string; url: string }) {
    this.assertManager(role);
    const recipe = await this.recipeFor(organizationId, input.key);
    const page = await this.fetchPage(input.url);
    const html = page.body as string;
    const before = applyRecipe(html, page.finalUrl, recipe);
    if (!before.isProductPage) {
      throw new BadRequestException('This does not look like a product page for this recipe (productDetect finds nothing). Give a product page.');
    }
    if (!before.missing.length) {
      return { fixed: [] as string[], stillMissing: [] as string[], message: 'Every field in the recipe reads fine on this page.', proposedRecipe: recipe, extracted: before };
    }
    const raw = await this.ai().generateStructured<{ fixes?: Array<Record<string, unknown>> }>(
      organizationId,
      'capture_recipe_repair',
      [
        `FIELDS THAT FAILED: ${before.missing.join(', ')}`,
        `CURRENT RECIPE\n${JSON.stringify({ vendor: recipe.vendor, offering: recipe.offering ?? {} })}`,
        '',
        'PAGE OUTLINE',
        pageOutline(html),
      ].join('\n'),
      REPAIR_SCHEMA,
      REPAIR_SYSTEM,
      'low',
    );
    const proposed = JSON.parse(JSON.stringify(recipe)) as CaptureRecipe;
    for (const f of Array.isArray(raw?.fixes) ? raw.fixes : []) {
      const field = clean(f.field, 40);
      const [group, name] = field.split('.');
      if (!before.missing.includes(field) || (group !== 'vendor' && group !== 'offering') || !name) continue;
      const spec = {
        selector: clean(f.selector, 200),
        ...(clean(f.attr, 30) ? { attr: clean(f.attr, 30) } : {}),
        ...(clean(f.regex, 200) ? { regex: clean(f.regex, 200) } : {}),
        ...(clean(f.strip, 200) ? { strip: clean(f.strip, 200) } : {}),
      };
      const target = (group === 'vendor' ? proposed.vendor : (proposed.offering ??= {})) as Record<string, unknown>;
      target[name] = spec;
    }
    // Test the proposal on the same page; keep a fix only when its field now reads something.
    const v = validateRecipe(proposed);
    const checked = v.recipe ?? recipe;
    const after = applyRecipe(html, page.finalUrl, checked);
    const fixed = before.missing.filter((m) => !after.missing.includes(m));
    return {
      fixed,
      stillMissing: after.missing,
      validationErrors: v.errors,
      proposedRecipe: v.recipe ?? recipe,
      extracted: after,
      message: fixed.length
        ? 'Check the values below. To use the repair, save the proposed recipe.'
        : 'The AI could not find these fields on this page. The page may need a person to pick the selectors.',
    };
  }

  /**
   * Writes a recipe with AI from one or two sample pages (public pages Leadhood fetches, or outlines the
   * extension sends for pages behind a login): the AI proposes, Leadhood checks the recipe, tests it on
   * the pages it has, and asks the AI once more for the fields that failed. Nothing is saved: show the
   * person, then save with save_capture_source. Counts against the daily AI cap.
   */
  async propose(organizationId: string, userId: string | null, role: string, input: ProposeRecipeInput) {
    this.assertManager(role);
    const want = clean(input.want, 10) as ProposeWant;
    if (!PROPOSE_WANTS.includes(want)) throw new BadRequestException('want: product, list or detail');
    const urls = [...new Set([input.url, ...(Array.isArray(input.sampleUrls) ? input.sampleUrls : [])].map((u) => clean(u, 2000)).filter(Boolean))];
    const sent = (Array.isArray(input.pages) ? input.pages : [])
      .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
      .map((p) => ({ url: clean(p.url, 2000), outline: typeof p.outline === 'string' ? p.outline.slice(0, OUTLINE_CHARS) : '' }))
      .filter((p) => p.outline.trim().length >= 40);
    if (!urls.length && !sent.length) throw new BadRequestException('Give url or sampleUrls (public pages), or pages (outlines from the extension).');
    if (urls.length + sent.length > PROPOSE_PAGES) throw new BadRequestException(`Give at most ${PROPOSE_PAGES} sample pages.`);
    const fields = (Array.isArray(input.fields) ? input.fields : []).map((f) => clean(f, 80)).filter(Boolean).slice(0, 30);
    let base: CaptureRecipe | undefined;
    if (want === 'detail') {
      const k = clean(input.listRecipeKey, 40).toLowerCase();
      if (!k) throw new BadRequestException('listRecipeKey: give the saved list recipe whose rows open these detail pages.');
      base = await this.recipeFor(organizationId, k);
      if (!base.list && !base.listLinks) throw new BadRequestException('That recipe has no list or listLinks, so its rows cannot open detail pages.');
    }

    const fetched: SamplePage[] = [];
    for (const u of urls) {
      const p = await this.fetchPage(u);
      const html = p.body as string;
      fetched.push({ url: p.finalUrl, html, outline: pageOutline(html, OUTLINE_CHARS) });
    }
    const pages: SamplePage[] = [...fetched, ...sent];
    const hostOf = (u: string) => {
      try {
        return new URL(u).hostname.toLowerCase();
      } catch {
        return '';
      }
    };
    const hosts = base ? base.hosts : [...new Set(pages.map((p) => hostOf(p.url)).filter(Boolean))].slice(0, 5);
    const outlineChars = pages.reduce((t, p) => t + p.outline.length, 0);

    await this.takeAiUse(
      organizationId,
      userId,
      { kind: 'ai_recipe', site: base?.key ?? keyFromHost(hosts[0] ?? ''), url: pages[0].url || null, read: 0 },
      `AI recipes and the AI reader are limited to ${AI_READS_PER_DAY} a day together (AI recipes alone to ${RECIPE_PROPOSALS_PER_DAY}).`,
    );

    const context = [
      `WANT: ${want}`,
      ...(fields.length ? [`READ THESE: ${fields.join(', ')}`] : []),
      ...(base
        ? [
            base.list
              ? `LIST RECIPE COLUMNS: ${JSON.stringify(base.list.columns)}`
              : 'LIST RECIPE: links only; each product link is one row, so no linkColumn is needed.',
          ]
        : []),
      ...pages.flatMap((p, i) => ['', `PAGE ${i + 1} ${p.url}`, 'OUTLINE', p.outline]),
    ].join('\n');
    // No effort argument: capture_recipe_propose is in SERVICE_OPERATIONS.web_capture, and that
    // service route already runs Claude at effort medium.
    const raw = await this.ai().generateStructured<Record<string, unknown>>(
      organizationId,
      'capture_recipe_propose',
      context,
      PROPOSE_SCHEMA,
      PROPOSE_SYSTEM,
    );
    let candidate = recipeFromProposal(raw, want, { hosts, base });
    let v = validateRecipe(candidate);
    let t = v.recipe ? testProposal(v.recipe, want, pages) : { test: null, emptyColumns: [] as string[], problems: [] as string[] };
    let failed = [...new Set([...fieldsFromErrors(v.errors), ...t.problems])];
    let repaired = false;
    let repairError: string | undefined;

    if (failed.length) {
      // One repair round with the repair prompt: only the failing fields, tested again on the same pages.
      // A repair that fails (AI error, or a recipe that no longer validates) never replaces the first proposal.
      try {
        const fix = await this.ai().generateStructured<{ fixes?: Array<Record<string, unknown>> }>(
          organizationId,
          'capture_recipe_propose',
          [
            `FIELDS THAT FAILED: ${failed.join(', ') || '(see the errors)'}`,
            ...(v.errors.length ? [`ERRORS: ${v.errors.join('; ')}`] : []),
            'Field names: vendor.<field>, offering.<field>, list.<column>, detail.<column>, productDetect, listLinks, list.rows, list.next, detail.link.',
            `CURRENT RECIPE\n${JSON.stringify(candidate)}`,
            ...pages.flatMap((p, i) => ['', `PAGE ${i + 1} OUTLINE`, p.outline]),
          ].join('\n'),
          REPAIR_SCHEMA,
          REPAIR_SYSTEM,
        );
        const fixes = Array.isArray(fix?.fixes) ? fix.fixes : [];
        if (fixes.length) {
          const nextCandidate = applyRepairFixes(candidate, fixes, failed);
          const nextV = validateRecipe(nextCandidate);
          if (nextV.recipe || !v.recipe) {
            const nextT = nextV.recipe ? testProposal(nextV.recipe, want, pages) : { test: null, emptyColumns: [] as string[], problems: [] as string[] };
            repaired = true;
            candidate = nextCandidate;
            v = nextV;
            t = nextT;
            failed = [...new Set([...fieldsFromErrors(v.errors), ...t.problems])];
          }
        }
      } catch (err) {
        repairError = (err as Error).message;
        this.logger.warn(`capture recipe repair round failed for ${organizationId}: ${repairError}`);
      }
    }

    // Paging (want=list): Leadhood follows a Next link or page numbers itself, so list.next is only
    // filled in when the AI left it out and a stable Next control was found.
    let pager: PagerRead | null = null;
    let nextFilled = false;
    if (want === 'list' && v.recipe?.list) {
      const list = v.recipe.list;
      pager = fetched[0]?.html ? detectPager(fetched[0].html, list.rows, list.next) : cleanPagerHint(input.pagerHint);
      if (pager && !list.next && list.pager !== 'none' && pager.kind === 'next' && pager.nextSelector) {
        const filled = { ...(candidate as { list?: Record<string, unknown> }), list: { ...((candidate as { list?: Record<string, unknown> }).list ?? {}), next: pager.nextSelector } };
        const filledV = validateRecipe(filled);
        if (filledV.recipe) {
          candidate = filled;
          v = filledV;
          t = testProposal(filledV.recipe, want, pages);
          nextFilled = true;
        }
      }
    }

    return {
      recipe: v.recipe ?? candidate,
      errors: v.errors,
      ...(pager
        ? {
            paging: nextFilled ? 'next button (from the recipe)' : pagingLabel(pager, v.recipe?.list),
            pager: { kind: pager.kind, ...(pager.current ? { current: pager.current } : {}), ...(pager.next ? { next: pager.next } : {}), ...(pager.last !== undefined ? { last: pager.last } : {}) },
          }
        : {}),
      test: t.test ?? (fetched.length ? null : { note: 'The pages were sent as outlines, so the recipe was not tested here. Test it on the page in the browser.' }),
      emptyColumns: t.emptyColumns,
      stillFailing: failed,
      repaired,
      ...(repairError ? { repairNote: 'The AI could not fix the fields that failed; this is its first proposal.' } : {}),
      outlineChars,
    };
  }
}
