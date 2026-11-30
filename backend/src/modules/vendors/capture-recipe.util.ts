import * as cheerio from 'cheerio';
import type { Cheerio } from 'cheerio';
import type { AnyNode } from 'domhandler';

/**
 * A capture "recipe" describes how to read a directory site without code: where the supplier's name,
 * phone, products and prices are on a product page, and which links on a list page lead to products.
 * The Leadhood Capture extension runs the same rules in the browser (extensions/ventaiq-capture/
 * sites/recipe-reader.js); keep the two in step. Leadhood also runs them here, to test a recipe and
 * to propose a repair when a site changes.
 */

export interface FieldSpec {
  /** CSS selector of the element that holds the value (first match). */
  selector: string;
  /** text (default) or the name of an attribute: href, src, content … */
  attr?: string;
  /** Keep only what this expression matches (group 1 when it has one). */
  regex?: string;
  /** Remove what this expression matches (for labels such as "Tel:"). */
  strip?: string;
}

export const VENDOR_FIELDS = [
  'company',
  'contactName',
  'title',
  'phone',
  'country',
  'city',
  'address',
  'website',
  'established',
  'mainProducts',
  'profileUrl',
] as const;
export const OFFERING_FIELDS = ['name', 'price', 'minOrder', 'grade', 'sizes'] as const;
export type VendorField = (typeof VENDOR_FIELDS)[number];
export type OfferingField = (typeof OFFERING_FIELDS)[number];

export interface CaptureRecipe {
  key: string;
  label: string;
  /** Hostnames the recipe reads, e.g. www.example.com. */
  hosts: string[];
  /** A selector that exists only on a product page. */
  productDetect: string;
  /** Selector of the product links on a list page. */
  listLinks?: string;
  /** Regex source matching the text of an anti-bot page. */
  challenge?: string;
  vendor: Partial<Record<VendorField, FieldSpec>>;
  offering?: Partial<Record<OfferingField, FieldSpec>>;
  /** A list page read row by row into a data set (a table of contractors, a directory listing). */
  list?: ListRecipe;
  /**
   * Each list row (or each product link of listLinks) opens a detail page with more columns; the
   * extension reads them after saving the rows and merges them into the same data set row.
   */
  detail?: DetailRecipe;
}

/** One column of a list row: a name and where its value is inside the row. */
export interface ListColumn {
  name: string;
  spec: FieldSpec;
}

/**
 * How to read a list page row by row: the rows, the columns inside each row (selectors relative to the
 * row), the "next page" control the extension clicks, and the columns that make a row unique.
 */
export interface ListRecipe {
  rows: string;
  columns: ListColumn[];
  /**
   * Selector of the link or button that opens the next page. Without it Leadhood finds the pager
   * itself (a Next link, or page numbers such as an ASP.NET GridView pager): see detectPager.
   */
  next?: string;
  /** auto (default): follow list.next or the pager Leadhood finds; none: this list is one page on purpose. */
  pager?: 'auto' | 'none';
  /** Columns that together identify a row (default: every column). A row with all of them empty is skipped. */
  keyColumns?: string[];
}

/**
 * How to read the detail page each row links to: where the link is (a list column that holds the
 * address, or a selector inside the row), the columns read on the detail page, and how many detail
 * pages one run may open.
 */
export interface DetailRecipe {
  /** A list column whose value is the detail page address. */
  linkColumn?: string;
  /** Or the link inside the row (attr defaults to href). */
  link?: FieldSpec;
  /** Fields read on the detail page (selectors on the whole page). */
  columns: ListColumn[];
  /** Regex source matching the text of an anti-bot page shown instead of a detail page. */
  challenge?: string;
  /** Detail pages one run may open, 1 to 500 (default 100). */
  maxPerRun?: number;
}

export const LIST_MAX_COLUMNS = 20;
/** Columns one data set row may hold (list and detail columns together). */
export const DATASET_MAX_COLUMNS = 30;
export const DETAIL_MAX_PER_RUN = 500;
export const DETAIL_DEFAULT_PER_RUN = 100;
/** A value merged into a data set row is cut to this length. */
export const DATASET_VALUE_MAX = 1000;
export const COLUMN_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

const HOST_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/;
const KEY_RE = /^[a-z0-9-]{2,40}$/;

const str = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** An expression that can run for a very long time on a long page (a repeated group inside a repeat). */
const RISKY_REGEX = /\([^)]*[+*][^)]*\)\s*[+*{]/;

function selectorOk(sel: string): boolean {
  if (!sel || sel.length > 200) return false;
  try {
    cheerio.load('<div></div>')(sel);
    return true;
  } catch {
    return false;
  }
}

function regexOk(src: string): boolean {
  if (src.length > 200 || RISKY_REGEX.test(src)) return false;
  try {
    new RegExp(src, 'i');
    return true;
  } catch {
    return false;
  }
}

function cleanField(raw: unknown, where: string, errors: string[]): FieldSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const selector = str(r.selector, 200);
  if (!selectorOk(selector)) {
    errors.push(`${where}: the selector is empty, too long or not valid`);
    return null;
  }
  const out: FieldSpec = { selector };
  const attr = str(r.attr, 30);
  if (attr && attr !== 'text') {
    if (!/^[a-z][a-z0-9-]*$/i.test(attr)) errors.push(`${where}: the attribute name is not valid`);
    else out.attr = attr;
  }
  for (const k of ['regex', 'strip'] as const) {
    const v = str(r[k], 200);
    if (!v) continue;
    if (!regexOk(v)) errors.push(`${where}: the ${k} is not a safe expression`);
    else out[k] = v;
  }
  return out;
}

