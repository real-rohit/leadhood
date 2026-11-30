import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * An editable, live custom dashboard (bridge SDK v2, docs/dashboards/bridge-sdk.md), API mocked.
 * Needs `next dev` on E2E_WEB_URL (live-dashboards uses http://localhost:3101):
 *   E2E_WEB_URL=http://localhost:3101 npx playwright test tests/desktop-os/live-dashboard.spec.ts --trace off
 * Covers: edit in place with optimistic UI + Saved · Undo, quick add, a delete through the VentaIQ
 * "Allow?" box, a refused write rolled back with a plain-words toast, and a change made elsewhere
 * showing up live (record:changed) with no polling.
 */
type Mocks = { installMocks: (page: Page, opts?: Record<string, unknown>) => Promise<void> };
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Mocks>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

test.use({
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

const DASH_ID = 'dl-live-1';

/** What an AI-written dashboard looks like with the v2 defaults: live list, edit in place, quick add. */
const PAGE = [
  '<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;padding:16px">',
  '<p>SDK <b id="ver"></b> · <span id="conn"></span> · loads <span id="loads">0</span></p>',
  '<form id="add"><input id="newTitle" placeholder="New task"><button>Add</button></form>',
  '<table id="list"></table>',
  '<script>',
  'var vq = window.ventaiq, rows = [], loads = 0;',
  'document.getElementById("ver").textContent = String(vq.version);',
  'vq.onConnection(function(s){ document.getElementById("conn").textContent = s; });',
  'function render(){',
  '  var t = document.getElementById("list"); t.innerHTML = "";',
  '  rows.forEach(function(r){',
  '    var tr = document.createElement("tr"); tr.setAttribute("data-id", r.id);',
  '    var td = document.createElement("td"); td.className = "title"; td.textContent = r.title;',
  '    td.onclick = function(){ edit(r, td); };',
  '    var del = document.createElement("button"); del.className = "del"; del.textContent = "Delete";',
  '    del.onclick = function(){ vq.callTool("delete_task_demo", { taskId: r.id }).then(load, function(){}); };',
  '    tr.appendChild(td); var a = document.createElement("td"); a.appendChild(del); tr.appendChild(a); t.appendChild(tr);',
  '  });',
  '}',
  'function edit(r, td){',
  '  var input = document.createElement("input"); input.className = "edit"; input.value = r.title;',
  '  td.textContent = ""; td.appendChild(input); input.focus();',
  '  input.onkeydown = function(e){',
  '    if (e.key !== "Enter") return;',
  '    var old = r.title, next = input.value;',
  '    vq.mutate("update_task", { taskId: r.id, title: next }, {',
  '      optimistic: function(){ r.title = next; render(); return function(){ r.title = old; render(); }; },',
  '      undo: { tool: "update_task", args: { taskId: r.id, title: old } }, label: "Task renamed",',
  '      onUndo: load',
  '    }).catch(function(){});',
  '  };',
  '}',
  'document.getElementById("add").onsubmit = function(e){',
  '  e.preventDefault(); var v = document.getElementById("newTitle").value; if (!v) return;',
  '  vq.mutate("create_task", { title: v }, { label: "Task added" }).then(load, function(){});',
  '};',
  'function load(){ loads++; document.getElementById("loads").textContent = loads;',
  '  return vq.callTool("list_tasks", {}).then(function(d){ rows = d.tasks; render(); }); }',
  'vq.live(["task"], load);',
  '</script></body></html>',
].join('\n');

type Task = { id: string; title: string };

async function setup(page: Page, html = PAGE, rowsSelector = '#list tr', rowsCount = 2) {
  const { installMocks } = await loadMocks();
  await installMocks(page, { desktop: false });
  const state = {
    tasks: [
      { id: 't1', title: 'Call Sharma Marbles' },
      { id: 't2', title: 'Send Makrana photos' },
    ] as Task[],
    calls: [] as Array<{ name: string; args: Record<string, unknown>; approved?: boolean }>,
    refuse: new Set<string>(),
    slips: [
      { id: 's1', values: { truck: 'RJ14 GA 1201', customer: 'Sharma Marbles', status: 'Pending' } },
      { id: 's2', values: { truck: 'RJ14 GB 7781', customer: 'Meena Tiles', status: 'Loaded' } },
    ] as Array<{ id: string; values: Record<string, string> }>,
  };
  const summary = {
    id: DASH_ID, name: 'Live tasks', displayName: 'Live tasks', icon: 'checklist', displayIcon: 'checklist',
    description: null, source: 'claude', pinned: false, showInApp: false, visibleToRoles: [], visibleToUserIds: [],
    sizeBytes: html.length, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  await page.route(/localhost:4000\/api\/custom-dashboards(\/.*)?$/, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET' && path === '/custom-dashboards') return json(200, { canManage: true, dashboards: [summary] });
    if (req.method() === 'GET' && path === `/custom-dashboards/${DASH_ID}`) return json(200, { ...summary, html, canManage: true });
    if (req.method() === 'GET' && path === `/custom-dashboards/${DASH_ID}/versions`) return json(200, []);
    const m = path.match(/^\/custom-dashboards\/[^/]+\/tools\/([^/]+)$/);
    if (m && req.method() === 'POST') {
      const name = decodeURIComponent(m[1]);
      const body = (req.postDataJSON() ?? {}) as { args?: Record<string, unknown>; approved?: boolean };
      const args = body.args ?? {};
      state.calls.push({ name, args, approved: body.approved });
      if (state.refuse.has(name)) {
        return json(200, { ok: false, error: { code: 'not_allowed', message: 'x', tool: name } });
      }
      if (name === 'list_ops_forms') return json(200, { ok: true, data: { forms: [{ id: 'f-dispatch', name: 'Daily dispatch' }] } });
      if (name === 'list_ops_form_submissions') return json(200, { ok: true, data: { submissions: state.slips } });
      if (name === 'update_ops_form_submission') {
        const s = state.slips.find((x) => x.id === args.submissionId);
        if (s) s.values = { ...(args.payload as Record<string, string>) };
        return json(200, { ok: true, data: { id: args.submissionId } });
      }
      if (name === 'list_tasks') return json(200, { ok: true, data: { tasks: state.tasks } });
      if (name === 'update_task') {
        const t = state.tasks.find((x) => x.id === args.taskId);
        if (t) t.title = String(args.title);
        return json(200, { ok: true, data: { ok: true } });
      }
      if (name === 'create_task') {
        const t = { id: `t${state.tasks.length + 1}`, title: String(args.title) };
        state.tasks.push(t);
        return json(200, { ok: true, data: { id: t.id } });
      }
      if (name === 'delete_task_demo') {
        if (!body.approved) return json(200, { ok: false, error: { code: 'needs_approval', message: 'x', tool: name, kind: 'delete' } });
        state.tasks = state.tasks.filter((x) => x.id !== args.taskId);
        return json(200, { ok: true, data: { ok: true } });
      }
      return json(200, { ok: false, error: { code: 'unknown_tool', message: 'Unknown tool' } });
    }
    return json(200, {});
  });
  await page.goto(`/dashboard/custom-dashboards/${DASH_ID}`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  const frame = page.frameLocator('iframe[title]');
  await expect(frame.locator(rowsSelector)).toHaveCount(rowsCount, { timeout: 240_000 });
  return { state, frame };
}

test('edit in place: optimistic, Saved · Undo, and Undo puts the old value back', async ({ page }) => {
  test.setTimeout(300_000);
  const { state, frame } = await setup(page);
  await expect(frame.locator('#ver')).toHaveText('2');

  await frame.locator('tr[data-id="t1"] td.title').click();
  await frame.locator('input.edit').fill('Call Sharma Marbles today');
  await frame.locator('input.edit').press('Enter');
  await expect(frame.locator('tr[data-id="t1"] td.title')).toHaveText('Call Sharma Marbles today');
  await expect.poll(() => state.tasks[0].title).toBe('Call Sharma Marbles today');

  // The host's toast (outside the frame) with Undo.
  await expect(page.getByText('Task renamed')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(frame.locator('tr[data-id="t1"] td.title')).toHaveText('Call Sharma Marbles');
  expect(state.calls.filter((c) => c.name === 'update_task').map((c) => c.args.title)).toEqual([
    'Call Sharma Marbles today',
    'Call Sharma Marbles',
  ]);
});

test('quick add and a delete through the VentaIQ Allow box', async ({ page }) => {
  test.setTimeout(300_000);
  const { state, frame } = await setup(page);

  await frame.locator('#newTitle').fill('Visit Kishangarh yard');
  await frame.locator('#add button').click();
  await expect(frame.locator('#list tr')).toHaveCount(3);
  await expect(page.getByText('Task added')).toBeVisible();

  await frame.locator('tr[data-id="t2"] button.del').click();
  const box = page.getByRole('dialog');
  await expect(box.getByText('Allow this delete?')).toBeVisible();
  await expect(box.getByText('This dashboard wants to delete a task. It cannot be undone.')).toBeVisible();
  await box.getByRole('button', { name: 'Delete' }).click();
  await expect(frame.locator('tr[data-id="t2"]')).toHaveCount(0);
  const dels = state.calls.filter((c) => c.name === 'delete_task_demo');
  expect(dels.map((c) => !!c.approved)).toEqual([false, true]);
});

test('a refused write rolls back and says why in plain words', async ({ page }) => {
  test.setTimeout(300_000);
  const { state, frame } = await setup(page);
  state.refuse.add('update_task');
  await frame.locator('tr[data-id="t2"] td.title').click();
  await frame.locator('input.edit').fill('Nope');
  await frame.locator('input.edit').press('Enter');
  await expect(page.getByText('Your role cannot do this on a dashboard.')).toBeVisible();
  await expect(frame.locator('tr[data-id="t2"] td.title')).toHaveText('Send Makrana photos');
});

test('a change made elsewhere shows up live, with no polling', async ({ page }) => {
  test.setTimeout(300_000);
  const { state, frame } = await setup(page);
  const loadsBefore = Number(await frame.locator('#loads').textContent());
  // Someone else renames the task in the app; the server sends record:changed.
  state.tasks[1].title = 'Send Makrana photos (done by Meena)';
  await page.evaluate(() =>
    (window as unknown as { __vqLiveEmit: (e: unknown) => void }).__vqLiveEmit({
      entity: 'task', id: 't2', action: 'updated', at: new Date().toISOString(), by: 'user-2',
    }),
  );
  await expect(frame.locator('tr[data-id="t2"] td.title')).toHaveText('Send Makrana photos (done by Meena)');
  // Another entity the page does not follow changes nothing.
  const loadsAfter = Number(await frame.locator('#loads').textContent());
  await page.evaluate(() =>
    (window as unknown as { __vqLiveEmit: (e: unknown) => void }).__vqLiveEmit({
      entity: 'lead', id: 'l1', action: 'updated', at: new Date().toISOString(),
    }),
  );
  await page.waitForTimeout(900);
  expect(Number(await frame.locator('#loads').textContent())).toBe(loadsAfter);
  expect(loadsAfter).toBe(loadsBefore + 1);
});

/** The live upgrade's own fixture: an old "Daily dispatch" dashboard as the upgrade job rewrites it. */
test('an upgraded dashboard (Daily dispatch fixture) renders without errors, loads live and edits status in place', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const html = readFileSync(
    resolve(__dirname, '../../../backend/src/modules/custom-dashboards/__fixtures__/live-upgrade/daily-dispatch.upgraded.html'),
    'utf8',
  );
  const { state, frame } = await setup(page, html, '.slip', 2);
  await expect(frame.locator('#count')).toHaveText('2 slips today');
  await frame.locator('.status').first().click();
  await expect(frame.locator('.status').first()).toHaveText('Loaded');
  await expect.poll(() => state.slips[0].values.status).toBe('Loaded');
  await expect(page.getByText('Status changed')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => state.slips[0].values.status).toBe('Pending');
  // Someone else dispatches the second truck: the page reloads from the live event alone.
  state.slips[1].values.status = 'Dispatched';
  await page.evaluate(() =>
    (window as unknown as { __vqLiveEmit: (e: unknown) => void }).__vqLiveEmit({
      entity: 'ops_entry', id: 's2', action: 'updated', at: new Date().toISOString(),
    }),
  );
  await expect(frame.locator('.status').nth(1)).toHaveText('Dispatched');
  expect(errors).toEqual([]);
});
