/**
 * The Morning Brief "Web jobs" section (docs/extension/build-plan.md 4.3): what each capture schedule
 * did since the last brief, broken readers, and the rows with a phone that may become leads (only
 * through Approve, decision D6). Rule-made, no AI. Pure: assistant-webjobs.util.spec.ts.
 */
import { tr } from '../task-engine/i18n/translate.js';
import type { AssistantLanguage } from './assistant.types.js';

export interface WebJobRun {
  scheduleId: string;
  scheduleName: string;
  kind: string;
  status: string;
  added: number;
  detailMerged: number;
  datasetKey: string | null;
  datasetLabel: string | null;
  /** The recipe's site label (for "<site> reader needs fixing"). */
  siteLabel: string | null;
  repair: { tried?: boolean; fixed?: boolean } | null;
  error: string | null;
  createdAt: Date | string;
}

export interface WebJobImport {
  datasetKey: string;
  datasetLabel: string;
  /** Rows not yet leads whose phone column has a phone. */
  count: number;
  mapping: Record<string, string>;
}

export interface WebJobsSummary {
  lines: string[];
  ran: number;
  failed: number;
  missed: number;
  broken: number;
  added: number;
  /** Data sets to offer "Add N rows with a phone to leads" for, biggest first. */
  offers: Array<WebJobImport & { summary: string }>;
}

const MAX_LINES = 8;
const MAX_OFFERS = 3;

/** Lines from the runs (newest first per schedule) and the import offers. Empty = nothing to show. */
export function webJobsSummary(runs: readonly WebJobRun[], imports: readonly WebJobImport[], lang: AssistantLanguage, max = MAX_LINES): WebJobsSummary {
  const bySchedule = new Map<string, WebJobRun[]>();
  for (const r of runs) {
    const list = bySchedule.get(r.scheduleId) ?? [];
    list.push(r);
    bySchedule.set(r.scheduleId, list);
  }
  const lines: string[] = [];
  const brokenLines: string[] = [];
  const brokenSites = new Set<string>();
  let ran = 0;
  let failed = 0;
  let missed = 0;
  let broken = 0;
  let added = 0;
  for (const list of bySchedule.values()) {
    const sorted = [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const latest = sorted[0];
    const name = latest.scheduleName;
    const dataset = latest.datasetLabel || latest.datasetKey || name;
    const newRows = sorted.reduce((n, r) => n + (r.added || 0), 0);
    const merged = sorted.reduce((n, r) => n + (r.detailMerged || 0), 0);
    ran += sorted.filter((r) => r.status === 'done' || r.status === 'broken').length;
    failed += sorted.filter((r) => r.status === 'failed').length;
    missed += sorted.filter((r) => r.status === 'missed').length;
    added += newRows;
    if (latest.status === 'broken') {
      broken++;
      const site = latest.siteLabel || name;
      if (!brokenSites.has(site)) {
        brokenSites.add(site);
        brokenLines.push(
          tr(lang, latest.repair?.fixed ? 'assistant.edition.webJobs.brokenRepair' : 'assistant.edition.webJobs.broken', { site }),
        );
      }
      continue;
    }
    if (latest.status === 'missed') lines.push(tr(lang, 'assistant.edition.webJobs.missed', { name }));
    else if (latest.status === 'failed') lines.push(tr(lang, 'assistant.edition.webJobs.failed', { name, error: (latest.error || '').slice(0, 80) }));
    else if (latest.status === 'waiting_device' || latest.status === 'queued') lines.push(tr(lang, 'assistant.edition.webJobs.waiting', { name }));
    else if (latest.status === 'skipped') lines.push(tr(lang, 'assistant.edition.webJobs.skipped', { name }));
    else if (latest.kind === 'detail' && merged) lines.push(tr(lang, 'assistant.edition.webJobs.detail', { name, n: merged }));
    else if (newRows) lines.push(tr(lang, 'assistant.edition.webJobs.added', { name, n: newRows, dataset }));
    else if (latest.status === 'done') lines.push(tr(lang, 'assistant.edition.webJobs.nothingNew', { name }));
  }
  const offers = [...imports]
    .filter((i) => i.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_OFFERS)
    .map((i) => ({ ...i, summary: tr(lang, 'assistant.edition.webJobs.importOffer', { n: i.count, dataset: i.datasetLabel }) }));
  // A broken reader is never left out: it comes first and is not cut by the cap.
  return { lines: [...brokenLines, ...lines.slice(0, Math.max(0, max - brokenLines.length))], ran, failed, missed, broken, added, offers };
}