/** Checks and trims a recipe somebody wrote; errors in plain English, never throws. */
export function validateRecipe(raw: unknown): { recipe?: CaptureRecipe; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') return { errors: ['The recipe is empty'] };
  const r = raw as Record<string, unknown>;
  const key = str(r.key, 40).toLowerCase();
  if (!KEY_RE.test(key)) errors.push('key: use 2 to 40 letters, numbers or dashes');
  const label = str(r.label, 60) || key;
  const hosts = (Array.isArray(r.hosts) ? r.hosts : [])
    .map((h) => str(h, 120).toLowerCase())
    .filter(Boolean)
    .slice(0, 5);
  if (!hosts.length) errors.push('hosts: give at least one website address, e.g. www.example.com');
  for (const h of hosts) if (!HOST_RE.test(h)) errors.push(`hosts: "${h}" is not a website address`);
  const list = r.list === undefined ? undefined : cleanList(r.list, errors);
  const listLinks = str(r.listLinks, 200);
  if (listLinks && !selectorOk(listLinks)) errors.push('listLinks: the selector is not valid');
  let detail: DetailRecipe | undefined;
  if (r.detail !== undefined && r.detail !== null) {
    if (!list && !listLinks) errors.push('detail: a detail block needs list (rows that link to it) or listLinks (links that are the rows)');
    const d = cleanDetail(r.detail, list);
    errors.push(...d.errors);
    detail = d.detail;
  }
  // A list-only recipe (a table of contractors) or a links + detail recipe needs no product page; a
  // product recipe still does.
  const productDetect = str(r.productDetect, 200);
  const productRecipe =
    (!list && !detail) || productDetect || (r.vendor && typeof r.vendor === 'object' && Object.keys(r.vendor).length > 0);
  if (productRecipe && !selectorOk(productDetect)) errors.push('productDetect: a selector that exists only on a product page is needed');
  const challenge = str(r.challenge, 200);
  if (challenge && !regexOk(challenge)) errors.push('challenge: not a safe expression');

  const vendor: CaptureRecipe['vendor'] = {};
  const rv = (r.vendor && typeof r.vendor === 'object' ? r.vendor : {}) as Record<string, unknown>;
  for (const f of VENDOR_FIELDS) {
    if (rv[f] === undefined) continue;
    const spec = cleanField(rv[f], `vendor.${f}`, errors);
    if (spec) vendor[f] = spec;
  }
  if (productRecipe && !vendor.company) errors.push('vendor.company: the supplier name is required');

  const offering: NonNullable<CaptureRecipe['offering']> = {};
  const ro = (r.offering && typeof r.offering === 'object' ? r.offering : {}) as Record<string, unknown>;
  for (const f of OFFERING_FIELDS) {
    if (ro[f] === undefined) continue;
    const spec = cleanField(ro[f], `offering.${f}`, errors);
    if (spec) offering[f] = spec;
  }

  if (errors.length) return { errors };
  return {
    errors,
    recipe: {
      key,
      label,
      hosts,
      productDetect: productRecipe ? productDetect : '',
      ...(listLinks ? { listLinks } : {}),
      ...(challenge ? { challenge } : {}),
      vendor,
      ...(Object.keys(offering).length ? { offering } : {}),
      ...(list ? { list } : {}),
      ...(detail ? { detail } : {}),
    },
  };
}

/**
 * Checks a detail block. With a list, the link comes from linkColumn (a list column) or link (inside
 * the row); with listLinks only, each product link is the row ({url} plus the detail columns). Detail
 * column names follow the list column rule, must not clash with the list columns (or "url" for a
 * links-only recipe), and list + detail columns stay within DATASET_MAX_COLUMNS.
 */
