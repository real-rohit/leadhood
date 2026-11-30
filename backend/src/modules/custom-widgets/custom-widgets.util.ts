/**
 * Widget Studio, pure parts (no DB, no AI): shapes, the AI contract and prompt, parsing what the
 * model writes, picking data tools, and the dashboard embed block. Shared by the service, the
 * MCP executor, the backfill and their specs.
 */
import { DASHBOARD_ICONS, isDashboardIcon } from '../custom-dashboards/dashboard-icons.js';

export const WIDGET_SIZES = ['small', 'medium', 'large', 'xlarge'] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number];

/** Accent families; the app maps each to a design token (never a hex in the data). */
export const WIDGET_COLORS = ['navy', 'gold', 'jade', 'terracotta', 'teal', 'rose', 'olive', 'brick', 'stone'] as const;
export type WidgetColor = (typeof WIDGET_COLORS)[number];

export const WIDGET_STATUSES = ['draft', 'published'] as const;
export type WidgetStatus = (typeof WIDGET_STATUSES)[number];

/** 256 KB: a widget is one small card. */
export const CUSTOM_WIDGET_MAX_HTML = 256 * 1024;
export const MAX_WIDGET_TOOLS = 12;
/** How many widgets one dashboard is split into at most. */
export const MAX_WIDGETS_PER_DASHBOARD = 6;

export function isWidgetSize(v: unknown): v is WidgetSize {
  return typeof v === 'string' && (WIDGET_SIZES as readonly string[]).includes(v);
}
export function isWidgetColor(v: unknown): v is WidgetColor {
  return typeof v === 'string' && (WIDGET_COLORS as readonly string[]).includes(v);
}

/** Sizes in grid order, unique, at least one. */
export function cleanSizes(raw: unknown, fallback: WidgetSize[] = ['small', 'medium']): WidgetSize[] {
  const list = Array.isArray(raw) ? raw.filter(isWidgetSize) : [];
  const set = new Set<string>(list);
  const out = WIDGET_SIZES.filter((s) => set.has(s));
  return out.length ? out : fallback;
}

export function cleanTools(raw: unknown, known?: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const t of raw) {
    if (typeof t !== 'string') continue;
    const name = t.trim();
    if (!/^[a-z][a-z0-9_]{1,80}$/.test(name) || out.includes(name)) continue;
    if (known && !known.has(name)) continue;
    out.push(name);
  }
  return out.slice(0, MAX_WIDGET_TOOLS);
}

/** What the model sends back for one widget. */
export interface WidgetSpec {
  name: string;
  description: string;
  icon: string;
  color: WidgetColor;
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
  tools: string[];
  html: string;
  /** Dashboard split only: a stable key for the piece it came from. */
  key?: string;
}

export type ToolBrief = { name: string; description: string; readOnly: boolean };

/** The runtime a widget page gets (also shown to the user's own AI over MCP). */
export const WIDGET_RUNTIME_GUIDE = [
  'VENTAIQ WIDGET RUNTIME (the page runs in a sandboxed frame with no network of its own):',
  "- await vq.call(tool, args) returns the tool's data. Any Leadhood MCP tool the viewer's role may use: reads, creates, updates and deletes (a delete asks the viewer first). Throws { code, message } (codes: not_allowed, declined, tool_error, invalid_argument, server_unavailable).",
  '- await vq.mutate(tool, args, { optimistic, undo, label }) for a write on a click: the app shows a short toast with Undo and the error if it fails (bridge SDK v2).',
  '- vq.subscribe(entity, load) returns a stop function. load() runs now, again (debounced) whenever records of that entity change live, on reconnect, and as a safety net; re-read inside load. Entities: lead, task, followup, conversation, customer, product, ops_entry, ops_form, escalation, enquiry, proforma, notification. Use it instead of setInterval.',
  '- vq.size is "small" | "medium" | "large" | "xlarge" (also <html data-size="...">). Small = 2x2 cells (one number), medium = 4x2 (number + short list or sparkline), large = 4x4 (list or chart), xlarge = 8x4 (table or wide chart).',
  '- vq.open(page, filters) opens a Leadhood screen (leads, tasks, inbox, followups, form). vq.user() resolves to { userId, name, role }.',
  '- Theme: use only these CSS variables, never hex colors: --vq-text, --vq-text-2 (secondary), --vq-text-3 (muted), --vq-card (raised fill), --vq-subtle (soft fill), --vq-border, --vq-accent (the widget colour), --vq-success, --vq-danger, --vq-warning, --vq-series-1 to --vq-series-6 (charts). The page background stays transparent (the card glass shows through). Font: inherit (Inter); numbers use font-variant-numeric: tabular-nums.',
].join('\n');

