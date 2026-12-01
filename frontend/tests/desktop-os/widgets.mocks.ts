import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Route } from '@playwright/test';

/**
 * Mocks every `/api/**` call the desktop widgets make, from the JSON in fixtures/widgets/.
 * `empty: true` answers with empty data (empty states); `fail: true` with 500s (error states).
 * Anything else under /api gets `{}` so the page never reaches a real backend.
 */
const DIR = join(__dirname, 'fixtures', 'widgets');
const fixture = (name: string) => JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8'));

const ROUTES: { match: RegExp; file: string; empty: unknown }[] = [
  { match: /\/analytics\/command-center/, file: 'command-center', empty: null },
  { match: /\/ai\/credits\/summary/, file: 'ai-credits-summary', empty: null },
  { match: /\/admin\/escalations\/counts/, file: 'escalation-counts', empty: { needs_agent: 0, agent_engaged: 0, all_paused: 0 } },
  { match: /\/tasks(\?|$)/, file: 'tasks-today', empty: [] },
  { match: /\/calendar\/events/, file: 'calendar-events', empty: [] },
  { match: /\/work-targets\/progress/, file: 'work-targets-progress', empty: { periodType: 'day', periodStart: '', range: { from: '', to: '' }, metrics: [], agents: [] } },
  { match: /\/custom-dashboards(\?|$)/, file: 'custom-dashboards', empty: { canManage: true, dashboards: [] } },
  { match: /\/app-language/, file: 'app-language', empty: { language: 'english' } },
  // Daily-work widgets
  { match: /\/inbox\/conversations\?/, file: 'unread-chats', empty: { items: [], total: 0 } },
  { match: /\/v1\/followups\/monitor\/summary/, file: 'followups-summary', empty: { scheduledToday: 0, overdue: 0 } },
  { match: /\/v1\/followups(\?|$)/, file: 'followups-today', empty: [] },
  { match: /\/admin\/escalations(\?|$)/, file: 'escalations-waiting', empty: { items: [], counts: { needs_agent: 0, agent_engaged: 0, all_paused: 0 }, filterMeta: { total: 0, page: 1, limit: 5, hasMore: false } } },
  { match: /\/v1\/approvals/, file: 'approvals', empty: [] },
  { match: /\/operations\/factory-today/, file: 'factory-today', empty: { orgWide: true, dueToday: 0, late: 0, blocked: 0, doneToday: 0, blockedSteps: [], lowStock: 0, lowStockItems: [] } },
  { match: /\/agent-reports\/calls\/summary/, file: 'calls-summary', empty: { range: { from: '', to: '' }, totals: { callsCount: 0, recordingsCount: 0, agentsWithCalls: 0, totalDurationSeconds: 0, timedCallsCount: 0, avgDurationSeconds: null }, agents: [], peakHours: [], byDay: [] } },
];

const employee = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'employees', `${name}.json`), 'utf8'));

/** AI employees roster (list, v2 status / summaries, runs) from fixtures/employees. */
function employeesAnswer(path: string, empty: boolean): unknown | undefined {
  if (/^\/assistant\/employees(\?|$)/.test(path)) return empty ? { employees: [] } : employee('list');
  if (path.startsWith('/assistant/employees/v2/status')) return employee('v2-status');
  if (path.startsWith('/assistant/employees/v2/summaries')) return empty ? { employees: [] } : employee('v2-summaries');
  const m = path.match(/^\/assistant\/employees\/([^/?]+)\/runs/);
  if (m) return { runs: employee('runs')[m[1]] ?? [] };
  return undefined;
}

export async function mockWidgetApis(page: Page, opts: { empty?: boolean; fail?: boolean } = {}) {
  await page.route(/\/api\//, async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^.*?\/api/, '') + url.search;
    const team = employeesAnswer(path, !!opts.empty);
    if (team !== undefined) return route.fulfill(opts.fail ? { status: 500, json: { message: 'Mock failure' } } : { status: 200, json: team });
    const hit = ROUTES.find((r) => r.match.test(path));
    if (opts.fail && hit && hit.file !== 'app-language') return route.fulfill({ status: 500, json: { message: 'Mock failure' } });
    let body: unknown = {};
    if (hit) body = opts.empty ? (hit.empty ?? emptySnapshot(hit.file)) : fixture(hit.file);
    return route.fulfill({ status: 200, json: body });
  });
}

/** Empty command-center / ai-credits answers keep their shape (zeros). */
function emptySnapshot(file: string) {
  const full = fixture(file);
  if (file === 'command-center') {
    return {
      ...full,
      pulse: { ...full.pulse, newLeads: 0, calls: 0, wonToday: 0, yesterday: { ...full.pulse.yesterday, newLeads: 0, calls: 0 } },
      pipeline: [],
      inbox: { ...full.inbox, open: 0 },
      tasks: { open: 0, overdue: 0, dueToday: 0, doneToday: 0 },
    };
  }
  if (file === 'ai-credits-summary') return { ...full, today: 0, week: 0, month: 0, quotaUsed: 0, remaining: full.quotaTotal, usedPct: 0 };
  return full;
}