export function cleanDetail(raw: unknown, list?: ListRecipe): { detail?: DetailRecipe; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') return { errors: ['detail: give { linkColumn or link, columns }'] };
  const r = raw as Record<string, unknown>;
  const listNames = list ? list.columns.map((c) => c.name) : ['url'];
  const out: DetailRecipe = { columns: [] };

  const linkColumn = str(r.linkColumn, 40);
  if (linkColumn) {
    if (!list) errors.push('detail.linkColumn: only a list recipe has columns; a listLinks recipe uses each link itself');
    else if (!listNames.includes(linkColumn)) errors.push(`detail.linkColumn: "${linkColumn}" is not one of the list columns (${listNames.join(', ')})`);
    else out.linkColumn = linkColumn;
  }
  if (r.link !== undefined && r.link !== null && r.link !== '') {
    const spec = cleanField(r.link, 'detail.link', errors);
    if (spec) out.link = { ...spec, attr: spec.attr ?? 'href' };
  }
  if (list && !linkColumn && !out.link && !errors.some((e) => e.startsWith('detail.link'))) {
    errors.push('detail: a list recipe needs linkColumn (the list column with the detail address) or link (a selector inside the row)');
  }

  const rawCols = Array.isArray(r.columns) ? r.columns : [];
  if (!rawCols.length) errors.push('detail.columns: give at least one column');
  const seen = new Set<string>();
  for (const c of rawCols.slice(0, DATASET_MAX_COLUMNS)) {
    const cr = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    const name = str(cr.name, 40);
    if (!COLUMN_RE.test(name)) {
      errors.push(`detail.columns: "${name}" is not a column name (letters, numbers and _, starting with a letter)`);
      continue;
    }
    if (seen.has(name)) {
      errors.push(`detail.columns: "${name}" is given twice`);
      continue;
    }
    if (listNames.includes(name)) {
      errors.push(`detail.columns: "${name}" is already a list column; give the detail column another name`);
      continue;
    }
    seen.add(name);
    const spec = cleanField(cr.spec ?? { selector: cr.selector, attr: cr.attr, regex: cr.regex, strip: cr.strip }, `detail.columns.${name}`, errors);
    if (spec) out.columns.push({ name, spec });
  }
  if (rawCols.length + listNames.length > DATASET_MAX_COLUMNS) {
    errors.push(`detail.columns: list and detail columns together are at most ${DATASET_MAX_COLUMNS}`);
  }

  const challenge = str(r.challenge, 200);
  if (challenge) {
    if (!regexOk(challenge)) errors.push('detail.challenge: not a safe expression');
    else out.challenge = challenge;
  }
  if (r.maxPerRun !== undefined && r.maxPerRun !== null && r.maxPerRun !== '') {
    const n = Number(r.maxPerRun);
    if (!Number.isInteger(n) || n < 1 || n > DETAIL_MAX_PER_RUN) errors.push(`detail.maxPerRun: a whole number from 1 to ${DETAIL_MAX_PER_RUN}`);
    else out.maxPerRun = n;
  }
  return errors.length ? { errors } : { detail: out, errors };
}

/** The columns that make a data set row unique for this recipe: the list's, or the link for a links-only recipe. */
export function datasetKeyColumns(recipe: Pick<CaptureRecipe, 'list' | 'detail'>): string[] | undefined {
  if (recipe.list) return recipe.list.keyColumns;
  return recipe.detail ? ['url'] : undefined;
}

function cleanList(raw: unknown, errors: string[]): ListRecipe | undefined {
  if (!raw || typeof raw !== 'object') {
    errors.push('list: give { rows, columns }');
    return undefined;
  }
  const r = raw as Record<string, unknown>;
  const rows = str(r.rows, 200);
  if (!selectorOk(rows)) errors.push('list.rows: a selector that picks each row is needed');
  const columns: ListColumn[] = [];
  const seen = new Set<string>();
  const rawCols = Array.isArray(r.columns) ? r.columns : [];
  if (!rawCols.length) errors.push('list.columns: give at least one column');
  if (rawCols.length > LIST_MAX_COLUMNS) errors.push(`list.columns: at most ${LIST_MAX_COLUMNS} columns`);
  for (const c of rawCols.slice(0, LIST_MAX_COLUMNS)) {
    const cr = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    const name = str(cr.name, 40);
    if (!COLUMN_RE.test(name)) {
      errors.push(`list.columns: "${name}" is not a column name (letters, numbers and _, starting with a letter)`);
      continue;
    }
    if (seen.has(name)) {
      errors.push(`list.columns: "${name}" is given twice`);
      continue;
    }
    seen.add(name);
    const spec = cleanField(cr.spec ?? { selector: cr.selector, attr: cr.attr, regex: cr.regex, strip: cr.strip }, `list.columns.${name}`, errors);
    if (spec) columns.push({ name, spec });
  }
  const next = str(r.next, 200);
  if (next && !selectorOk(next)) errors.push('list.next: the selector is not valid');
  const pager = str(r.pager, 10).toLowerCase();
  if (pager && pager !== 'auto' && pager !== 'none') errors.push('list.pager: auto (follow the next link or page numbers) or none (one page only)');
  const keyColumns = (Array.isArray(r.keyColumns) ? r.keyColumns : []).map((k) => str(k, 40)).filter(Boolean);
  for (const k of keyColumns) if (!seen.has(k)) errors.push(`list.keyColumns: "${k}" is not one of the columns`);
  return {
    rows,
    columns,
    ...(next ? { next } : {}),
    ...(pager === 'auto' || pager === 'none' ? { pager } : {}),
    ...(keyColumns.length ? { keyColumns } : {}),
  };
}

type Root = ReturnType<typeof cheerio.load>;

function readField(
  $: Root,
  spec: FieldSpec | undefined,
  base: string,
  within?: Cheerio<AnyNode>,
): string {
  if (!spec) return '';
  const el = (within ? within.find(spec.selector) : $(spec.selector)).first();
  if (!el.length) return '';
  let v =
    !spec.attr || spec.attr === 'text' ? el.text() : String(el.attr(spec.attr) ?? '');
  v = v.replace(/\s+/g, ' ').trim();
  if (spec.attr === 'href' || spec.attr === 'src') {
    try {
      v = new URL(v, base).toString();
    } catch {
      /* leave as written */
    }
  }
  if (spec.strip) v = v.replace(new RegExp(spec.strip, 'gi'), '').trim();
  if (spec.regex) {
    const m = v.match(new RegExp(spec.regex, 'i'));
    v = m ? (m[1] ?? m[0]).trim() : '';
  }
  return v.slice(0, 500);
}