const DESIGN_RULES = [
  'DESIGN (Apple WidgetKit-style glanceable cards, premium and quiet):',
  '- One job per widget. The key number large (32-44px, weight 650, letter-spacing -0.02em) with a short label in --vq-text-3 above it. No title inside the widget: the card already shows its name and icon.',
  '- At most one accent colour. No page border, no shadows, no gradients, no emoji. The card already has padding; body margin 0.',
  '- Fluid, never cut off: the widget must look right at any width and height of its size (a small widget is about 170 px square on a desktop and the full phone width on a phone; an extra large one is up to 900 px wide). The body is a size container: use @container queries (cqw / cqh units) and clamp() for type, e.g. font-size: clamp(28px, 18cqw, 44px). Rows wrap (flex-wrap) instead of overflowing.',
  '- Never truncate words: no text-overflow: ellipsis, no white-space: nowrap on labels, no fixed pixel widths on text. Labels wrap onto two lines at most. Lists show as many rows as fit and end with "+N more" instead of a scrollbar or cut text; the page must never scroll.',
  '- Smaller sizes show less, never squeezed: hide lists and charts with [data-size="small"] selectors, and with @container (max-height: …) when there is little room.',
  '- Loading: a soft skeleton (--vq-subtle blocks). Empty: one calm sentence. Error: one short sentence, never a stack trace.',
  '- Charts: inline SVG you draw yourself (no libraries, no axes or grid lines, rounded bars, 2px lines).',
  '- English text only, short words. Show counts, not money totals, unless asked.',
  '- Plain HTML with one <style> and one <script>. No external scripts, fonts or images. Under 20 KB.',
].join('\n');

const toolLines = (tools: ToolBrief[]) =>
  tools.map((t) => `- ${t.name}${t.readOnly ? '' : ' (writes)'}: ${t.description}`);

export function widgetSystemPrompt(tools: ToolBrief[]): string {
  return [
    'You write one Leadhood desktop widget: a small self-contained HTML card for an Indian MSME team.',
    WIDGET_RUNTIME_GUIDE,
    DESIGN_RULES,
    'DATA TOOLS you may call with vq.call. Use only these, and only the ones you need:',
    ...toolLines(tools),
    'Reply with ONE JSON object, nothing else:',
    `{"name": "at most 28 characters, Title Case", "description": "one line", "icon": one of [${DASHBOARD_ICONS.join(', ')}], "color": one of [${WIDGET_COLORS.join(', ')}], "sizes": subset of ["small","medium","large","xlarge"], "defaultSize": one of sizes, "tools": [tool names used], "html": "<!doctype html>..."}`,
  ].join('\n\n');
}

export function dashboardSplitPrompt(tools: ToolBrief[]): string {
  return [
    `You turn one Leadhood custom dashboard into separate desktop widgets. Read the dashboard HTML and pick its key numbers, short lists and charts (at most ${MAX_WIDGETS_PER_DASHBOARD}). Each widget loads its own data with vq.call (the same tools the dashboard calls); never copy numbers from the HTML.`,
    WIDGET_RUNTIME_GUIDE,
    DESIGN_RULES,
    'DATA TOOLS you may call:',
    ...toolLines(tools),
    'Reply with ONE JSON object, nothing else: {"widgets": [ { "key": "short stable slug of the piece, e.g. blocks-arrived-today", "name": ..., "description": ..., "icon": ..., "color": ..., "sizes": [...], "defaultSize": ..., "tools": [...], "html": "..." } ]}',
    'Skip pieces that only make sense on the big page (forms, long tables, filters). Fewer, better widgets beat many.',
  ].join('\n\n');
}

/** The first JSON object in a model reply (fences and chatter around it are ignored). */
export function extractJson(text: string): unknown {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI did not return a widget');
  return JSON.parse(body.slice(start, end + 1));
}

export const slugKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** One widget spec from the model, cleaned; null when it is not usable. */
export function cleanSpec(raw: unknown, known?: ReadonlySet<string>): WidgetSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const html = typeof r.html === 'string' ? r.html.trim() : '';
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 80) : '';
  if (!html || !name || Buffer.byteLength(html, 'utf8') > CUSTOM_WIDGET_MAX_HTML) return null;
  const sizes = cleanSizes(r.sizes);
  const defaultSize = isWidgetSize(r.defaultSize) && sizes.includes(r.defaultSize) ? r.defaultSize : sizes[0];
  const key = (typeof r.key === 'string' && slugKey(r.key)) || slugKey(name) || undefined;
  return {
    name,
    description: typeof r.description === 'string' ? r.description.trim().slice(0, 300) : '',
    icon: isDashboardIcon(r.icon) ? (r.icon as string) : 'chart-pie',
    color: isWidgetColor(r.color) ? r.color : 'navy',
    sizes,
    defaultSize,
    tools: cleanTools(r.tools, known),
    html,
    key,
  };
}

