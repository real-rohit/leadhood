/**
 * Pure helpers for the "make existing dashboards live" job (docs/dashboards/bridge-sdk.md):
 * what a dashboard calls, what kind it is, the AI prompt that rewrites it, and the checks the
 * rewrite must pass before it is saved. No Nest / DB imports, so every rule is unit-tested.
 */
import { Script } from 'node:vm';
import { newScriptProblems } from './dashboard-script-check.util.js';

/** Pages carrying this are on SDK v2 and skipped on later runs. */
export const LIVE_SDK_VERSION = 2;
export const LIVE_SDK_MARKER = `<meta name="ventaiq-sdk" content="${LIVE_SDK_VERSION}">`;
const MARKER_RE = /<meta\s+name=["']ventaiq-sdk["']\s+content=["'](\d+)["']\s*\/?>/i;

/** Bigger pages are skipped (an AI answer cannot carry them back whole). */
export const UPGRADE_MAX_HTML_BYTES = 150_000;
export const UPGRADE_NOTE = 'Made live: realtime updates and in-place editing (SDK v2)';

export type DashboardKind = 'editable' | 'report';

export interface DashboardScan {
  tools: string[];
  readTools: string[];
  writeTools: string[];
  /** setInterval / setTimeout loops around data loads. */
  polls: boolean;
  usesLive: boolean;
  sdkVersion: number | null;
  title: string | null;
  bytes: number;
}

export function sdkVersionOf(html: string): number | null {
  const m = MARKER_RE.exec(html || '');
  return m ? Number(m[1]) : null;
}

export function isUpgraded(html: string): boolean {
  return (sdkVersionOf(html) ?? 0) >= LIVE_SDK_VERSION;
}

/** Puts the SDK marker in <head> (replacing an older one). */
export function withMarker(html: string): string {
  const clean = html.replace(MARKER_RE, '');
  const head = /<head(\s[^>]*)?>/i.exec(clean);
  if (head && head.index != null) {
    const at = head.index + head[0].length;
    return `${clean.slice(0, at)}${LIVE_SDK_MARKER}${clean.slice(at)}`;
  }
  return `${LIVE_SDK_MARKER}${clean}`;
}

const TOOL_CALL_RES = [
  // ventaiq.callTool("x") / mutate("x") / openai.callTool("x")
  /\b(?:callTool|mutate)\(\s*["'`]([a-z][a-z0-9_]{2,})["'`]/g,
  // Claude artifact: mcp.callTool("Leadhood", "x", …)
  /\bcallTool\(\s*["'`][^"'`]*["'`]\s*,\s*["'`]([a-z][a-z0-9_]{2,})["'`]/g,
  // Undo specs and small tool maps: { tool: "x" }
  /\btool\s*:\s*["'`]([a-z]+_[a-z0-9_]+)["'`]/g,
];

export function toolsIn(html: string): string[] {
  const out = new Set<string>();
  for (const re of TOOL_CALL_RES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) out.add(m[1]);
  }
  return [...out].sort();
}

/** Tools named in the page that look like a write (create / update / delete …). */
const WRITE_VERB = /^(create|update|delete|remove|add|submit|complete|assign|snooze|change|set|restore|mark|log|import|move|close|reopen)_/;

export function scanDashboard(html: string, readOnly: (tool: string) => boolean | undefined): DashboardScan {
  // Calls through the page's own helper (ventaiq.callTool(t, …), call('list_leads')) name the tool
  // in a string elsewhere: any quoted known tool name counts too (readOnly answers for known tools).
  const found = new Set(toolsIn(html));
  for (const m of (html || '').matchAll(/['"`]([a-z][a-z0-9_]{2,63})['"`]/g)) if (readOnly(m[1]) !== undefined) found.add(m[1]);
  const tools = [...found].sort();
  const writeTools = tools.filter((t) => readOnly(t) === false || (readOnly(t) === undefined && WRITE_VERB.test(t)));
  const readTools = tools.filter((t) => !writeTools.includes(t));
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() || null;
  return {
    tools,
    readTools,
    writeTools,
    polls: /\bset(?:Interval|Timeout)\s*\(/.test(html) && tools.length > 0,
    // ventaiq.live(['task'], …) or an alias of it (const vq = window.ventaiq; vq.live(…)).
    usesLive: /\b[\w$]+\.(?:live|subscribe)\s*\(\s*(?:\[\s*)?["'`]/.test(html),
    sdkVersion: sdkVersionOf(html),
    title,
    bytes: Buffer.byteLength(html || '', 'utf8'),
  };
}

/** Records a viewer works on day to day: a list of these gets edit in place / quick add. */
const EDITABLE_READS = /^(list|search|get)_(leads?|tasks?|followups?|ops_form_submissions?|customers?|lead_notes?|my_work|task_board|enquiries|lead_enquiries)\b/;
const REPORT_READS = /(summary|overview|report|analytics|performance|pulse|insights|scoreboard|stats|trend|funnel|health|dashboard)/;

/**
 * A dashboard that lists records the viewer may change becomes editable; one that only shows
 * numbers (summaries, reports, analytics) stays read-only and only becomes live.
 */
export function classifyDashboard(scan: DashboardScan): DashboardKind {
  if (scan.writeTools.length) return 'editable';
  const lists = scan.readTools.filter((t) => EDITABLE_READS.test(t) && !REPORT_READS.test(t));
  return lists.length ? 'editable' : 'report';
}

/** The system prompt: the same runtime guide the create / update MCP tools give an AI, plus the job. */
export function upgradeSystemPrompt(runtimeGuide: string, kind: DashboardKind): string {
  return [
    'You upgrade an existing Leadhood custom dashboard (one self-contained HTML page) to the bridge SDK v2.',
    'Return ONLY the complete new HTML document, nothing before or after it, no code fences.',
    '',
    'KEEP EXACTLY: the look (CSS, colors, fonts, spacing), the layout and order of sections, the <title>, headings and labels, every number / card / chart / table / filter that is there now, and every tool call the page makes today with the same arguments. Do not add new sections, cards, charts or data. Do not remove anything. Do not rename anything.',
    '',
    'CHANGE:',
    '- Live data: wrap each data load in ventaiq.live([...entities], load) with the entities that load shows (lead, note, task, followup, conversation, message, customer, product, ops_entry, ops_form, notification, escalation, enquiry, proforma, broadcast). Remove setInterval / setTimeout polling of data (a clock that only shows the time may stay). Keep the existing load functions; only change how they are triggered.',
    '- Keep a fallback: if (!window.ventaiq || !(window.ventaiq.version >= 2)) keep the old behaviour (one load, plus the old interval if there was one).',
    '- Show a small "Live" dot next to the page title from ventaiq.onConnection(state => …) ("live" | "offline"), styled with the page\'s existing colors.',
    kind === 'editable'
      ? '- This page lists records the viewer works on. Where it fits THIS page (not everywhere): edit in place on the fields the tools can change, a one-line quick add above a list, inline status / stage chips with a small menu. Save every change with ventaiq.mutate(tool, args, { optimistic, undo, label }) so it shows at once and can be undone. Only use write tools that exist (see the guide: update_lead, assign_lead, add_lead_note, create_task, update_task, complete_task, change_task_due, create_followup, update_followup, complete_followup, snooze_followup, submit_ops_form, update_ops_form_submission, …) with their real argument names. Writes only on a click, never on load. If unsure a field is writable, leave it read-only.'
      : '- This is a report: keep it read-only. Do not add any write, button or form. Only make it live.',
    '- Errors: if a call throws { code: "not_allowed" } hide that card as today; mutate shows its own error toast.',
    '',
    'RUNTIME GUIDE (how the page talks to Leadhood):',
    runtimeGuide,
  ].join('\n');
}

export function upgradeUserPrompt(d: { name: string; description: string | null; html: string; kind: DashboardKind; scan: DashboardScan }): string {
  return [
    `Dashboard: ${d.name}${d.description ? ` — ${d.description}` : ''}`,
    `Kind: ${d.kind === 'editable' ? 'editable records list (add CRUD where it fits)' : 'report (read-only, live only)'}`,
    `Tools it calls today (keep every one): ${d.scan.readTools.concat(d.scan.writeTools).join(', ') || 'none'}`,
    '',
    'Current HTML:',
    d.html,
  ].join('\n');
}

/** The HTML out of an AI answer (code fences and chatter removed); null when there is none. */
export function extractHtml(text: string): string | null {
  let t = String(text || '').trim();
  const fence = /```(?:html)?\s*\n([\s\S]*?)```/i.exec(t);
  if (fence) t = fence[1].trim();
  const start = t.search(/<!doctype html|<html[\s>]/i);
  if (start < 0) return null;
  t = t.slice(start);
  const end = t.toLowerCase().lastIndexOf('</html>');
  if (end < 0) return null;
  return t.slice(0, end + '</html>'.length);
}

/** Inline scripts (not src=, not JSON / templates) — for a syntax check without running them. */
function inlineScripts(html: string): string[] {
  const out: string[] = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && !['text/javascript', 'application/javascript', 'module'].includes(type)) continue;
    if (type === 'module') continue; // import / export: not a classic script
    out.push(m[2]);
  }
  return out;
}

export interface UpgradeCheck {
  ok: boolean;
  problems: string[];
}

/**
 * The rewrite is saved only when: it is a full page, its scripts parse, every tool it names
 * exists, every tool the old page read is still read, it uses the live SDK, it keeps the title,
 * a report gained no writes, and it is not too big.
 */
export function validateUpgrade(input: {
  oldHtml: string;
  newHtml: string;
  kind: DashboardKind;
  knownTool: (name: string) => boolean;
  readOnly: (tool: string) => boolean | undefined;
  maxBytes: number;
}): UpgradeCheck {
  const problems: string[] = [];
  const { oldHtml, newHtml } = input;
  if (!/<html[\s>]/i.test(newHtml) || !/<\/html>/i.test(newHtml)) problems.push('not a full HTML page');
  if (Buffer.byteLength(newHtml, 'utf8') > input.maxBytes) problems.push('too large');
  inlineScripts(newHtml).forEach((code, i) => {
    try {
      new Script(code, { filename: `script-${i + 1}.js` });
    } catch (e) {
      problems.push(`script ${i + 1} does not parse: ${(e as Error).message.slice(0, 120)}`);
    }
  });
  // What would throw while the page runs: a helper the AI dropped (`restore is not defined`, prod
  // 2026-11-17), a bridge method that does not exist, an element id the page no longer has.
  // Parse errors are reported above (V8's own parser), so only the rest is added here.
  newScriptProblems(oldHtml, newHtml)
    .filter((p) => !p.startsWith('does not parse'))
    .forEach((p) => problems.push(p));
  const before = scanDashboard(oldHtml, input.readOnly);
  const after = scanDashboard(newHtml, input.readOnly);
  // Only names the rewrite brought in: an old page may still name a retired tool (it fails today too).
  const unknown = after.tools.filter((t) => !input.knownTool(t) && !before.tools.includes(t));
  if (unknown.length) problems.push(`unknown tools: ${unknown.join(', ')}`);
  const lost = before.readTools.filter((t) => input.knownTool(t) && !after.tools.includes(t));
  if (lost.length) problems.push(`no longer loads: ${lost.join(', ')}`);
  if (!after.usesLive) problems.push('does not use ventaiq.live / subscribe');
  if (before.title && after.title !== before.title) problems.push('title changed');
  const newWrites = after.writeTools.filter((t) => !before.writeTools.includes(t));
  if (input.kind === 'report' && newWrites.length) problems.push(`a report gained writes: ${newWrites.join(', ')}`);
  return { ok: problems.length === 0, problems };
}

export interface UpgradeDiff {
  bytesBefore: number;
  bytesAfter: number;
  toolsAdded: string[];
  writesAdded: string[];
  pollingRemoved: boolean;
  live: boolean;
}

export function diffSummary(oldHtml: string, newHtml: string, readOnly: (tool: string) => boolean | undefined): UpgradeDiff {
  const a = scanDashboard(oldHtml, readOnly);
  const b = scanDashboard(newHtml, readOnly);
  return {
    bytesBefore: a.bytes,
    bytesAfter: b.bytes,
    toolsAdded: b.tools.filter((t) => !a.tools.includes(t)),
    writesAdded: b.writeTools.filter((t) => !a.writeTools.includes(t)),
    pollingRemoved: a.polls && b.usesLive,
    live: b.usesLive,
  };
}

/** Rough token counts for one rewrite (HTML is ~3.5 characters per token). */
export function estimateUpgradeTokens(systemChars: number, html: string): { promptTokens: number; completionTokens: number } {
  const htmlTokens = Math.ceil(html.length / 3.5);
  return {
    promptTokens: Math.ceil(systemChars / 3.5) + htmlTokens + 200,
    // The page comes back whole, a little bigger (live wiring, edit-in-place).
    completionTokens: Math.ceil(htmlTokens * 1.25) + 400,
  };
}