export interface RecipeRead {
  /** The page matches productDetect. */
  isProductPage: boolean;
  vendor: Record<string, string> | null;
  offering: Record<string, string> | null;
  /** Fields the recipe names that found nothing on this page. */
  missing: string[];
}

/** Runs a recipe on one page's HTML (what the extension does in the browser). */
export function applyRecipe(html: string, url: string, recipe: CaptureRecipe): RecipeRead {
  const $ = cheerio.load(html);
  const isProductPage = $(recipe.productDetect).length > 0;
  const vendor: Record<string, string> = {};
  const missing: string[] = [];
  for (const [f, spec] of Object.entries(recipe.vendor)) {
    const v = readField($, spec, url);
    if (v) vendor[f] = v;
    else missing.push(`vendor.${f}`);
  }
  const offering: Record<string, string> = {};
  for (const [f, spec] of Object.entries(recipe.offering ?? {})) {
    const v = readField($, spec, url);
    if (v) offering[f] = v;
    else missing.push(`offering.${f}`);
  }
  if (offering.name || Object.keys(offering).length) offering.url = url;
  return {
    isProductPage,
    vendor: vendor.company ? vendor : null,
    offering: Object.keys(offering).length > 1 || offering.name ? offering : null,
    missing,
  };
}

/** Product links of a list page, absolute and without fragments. */
export function recipeListLinks(html: string, url: string, recipe: CaptureRecipe): string[] {
  if (!recipe.listLinks) return [];
  const $ = cheerio.load(html);
  const out = new Set<string>();
  $(recipe.listLinks).each((_, a) => {
    const href = $(a).attr('href');
    if (!href) return;
    try {
      const u = new URL(href, url);
      u.hash = '';
      out.add(u.toString());
    } catch {
      /* skip */
    }
  });
  return [...out].slice(0, 200);
}

/**
 * A trimmed picture of a page for the AI: the tags, classes and text that hold the supplier details.
 * Pager facts are kept: a page-number or next link stays even when its text is one character, an
 * ASP.NET paging link ends with [postback=Page$2] (its javascript: address says which page it opens)
 * and the page number that is not a link (the page being shown) ends with [current]. The extension
 * writes the same marks (pageOutlineInTab).
 */