export function parseWidgetReply(text: string, known?: ReadonlySet<string>): WidgetSpec {
  const spec = cleanSpec(extractJson(text), known);
  if (!spec) throw new Error('The AI did not return a usable widget');
  return spec;
}

export function parseSplitReply(text: string, known?: ReadonlySet<string>): WidgetSpec[] {
  const raw = extractJson(text) as { widgets?: unknown };
  const list = Array.isArray(raw?.widgets) ? raw.widgets : [];
  const out: WidgetSpec[] = [];
  for (const item of list) {
    const spec = cleanSpec(item, known);
    if (spec && !out.some((s) => s.key === spec.key)) out.push(spec);
    if (out.length >= MAX_WIDGETS_PER_DASHBOARD) break;
  }
  return out;
}

/** Tool names a dashboard's HTML calls (any quoted known tool name). */
export function toolsInHtml(html: string, known: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  for (const m of String(html || '').matchAll(/["'`]([a-z][a-z0-9_]{2,80})["'`]/g)) {
    if (known.has(m[1])) found.add(m[1]);
  }
  return [...found];
}

/** Always offered: the everyday reads most widgets want. */
export const CORE_WIDGET_TOOLS = [
  'get_business_pulse',
  'get_leads_overview',
  'get_tasks_summary',
  'list_tasks',
  'get_followup_buckets',
  'list_followups',
  'get_calls_summary',
  'get_escalation_counts',
  'get_production_board',
  'get_ops_stock_overview',
  'list_ops_form_submissions',
  'get_sales_overview',
  'get_team_pulse',
];

/**
 * The tools offered to the model for one request: the source's own tools, core reads, then the
 * best keyword matches; only from `catalog` (already the ones the viewer may use), at most `max`.
 */
export function pickTools(
  prompt: string,
  catalog: ToolBrief[],
  opts: { must?: string[]; max?: number } = {},
): ToolBrief[] {
  const max = opts.max ?? 40;
  const byName = new Map(catalog.map((t) => [t.name, t]));
  const out: ToolBrief[] = [];
  const add = (n: string) => {
    const t = byName.get(n);
    if (t && !out.includes(t) && out.length < max) out.push(t);
  };
  (opts.must || []).forEach(add);
  CORE_WIDGET_TOOLS.forEach(add);
  const words = new Set(
    String(prompt || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2)
      .map((w) => w.replace(/s$/, '')),
  );
  if (words.size) {
    const scored = catalog
      .map((t) => {
        const hay = `${t.name.replace(/_/g, ' ')} ${t.description}`.toLowerCase();
        let score = 0;
        for (const w of words) {
          if (t.name.includes(w)) score += 3;
          else if (hay.includes(w)) score += 1;
        }
        // Reads first: most widgets show data.
        return { t, score: score ? score + (t.readOnly ? 0.5 : 0) : 0 };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    for (const s of scored) add(s.t.name);
  }
  return out;
}

const UUID_RE = /^[0-9a-f-]{36}$/i;
const embedRe = (id: string) => new RegExp(`<div[^>]*data-vq-widget=["']${id}["'][^>]*>\\s*</div>`, 'i');

/** The block a dashboard uses to show a custom widget (the dashboard runtime fills it in). */
export function widgetEmbedBlock(widgetId: string, size: WidgetSize): string {
  return `<div data-vq-widget="${widgetId}" data-size="${size}"></div>`;
}

/** Adds (or resizes) a widget block in a dashboard's HTML: after <!-- vq-widgets -->, else before </body>. */
export function insertWidgetBlock(html: string, widgetId: string, size: WidgetSize): string {
  if (!UUID_RE.test(widgetId)) throw new Error('Invalid widget id');
  const block = widgetEmbedBlock(widgetId, size);
  if (embedRe(widgetId).test(html)) return html.replace(embedRe(widgetId), block);
  const marker = html.match(/<!--\s*vq-widgets\s*-->/i);
  if (marker && marker.index != null) {
    const at = marker.index + marker[0].length;
    return `${html.slice(0, at)}\n${block}${html.slice(at)}`;
  }
  const close = html.search(/<\/body\s*>/i);
  if (close >= 0) return `${html.slice(0, close)}${block}\n${html.slice(close)}`;
  return `${html}\n${block}`;
}

export function removeWidgetBlock(html: string, widgetId: string): string {
  if (!UUID_RE.test(widgetId)) return html;
  return html.replace(embedRe(widgetId), '');
}
