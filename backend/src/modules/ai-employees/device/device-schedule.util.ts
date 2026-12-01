/**
 * Scheduled capture reads (vendors capture schedules, Phase 4) over the device queue. Pure: no Nest,
 * no database (device-schedule.util.spec.ts). Types only from the vendors port, so no file cycle.
 */
import type { ScheduleDeviceResult, ScheduleDispatch } from '../../vendors/capture-schedule-device.port.js';
import { SCHEDULE_TOOL, scheduleIdemKey } from './device.constants.js';

/** Limits the extension applies to every scheduled read (the org's capture schedule settings). */
export interface ScheduleLimits {
  pagesPerSitePerDay: number;
  quietHours: { from: string; to: string };
}

export interface ScheduleCommand {
  idemKey: string;
  tool: typeof SCHEDULE_TOOL;
  args: {
    url: string;
    recipeKey: string | null;
    maxPages: number;
    kind: 'list' | 'detail' | 'lookup';
    rowKey?: string;
    datasetKey: string;
    limits: ScheduleLimits;
  };
  /** scheme + host of the page (the extension checks the tab's real origin against it). */
  origin: string;
}

const originOf = (url: string): string => {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : '';
  } catch {
    return '';
  }
};

/**
 * One command per page address (`sched:<runId>:<i>`). A lookup run has no page addresses: one command
 * the extension answers itself (a scheduled phone lookup is not run from a schedule yet).
 */
export function scheduleCommands(input: ScheduleDispatch, limits: ScheduleLimits): ScheduleCommand[] {
  const maxPages = Math.max(1, Math.min(20, Math.round(Number(input.maxPages) || 1)));
  const base = { recipeKey: input.recipeKey, maxPages, kind: input.kind, datasetKey: input.datasetKey, limits };
  if (input.kind === 'lookup')
    return [{ idemKey: scheduleIdemKey(input.runId, 0), tool: SCHEDULE_TOOL, args: { ...base, url: '' }, origin: '' }];
  const out: ScheduleCommand[] = [];
  input.pages.forEach((p, i) => {
    const origin = originOf(p.url);
    if (!origin) return;
    out.push({
      idemKey: scheduleIdemKey(input.runId, i),
      tool: SCHEDULE_TOOL,
      args: { ...base, url: p.url, ...(input.kind === 'detail' && p.rowKey ? { rowKey: p.rowKey } : {}) },
      origin,
    });
  });
  return out;
}

const MAX_ROWS = 2000;
const MAX_VALUE = 2000;

const strMap = (v: unknown): Record<string, string> | null => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 100))
    if (val != null && typeof val !== 'object') out[String(k).slice(0, 80)] = String(val).slice(0, MAX_VALUE);
  return out;
};
const int = (v: unknown): number | undefined => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Math.round(Number(v))) : undefined);

/** What the extension posted for a `schedule` command, in CaptureSchedulesService.saveDeviceResult's shape. */
export function scheduleResultOf(
  idemKey: string,
  posted: { ok: boolean; data?: unknown; error?: string | null; message?: string | null },
): ScheduleDeviceResult {
  const d = (posted.data && typeof posted.data === 'object' ? posted.data : {}) as Record<string, unknown>;
  const rows = Array.isArray(d.rows) ? d.rows.slice(0, MAX_ROWS).map(strMap).filter((r): r is Record<string, string> => !!r) : undefined;
  const detailUrls = Array.isArray(d.detailUrls) && rows
    ? d.detailUrls.slice(0, rows.length).map((u) => (typeof u === 'string' && u ? u.slice(0, 2000) : null))
    : undefined;
  const detail = Array.isArray(d.detail)
    ? d.detail
        .slice(0, MAX_ROWS)
        .map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : null))
        .filter((x): x is Record<string, unknown> => !!x && typeof x.rowKey === 'string' && typeof x.url === 'string')
        .map((x) => ({
          rowKey: String(x.rowKey).slice(0, 300),
          url: String(x.url).slice(0, 2000),
          ...(strMap(x.values) ? { values: strMap(x.values)! } : {}),
          ...(typeof x.error === 'string' && x.error ? { error: x.error.slice(0, 200) } : {}),
        }))
    : undefined;
  const emptyColumns = Array.isArray(d.emptyColumns) ? d.emptyColumns.map((c) => String(c).slice(0, 80)).slice(0, 50) : undefined;
  const error = posted.ok ? null : String(posted.message || posted.error || 'failed').slice(0, 500);
  return {
    idemKey,
    ok: !!posted.ok,
    ...(rows ? { rows } : {}),
    ...(detailUrls ? { detailUrls } : {}),
    ...(detail ? { detail } : {}),
    ...(int(d.pages) !== undefined ? { pages: int(d.pages) } : {}),
    ...(int(d.firstPageRows) !== undefined ? { firstPageRows: int(d.firstPageRows) } : {}),
    ...(emptyColumns ? { emptyColumns } : {}),
    ...(d.challenge === true ? { challenge: true } : {}),
    error,
  };
}