export function pageOutline(html: string, maxChars = 9000): string {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, iframe, head').remove();
  const current = findPager($, null)?.currentEl ?? null;
  const lines: string[] = [];
  let size = 0;
  $('body *').each((_, el) => {
    if (size > maxChars) return false;
    const node = $(el);
    const own = node
      .contents()
      .filter((__, c) => c.type === 'text')
      .text()
      .replace(/\s+/g, ' ')
      .trim();
    if (!own) return;
    const tag = String((el as unknown as { tagName?: string }).tagName ?? 'div').toLowerCase();
    const postback = tag === 'a' ? postbackTarget(node.attr('href')) : null;
    const isCurrent = current === el;
    if (own.length < 2) {
      const pagerLink = (tag === 'a' || tag === 'button') && (/^\d$/.test(own) || NEXT_WORDS.has(own.toLowerCase()));
      if (!postback && !isCurrent && !pagerLink) return;
    }
    const cls = (node.attr('class') ?? '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
    const id = node.attr('id') ? `#${node.attr('id')}` : '';
    const line = `${tag}${id}${cls ? `.${cls}` : ''}: ${own.slice(0, 120)}${postback ? ` [postback=${postback}]` : ''}${isCurrent ? ' [current]' : ''}`;
    lines.push(line);
    size += line.length + 1;
    return;
  });
  return lines.join('\n').slice(0, maxChars);
}

/* ───────────── Pager detection (the same rules as extensions/ventaiq-capture/sites/pager-detect.js) ───────────── */

export const PAGER_KINDS = ['recipe', 'next', 'numbered', 'postback', 'last_page', 'none'] as const;
export type PagerKind = (typeof PAGER_KINDS)[number];

export interface PagerRead {
  /**
   * recipe: list.next matches. next: a Next link or button was found. numbered: page-number links.
   * postback: ASP.NET page numbers (javascript:__doPostBack(…,'Page$2')). last_page: a pager is there
   * and this is its last page. none: no pager found.
   */
  kind: PagerKind;
  /** The page being shown (numbered, postback, last_page). */
  current?: number;
  /** The page the control opens. */
  next?: number;
  /** The highest page number shown, or null when a "..." link says more pages follow. */
  last?: number | null;
  /** kind next: a selector that picks the control again (only when one is stable: an id, rel=next, an aria-label or its classes). */
  nextSelector?: string;
  /** The text of the control that would be pressed ("2", "Next", "..."). */
  label?: string;
}

/** Texts that mean "next page" on a link or button (trimmed, lower case). */
const NEXT_WORDS = new Set(['next', 'next page', '›', '»', '>', '>>', '→', 'अगला', 'aage']);
const POSTBACK_RE = /^javascript:\s*__doPostBack\('[^']*','(Page\$(?:\d+|Next))'\)\s*;?$/i;
const NUM_RE = /^\d{1,5}$/;
const MORE_RE = /^(?:\.{2,3}|…)$/;

/** "Page$2" / "Page$Next" for an ASP.NET paging link address, else null. */
export function postbackTarget(href: string | undefined | null): string | null {
  const m = String(href ?? '').trim().match(POSTBACK_RE);
  return m ? m[1].replace(/^page/i, 'Page').replace(/next$/i, 'Next') : null;
}

const tagOf = (el: AnyNode) => String((el as unknown as { tagName?: string }).tagName ?? '').toLowerCase();
const textOf = (node: Cheerio<AnyNode>) => node.text().replace(/\s+/g, ' ').trim();
const hasClass = (node: Cheerio<AnyNode>, re: RegExp) => re.test(` ${node.attr('class') ?? ''} `);

function isDisabled(node: Cheerio<AnyNode>): boolean {
  if (node.attr('disabled') !== undefined) return true;
  if (String(node.attr('aria-disabled') ?? '').toLowerCase() === 'true') return true;
  if (hasClass(node, /disabled/i)) return true;
  // Bootstrap marks the list item, not the link.
  const li = node.parent('li');
  if (li.length && hasClass(li, /disabled/i)) return true;
  const el = node.get(0);
  return !!el && tagOf(el) === 'a' && node.attr('href') === undefined && node.attr('onclick') === undefined;
}

/** The label a control shows: its text, or the value / alt of an input. */
function controlLabel(node: Cheerio<AnyNode>): string {
  const el = node.get(0);
  if (el && tagOf(el) === 'input') return String(node.attr('value') ?? node.attr('alt') ?? '').replace(/\s+/g, ' ').trim();
  return textOf(node) || String(node.find('img[alt]').first().attr('alt') ?? '').trim();
}

const cssEsc = (v: string) => v.replace(/["\\]/g, '\\$&');

/** A selector that finds this control again, only when the page gives a stable handle. */
function stableSelector($: Root, node: Cheerio<AnyNode>): string | undefined {
  const el = node.get(0);
  if (!el) return undefined;
  const tag = tagOf(el);
  const id = node.attr('id');
  const candidates: string[] = [];
  if (id && /^[a-zA-Z][\w-]*$/.test(id)) candidates.push(`#${id}`);
  if (/(^|\s)next(\s|$)/i.test(node.attr('rel') ?? '')) candidates.push(`${tag}[rel~="next"]`);
  const aria = node.attr('aria-label');
  if (aria && aria.length <= 60) candidates.push(`${tag}[aria-label="${cssEsc(aria)}"]`);
  const classes = (node.attr('class') ?? '').split(/\s+/).filter((c) => /^[a-zA-Z_][\w-]*$/.test(c)).slice(0, 3);
  if (classes.length) candidates.push(`${tag}.${classes.join('.')}`);
  for (const sel of candidates) {
    try {
      const found = $(sel);
      if (found.length === 1 && found.get(0) === el && sel.length <= 200) return sel;
    } catch {
      /* try the next one */
    }
  }
  return undefined;
}

// A "Next" of a photo slider, a carousel or a calendar is not a next page (the same lists as the extension).
const WIDGET_CLASS_RE = /carousel|slider|slick|swiper|owl-|glide|splide|slideshow|lightbox|gallery|datepicker|calendar|flatpickr/i;
const WIDGET_ATTRS = ['data-slide', 'data-bs-slide', 'data-slide-to', 'data-bs-slide-to'];
const NOT_PAGING_RE = /\b(prev|previous|step|slide|image|photo|month|year|week|day)\b/i;

interface NumberedPager {
  currentEl: AnyNode | null;
  current: number | null;
  /** The control that opens the next page (current + 1, or the "..." link of the next block). */
  target: Cheerio<AnyNode> | null;
  next: number | null;
  last: number | null;
  /** The container the numbers were found in (set by findPager). */
  box?: Cheerio<AnyNode>;
  /** A plain list that only looks like page numbers (no pager class, not in the rows' table). */
  weak?: boolean;
}

/** The page-number items of one container: links and the item that is not a link (the page shown). */
function readNumbered($: Root, box: Cheerio<AnyNode>): (NumberedPager & { items: number }) | null {
  const order = new Map<AnyNode, number>();
  box.find('*').each((i, el) => {
    order.set(el, i);
  });
  const links: Array<{ el: AnyNode; node: Cheerio<AnyNode>; n: number }> = [];
  const more: Array<{ el: AnyNode; node: Cheerio<AnyNode> }> = [];
  const shown: { el: AnyNode | null; n: number | null } = { el: null, n: null };
  let numbers = 0;
  const ITEM = 'a, button, span, strong, b, em, li, td';
  box.find(ITEM).each((_, inner) => {
    const text = textOf($(inner));
    const isNum = NUM_RE.test(text);
    if (!isNum && !MORE_RE.test(text)) return;
    // The innermost element with this text is the item (li > a > "2" counts once); a cell that holds
    // several page numbers is not an item.
    if ($(inner).find(ITEM).length) return;
    // The link around it (a > span > "2") is the control.
    const link = $(inner).closest('a, button');
    const node = link.length ? link.first() : $(inner);
    const el = node.get(0)!;
    const clickable = link.length > 0;
    if (!isNum) {
      if (clickable && !isDisabled(node)) more.push({ el, node });
      return;
    }
    numbers++;
    const marked =
      hasClass(node, /\b(active|current|selected)\b/i) ||
      node.attr('aria-current') === 'page' ||
      hasClass(node.parent(), /\b(active|current|selected)\b/i) ||
      node.parent().attr('aria-current') === 'page';
    const live = clickable && !marked && !isDisabled(node);
    if (live) links.push({ el, node, n: Number(text) });
    else if (shown.el === null || marked) {
      shown.el = el;
      shown.n = Number(text);
    }
    return;
  });
  if (numbers < 2 && !(numbers === 1 && more.length)) return null;
  // Page numbers are links: a block of numbers with nothing to press is a table column, not a pager.
  if (!links.length && !more.length) return null;
  if (shown.n === null || shown.el === null) return { currentEl: null, current: null, target: null, next: null, last: null, items: numbers };
  const currentEl = shown.el;
  const at = order.get(currentEl) ?? 0;
  const cur: number = shown.n;
  const moreAfter = more.filter((m) => (order.get(m.el) ?? 0) > at);
  const highest = Math.max(cur, ...links.map((l) => l.n));
  const last = moreAfter.length ? null : highest;
  const byNumber = links.find((l) => l.n === cur + 1);
  const byPostback = box
    .find('a')
    .filter((_, a) => {
      const t = postbackTarget($(a).attr('href'));
      return t === `Page$${cur + 1}` || t === 'Page$Next';
    })
    .first();
  const target = byNumber?.node ?? (byPostback.length ? byPostback : moreAfter[0]?.node) ?? null;
  return { currentEl, current: cur, target, next: target ? cur + 1 : null, last, items: numbers };
}

/**
 * The numbered pager of a page: the GridView pager row of the rows' table (a tr with a nested table
 * or a single td[colspan]), else the first .pagination / .pager / nav / ul of page numbers after the
 * rows. Needs at least two page-number items.
 */
function findPager($: Root, rowsSelector: string | null): NumberedPager | null {
  let firstRow: Cheerio<AnyNode> | null = null;
  if (rowsSelector) {
    try {
      const r = $(rowsSelector).first();
      if (r.length) firstRow = r;
    } catch {
      firstRow = null;
    }
  }
  const boxes: Array<Cheerio<AnyNode>> = [];
  const pagerRows = (table: Cheerio<AnyNode>) =>
    table
      .children('tbody, tfoot, thead')
      .children('tr')
      .add(table.children('tr'))
      .filter((_, tr) => {
        const row = $(tr);
        const cells = row.children('td, th');
        // A pager row is small; a layout row that wraps the whole grid is not a pager.
        if (row.find('*').length > 200) return false;
        return row.find('table').length > 0 || (cells.length === 1 && cells.first().attr('colspan') !== undefined);
      });
  if (firstRow) {
    const table = firstRow.closest('table');
    if (table.length) pagerRows(table).each((_, tr) => void boxes.unshift($(tr)));
  } else {
    $('table').each((_, t) => {
      pagerRows($(t)).each((__, tr) => void boxes.push($(tr)));
    });
  }
  let generic = $('.pagination, .pager, .paging, nav, ul').filter((_, el) => {
    const tag = tagOf(el);
    const node = $(el);
    if (tag === 'nav') return /pag/i.test(node.attr('aria-label') ?? '') || hasClass(node, /pag/i);
    if (tag !== 'ul' || hasClass(node, /pag/i)) return true;
    const items = node.children('li');
    const numeric = items.filter((__, li) => NUM_RE.test(textOf($(li)))).length;
    return numeric >= 2 && numeric * 2 >= items.length;
  });
  if (firstRow) {
    const all = $('*').toArray();
    const rowAt = all.indexOf(firstRow.get(0)!);
    const after = generic.filter((_, el) => all.indexOf(el) > rowAt);
    if (after.length) generic = after;
  }
  const weak = new Set<AnyNode>();
  generic.each((_, el) => {
    if (tagOf(el) === 'ul' && !hasClass($(el), /pag/i)) weak.add(el);
    boxes.push($(el));
  });
  let fallback: NumberedPager | null = null;
  for (const box of boxes) {
    const read = readNumbered($, box);
    if (!read) continue;
    const found = { ...read, box, weak: weak.has(box.get(0)!) };
    if (read.current !== null) return found;
    fallback ??= found;
  }
  return fallback;
}

/**
 * Finds how a list page moves to its next page, in this order: the recipe's own list.next; a Next
 * link or button; page numbers (the link for current + 1, an ASP.NET __doPostBack('…','Page$N') link,
 * or the "..." link of the next block); a pager that is on its last page; nothing.
 */
export function detectPager(html: string, rowsSelector?: string | null, recipeNext?: string | null): PagerRead {
  return detectPagerIn(cheerio.load(html), rowsSelector ?? null, recipeNext ?? null);
}

function detectPagerIn($: Root, rowsSelector: string | null, recipeNext: string | null): PagerRead {
  if (recipeNext) {
    try {
      const el = $(recipeNext).filter((_, e) => !isDisabled($(e))).first();
      if (el.length) return { kind: 'recipe', label: controlLabel(el).slice(0, 40) || undefined };
    } catch {
      /* a bad selector finds nothing */
    }
  }
  // Keep in step with sites/pager-detect.js of the extension: a Next control inside a data row (an
  // arrow link to the row's own page), or the arrow of a slider or a calendar, is never the pager;
  // of the others the one nearest the rows counts; page numbers in a real pager beat a Next control
  // that is not part of that pager.
  let rowEls: AnyNode[] = [];
  if (rowsSelector) {
    try {
      rowEls = $(rowsSelector).toArray();
    } catch {
      rowEls = [];
    }
  }
  const isPagerRow = (el: AnyNode) => {
    const row = $(el);
    if (tagOf(el) !== 'tr') return false;
    const cells = row.children('td, th');
    return row.find('table').length > 0 || (cells.length === 1 && cells.first().attr('colspan') !== undefined);
  };
  const dataRows = new Set(rowEls.filter((el) => !isPagerRow(el)));
  const inDataRow = (node: Cheerio<AnyNode>) => dataRows.has(node.get(0)!) || node.parents().toArray().some((p) => dataRows.has(p));
  const inWidget = (node: Cheerio<AnyNode>) => {
    let p = node;
    for (let i = 0; i < 5 && p.length; i++, p = p.parent()) {
      if (WIDGET_CLASS_RE.test(p.attr('class') ?? '') || WIDGET_ATTRS.some((a) => p.attr(a) !== undefined)) return true;
    }
    return false;
  };
  const candidates: Array<{ el: AnyNode; node: Cheerio<AnyNode>; disabled: boolean }> = [];
  $('a, button, input').each((_, el) => {
    const node = $(el);
    const tag = tagOf(el);
    if (tag === 'input' && !['submit', 'button', 'image'].includes(String(node.attr('type') ?? '').toLowerCase())) return;
    const byRel = tag === 'a' && /(^|\s)next(\s|$)/i.test(node.attr('rel') ?? '');
    const hint = `${node.attr('aria-label') ?? ''} ${node.attr('title') ?? ''}`;
    const byAttr = /\bnext\b/i.test(hint) && !NOT_PAGING_RE.test(hint);
    // An arrow whose own label names something else ("Next month", "Next slide") is not the pager.
    const byText = NEXT_WORDS.has(controlLabel(node).toLowerCase()) && !NOT_PAGING_RE.test(hint);
    if (!byRel && !byAttr && !byText) return;
    if (inDataRow(node) || inWidget(node)) return;
    candidates.push({ el, node, disabled: isDisabled(node) });
  });
  // Nearest the rows: inside the smallest ancestor of the last row that holds any candidate.
  let near = candidates;
  const lastRow = rowEls.length ? rowEls[rowEls.length - 1] : null;
  if (lastRow && candidates.length) {
    for (const anc of $(lastRow).parents().toArray()) {
      const inside = candidates.filter((c) => $.contains(anc, c.el));
      if (inside.length) {
        near = inside;
        break;
      }
    }
  }
  const usable = near.filter((c) => !c.disabled);
  const picked = usable.length ? usable[0] : near.length ? near[0] : null;
  const pager = findPager($, rowsSelector);
  const numbered =
    pager && pager.current !== null && pager.target && pager.next !== null
      ? {
          kind: (postbackTarget(pager.target.attr('href')) ? 'postback' : 'numbered') as PagerKind,
          current: pager.current,
          next: pager.next,
          last: pager.last,
          label: controlLabel(pager.target).slice(0, 40),
        }
      : null;
  if (picked) {
    const box = pager?.box?.get(0);
    const partOfPager = !!box && ($.contains(box, picked.el) || (!!box.parent && $.contains(box.parent, picked.el)));
    if (numbered && !pager?.weak && !partOfPager) return numbered;
    if (picked.disabled) return { kind: 'last_page' };
    const node = picked.node;
    const nextSelector = stableSelector($, node);
    return { kind: 'next', label: (controlLabel(node) || node.attr('aria-label') || node.attr('title') || 'Next').slice(0, 40), ...(nextSelector ? { nextSelector } : {}) };
  }
  if (numbered) return numbered;
  if (pager && pager.current !== null) return { kind: 'last_page', current: pager.current, last: pager.last ?? pager.current };
  return { kind: 'none' };
}

/** How a list will be paged, in words for a test result. */
export function pagingLabel(pager: PagerRead, list?: Pick<ListRecipe, 'pager'>): string {
  if (list?.pager === 'none') return 'off (one page only)';
  switch (pager.kind) {
    case 'recipe':
      return 'next button (from the recipe)';
    case 'next':
      return 'next button (auto)';
    case 'numbered':
    case 'postback':
      return 'page numbers (auto)';
    case 'last_page':
      return 'page numbers (auto): this is the last page';
    default:
      return 'none found (one page only)';
  }
}

/** The pager hint the extension sends with an outline-only proposal (VentaiqPager.detect in the tab). */
export function cleanPagerHint(raw: unknown): { kind: PagerKind; nextSelector?: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = str(r.kind, 12) as PagerKind;
  if (!(PAGER_KINDS as readonly string[]).includes(kind)) return null;
  const nextSelector = str(r.nextSelector, 200);
  return { kind, ...(nextSelector && selectorOk(nextSelector) ? { nextSelector } : {}) };
}

export interface ListRead {
  /** Rows found (after skipping rows whose key columns are all empty, such as a header or pager row). */
  rows: Array<Record<string, string>>;
  /** Columns that found nothing in any row of this page. */
  emptyColumns: string[];
  /** A next page can be opened from this page: list.next matches, or Leadhood found a Next link or page numbers. */
  hasNext: boolean;
  /** How the next page would be opened (detectPager). */
  pager: PagerRead;
}

/** The rows a list recipe keeps on a page (the same rows, in the same order, as applyListRecipe). */
function listRows($: Root, url: string, list: ListRecipe): Array<{ el: Cheerio<AnyNode>; row: Record<string, string> }> {
  const keys = list.keyColumns?.length ? list.keyColumns : list.columns.map((c) => c.name);
  const out: Array<{ el: Cheerio<AnyNode>; row: Record<string, string> }> = [];
  $(list.rows).each((_, el) => {
    if (out.length >= 500) return false;
    const row: Record<string, string> = {};
    for (const c of list.columns) {
      const v = readField($, c.spec, url, $(el));
      if (v) row[c.name] = v;
    }
    if (keys.some((k) => row[k])) out.push({ el: $(el), row });
    return;
  });
  return out;
}

/** Runs a list recipe on one page's HTML (what the extension does in the browser, page by page). */
export function applyListRecipe(html: string, url: string, list: ListRecipe): ListRead {
  const $ = cheerio.load(html);
  const rows = listRows($, url, list).map((r) => r.row);
  const filled = new Set(rows.flatMap((r) => Object.keys(r)));
  const pager = detectPagerIn($, list.rows, list.next ?? null);
  return {
    rows,
    emptyColumns: list.columns.map((c) => c.name).filter((n) => !filled.has(n)),
    hasNext: list.pager !== 'none' && ['recipe', 'next', 'numbered', 'postback'].includes(pager.kind),
    pager,
  };
}

export interface DetailRead {
  /** Detail columns that found a value. */
  values: Record<string, string>;
  /** Detail columns that found nothing on this page. */
  emptyColumns: string[];
  /** The page matches the detail challenge expression (an anti-bot page, not the detail page). */
  challenge: boolean;
}

/** Runs a detail block on one detail page's HTML. */
export function applyDetailRecipe(html: string, url: string, detail: DetailRecipe): DetailRead {
  const $ = cheerio.load(html);
  const values: Record<string, string> = {};
  const emptyColumns: string[] = [];
  for (const c of detail.columns) {
    const v = readField($, c.spec, url);
    if (v) values[c.name] = v;
    else emptyColumns.push(c.name);
  }
  return {
    values,
    emptyColumns,
    challenge: detail.challenge ? new RegExp(detail.challenge, 'i').test(html) : false,
  };
}

const siteOf = (host: string) => host.toLowerCase().replace(/^www\./, '');

/**
 * A detail page address made safe to open: absolute (against the list page), http(s) only, on the
 * same site as the list page (www. or not), without the #fragment. Null when it fails any of these.
 */
export function detailUrl(raw: string | undefined, baseUrl: string): string | null {
  if (!raw) return null;
  try {
    const base = new URL(baseUrl);
    const u = new URL(raw, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (siteOf(u.hostname) !== siteOf(base.hostname)) return null;
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * The detail page of each list row: from linkColumn (the row's value), or from link inside the row
 * element (needs the page html). rowIndex is the row's place in rows (applyListRecipe order). Rows
 * whose link is missing, not http(s) or on another site are left out.
 */
export function detailLinksFromRows(
  rows: Array<Record<string, string>>,
  list: ListRecipe,
  detail: DetailRecipe,
  baseUrl: string,
  html?: string,
): Array<{ rowIndex: number; url: string }> {
  const raw: Array<string | undefined> = [];
  if (detail.linkColumn) {
    for (const r of rows) raw.push(r[detail.linkColumn]);
  } else if (detail.link && html) {
    const $ = cheerio.load(html);
    const els = listRows($, baseUrl, list);
    for (let i = 0; i < rows.length; i++) raw.push(els[i] ? readField($, detail.link, baseUrl, els[i].el) : undefined);
  }
  const out: Array<{ rowIndex: number; url: string }> = [];
  raw.forEach((v, rowIndex) => {
    const url = detailUrl(v, baseUrl);
    if (url) out.push({ rowIndex, url });
  });
  return out;
}

/**
 * Merges detail values into a data set row: only column names that pass the column rule, only
 * non-empty values (cut to DATASET_VALUE_MAX), a value read on the detail page replaces the row's
 * old one, and new columns stop at DATASET_MAX_COLUMNS. added = columns the row did not have.
 */
export function mergeDetail(
  data: Record<string, string>,
  values: unknown,
): { data: Record<string, string>; added: string[]; changed: boolean } {
  const out: Record<string, string> = { ...(data ?? {}) };
  const added: string[] = [];
  let changed = false;
  if (!values || typeof values !== 'object' || Array.isArray(values)) return { data: out, added, changed };
  for (const [k, raw] of Object.entries(values as Record<string, unknown>)) {
    if (!COLUMN_RE.test(k)) continue;
    const v =
      typeof raw === 'string' || typeof raw === 'number'
        ? String(raw).replace(/\s+/g, ' ').trim().slice(0, DATASET_VALUE_MAX)
        : '';
    if (!v) continue;
    const isNew = !(k in out);
    if (isNew && Object.keys(out).length >= DATASET_MAX_COLUMNS) continue;
    if (out[k] === v) continue;
    out[k] = v;
    changed = true;
    if (isNew) added.push(k);
  }
  return { data: out, added, changed };
}
