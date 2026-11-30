import type { Page, Route } from '@playwright/test';
import list from './list.json';
import team from './team.json';
import v2Status from './v2-status.json';
import v2Summaries from './v2-summaries.json';
import runs from './runs.json';
import holds from './holds.json';
import budget from './budget.json';
import probation from './probation.json';
import diary from './diary.json';
import journal from './journal.json';
import threads from './threads.json';

type ById = Record<string, unknown>;
const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Mocks every AI-employee API the Desktop OS employees module reads, with 3 employees:
 * Riya (working), Arjun (waiting, 2 holds), Meera (asleep). Approve / Reject / Undo answer ok and
 * drop the hold so a recording shows the badge going down.
 *
 *   await mockEmployees(page);           // before page.goto
 */
export async function mockEmployees(page: Page) {
  const pending: Record<string, unknown[]> = JSON.parse(JSON.stringify(holds));
  const summaries = JSON.parse(JSON.stringify(v2Summaries)) as { employees: Array<{ id: string; pendingHolds: number }> };

  await page.route(/\/api\/assistant\/employees(\/.*)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/assistant\/employees/, '');
    const method = req.method();

    if (method === 'POST') {
      const decided = path.match(/^\/holds\/([^/]+)\/decide$/);
      if (decided) {
        for (const id of Object.keys(pending)) pending[id] = pending[id].filter((h) => (h as { id: string }).id !== decided[1]);
        for (const s of summaries.employees) s.pendingHolds = pending[s.id]?.length ?? 0;
        return json(route, { ok: true });
      }
      if (/^\/journal\/[^/]+\/undo$/.test(path)) return json(route, { ok: true });
      const send = path.match(/^\/([^/]+)\/messages$/);
      if (send) return json(route, { messages: [{ id: `m-${Date.now()}`, role: 'assistant', kind: 'chat', text: 'OK, I will do that.', blocks: [], createdAt: new Date().toISOString() }] });
      return json(route, { ok: true });
    }

    if (path === '' || path === '/') return json(route, list);
    if (path === '/team') return json(route, team);
    if (path === '/v2/status') return json(route, v2Status);
    if (path === '/v2/summaries') return json(route, summaries);
    if (path === '/holds') {
      const emp = url.searchParams.get('employeeId');
      return json(route, { holds: emp ? pending[emp] ?? [] : Object.values(pending).flat() });
    }
    const m = path.match(/^\/([^/]+)\/(runs|budget|probation|diary|journal|thread)$/);
    if (m) {
      const [, id, what] = m;
      const table: Record<string, ById> = { runs, budget, probation, diary, journal, thread: threads };
      const row = table[what][id];
      if (what === 'runs') return json(route, { runs: row ?? [] });
      if (row) return json(route, row);
    }
    return route.fallback();
  });
}
