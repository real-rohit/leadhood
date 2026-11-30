import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LIVE_SDK_MARKER,
  UPGRADE_NOTE,
  classifyDashboard,
  extractHtml,
  isUpgraded,
  scanDashboard,
  upgradeSystemPrompt,
  validateUpgrade,
  withMarker,
} from '../custom-dashboards/dashboard-live-upgrade.util';
import { McpDashboardLiveUpgradeService, type LiveUpgradeReport } from './mcp-dashboard-live-upgrade.service';
import { liveUpgradeOptions } from './mcp-dashboard-live-upgrade.controller';
import { MCP_TOOLS } from './mcp-tools.catalog';
import { CUSTOM_DASHBOARD_RUNTIME_GUIDE } from './mcp-dashboards.tools';

const FIX = join(__dirname, '..', 'custom-dashboards', '__fixtures__', 'live-upgrade');
const fixture = (name: string) => readFileSync(join(FIX, name), 'utf8');
const LEADS = fixture('leads-by-city.html');
const DISPATCH = fixture('daily-dispatch.html');
const DISPATCH_LIVE = fixture('daily-dispatch.upgraded.html');
const STOCK = fixture('stock-report.html');

const BY_NAME = new Map(MCP_TOOLS.map((t) => [t.name, t]));
const knownTool = (n: string) => BY_NAME.has(n);
const readOnly = (n: string) => (BY_NAME.has(n) ? BY_NAME.get(n)!.annotations?.readOnlyHint === true : undefined);
const check = (oldHtml: string, newHtml: string, kind: 'editable' | 'report') =>
  validateUpgrade({ oldHtml, newHtml, kind, knownTool, readOnly, maxBytes: 300_000 });

const ORG = '00000000-0000-4000-8000-0000000000aa';
const row = (id: string, html: string, name: string, version = 3) => ({ id, organizationId: ORG, name, description: null, html, version });

describe('dashboard live upgrade: helpers', () => {
  it('the fixtures only call real tools', () => {
    for (const html of [LEADS, DISPATCH, DISPATCH_LIVE, STOCK]) {
      for (const t of scanDashboard(html, readOnly).tools) expect(knownTool(t) ? t : `missing ${t}`).toBe(t);
    }
  });

  it('lists the viewer works on become editable, reports stay read-only', () => {
    expect(classifyDashboard(scanDashboard(LEADS, readOnly))).toBe('editable');
    expect(classifyDashboard(scanDashboard(DISPATCH, readOnly))).toBe('editable');
    expect(classifyDashboard(scanDashboard(STOCK, readOnly))).toBe('report');
    const s = scanDashboard(DISPATCH, readOnly);
    expect(s).toMatchObject({ polls: true, usesLive: false, title: 'Daily dispatch', sdkVersion: null });
    expect(s.readTools).toEqual(['list_ops_form_submissions', 'list_ops_forms']);
  });

  it('the prompt is the runtime guide plus the job, and a report is told to stay read-only', () => {
    const p = upgradeSystemPrompt(CUSTOM_DASHBOARD_RUNTIME_GUIDE, 'report');
    expect(p).toContain(CUSTOM_DASHBOARD_RUNTIME_GUIDE);
    expect(p).toMatch(/keep it read-only/);
    expect(upgradeSystemPrompt(CUSTOM_DASHBOARD_RUNTIME_GUIDE, 'editable')).toMatch(/edit in place/);
  });

  it('marks a page once and recognises it', () => {
    const marked = withMarker(DISPATCH);
    expect(marked).toContain(LIVE_SDK_MARKER);
    expect(isUpgraded(marked)).toBe(true);
    expect(withMarker(marked).split(LIVE_SDK_MARKER).length).toBe(2);
    expect(isUpgraded(DISPATCH)).toBe(false);
  });

  it('takes the page out of an AI answer with chatter and fences', () => {
    expect(extractHtml(`Here it is:\n\`\`\`html\n${DISPATCH_LIVE}\n\`\`\`\nDone.`)?.startsWith('<!doctype html>')).toBe(true);
    expect(extractHtml('Sorry, I cannot.')).toBeNull();
  });

  it('a good rewrite passes the checks', () => {
    expect(check(DISPATCH, withMarker(DISPATCH_LIVE), 'editable')).toEqual({ ok: true, problems: [] });
  });

  it('refuses rewrites that break the page or its data', () => {
    const good = withMarker(DISPATCH_LIVE);
    expect(check(DISPATCH, good.replace('"list_ops_form_submissions"', '"list_dispatch_rows"'), 'editable').problems.join(' '))
      .toMatch(/unknown tools: list_dispatch_rows.*no longer loads: list_ops_form_submissions/);
    expect(check(DISPATCH, good.replace('function render(){', 'function render({'), 'editable').problems.join(' ')).toMatch(/does not parse/);
    expect(check(DISPATCH, good.replace('vq.live(["ops_entry"], load);', 'load();'), 'editable').problems).toContain('does not use ventaiq.live / subscribe');
    expect(check(DISPATCH, good.replace('<title>Daily dispatch</title>', '<title>Dispatch board</title>'), 'editable').problems).toContain('title changed');
    expect(check(DISPATCH, good, 'report').problems.join(' ')).toMatch(/a report gained writes: update_ops_form_submission/);
    expect(check(DISPATCH, '<div>half a page', 'editable').problems).toContain('not a full HTML page');
  });

  it('reads options from a request body, bounded and typed', () => {
    expect(liveUpgradeOptions({ organizationId: ORG, limit: 5, concurrency: 9, force: 'yes', dashboardIds: ['x', ORG] })).toEqual({
      organizationId: ORG, dashboardIds: [ORG], limit: 5, concurrency: 9, force: false,
    });
    expect(liveUpgradeOptions({ organizationId: 'not-a-uuid' }).organizationId).toBeUndefined();
  });
});

describe('dashboard live upgrade: the job', () => {
  function setup(answer: (html: string) => string, opts: { haveVersion?: boolean; editedMeanwhile?: boolean } = {}) {
    const writes: Array<{ op: string; values?: any; set?: any }> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const db: any = {
      select: () => db._chain,
      _chain: {
        from: () => db._chain,
        where: () => db._chain,
        limit: async () => (opts.haveVersion === false ? [] : [{ id: 'v' }]),
      },
      insert: () => ({ values: async (values: any) => writes.push({ op: 'insert', values }) }),
      transaction: async (fn: (tx: any) => Promise<unknown>) =>
        fn({
          update: () => ({
            set: (set: any) => ({
              where: () => ({
                returning: async () => {
                  if (opts.editedMeanwhile) return [];
                  writes.push({ op: 'update', set });
                  return [{ id: 'd' }];
                },
              }),
            }),
          }),
          insert: () => ({ values: async (values: any) => writes.push({ op: 'insert', values }) }),
          delete: () => ({ where: async () => writes.push({ op: 'trim' }) }),
        }),
    };
    const ai = {
      getSettings: jest.fn(async () => ({ provider: 'claude', model: 'claude-sonnet-5-5' })),
      estimateCredits: jest.fn(async (usd: number) => Math.round(usd * 100)),
      generateText: jest.fn(async (_org: string, op: string, user: string) => {
        expect(op).toBe('dashboard_live_upgrade');
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 20));
        inFlight--;
        const html = user.slice(user.indexOf('Current HTML:\n') + 'Current HTML:\n'.length);
        return { text: answer(html), usage: { promptTokens: 9000, completionTokens: 4000 } };
      }),
    };
    const redis = { setIfNotExists: jest.fn(async () => true), del: jest.fn(async () => 1) };
    const svc = new McpDashboardLiveUpgradeService({ db } as any, ai as any, redis as any);
    return { svc, writes, ai, redis, maxInFlight: () => maxInFlight };
  }

  const all = [row('d-leads', LEADS, 'Leads by city'), row('d-dispatch', DISPATCH, 'Daily dispatch'), row('d-stock', STOCK, 'Stock report'), row('d-done', withMarker(DISPATCH_LIVE), 'Already live')];

  it('dry-run: counts, kinds and a cost estimate, no AI call, nothing written', async () => {
    const { svc, writes, ai } = setup(() => '');
    jest.spyOn(svc as any, 'pick').mockResolvedValue(all);
    const r = await svc.dryRun({});
    expect(ai.generateText).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(r.counts).toMatchObject({ would_upgrade: 3, skipped: 1 });
    expect(r.items.map((i) => `${i.name}:${i.kind}:${i.status}`)).toEqual([
      'Leads by city:editable:would_upgrade',
      'Daily dispatch:editable:would_upgrade',
      'Stock report:report:would_upgrade',
      'Already live:editable:skipped',
    ]);
    expect(r.estimatedUsd).toBeGreaterThan(0);
    for (const i of r.items.filter((x) => x.status === 'would_upgrade')) expect(i.estimatedUsd).toBeGreaterThan(0);
    expect(r.estimatedCredits).toBe(Math.round(r.estimatedUsd * 100));
  });

  it('run: keeps the old page as a version, saves the checked rewrite as the next one, marked', async () => {
    const { svc, writes } = setup(() => DISPATCH_LIVE, { haveVersion: false });
    const item = await svc.upgradeOne(row('d-dispatch', DISPATCH, 'Daily dispatch'), {}, 'super-1');
    expect(item).toMatchObject({ status: 'upgraded', kind: 'editable', versionBefore: 3, versionAfter: 4 });
    expect(item.diff).toMatchObject({ pollingRemoved: true, live: true, writesAdded: ['update_ops_form_submission'] });
    const [before, update, after] = writes;
    expect(before).toMatchObject({ op: 'insert', values: { dashboardId: 'd-dispatch', version: 3, html: DISPATCH } });
    expect(update.op).toBe('update');
    expect(update.set.version).toBe(4);
    expect(isUpgraded(update.set.html)).toBe(true);
    expect(after).toMatchObject({ op: 'insert', values: { version: 4, note: UPGRADE_NOTE, createdByUserId: 'super-1' } });
  });

  it('a rewrite that fails the checks is skipped and logged, nothing saved', async () => {
    const { svc, writes } = setup((html) => html.replace(/<title>[^<]*<\/title>/, '<title>New</title>'));
    const item = await svc.upgradeOne(row('d-stock', STOCK, 'Stock report'), {}, null);
    expect(item.status).toBe('failed');
    expect(item.problems).toEqual(expect.arrayContaining(['does not use ventaiq.live / subscribe']));
    // A reworded <title> is not a failure any more: the original title is put back.
    expect(item.problems).not.toContain('title changed');
    expect(writes.filter((w) => w.op === 'update')).toEqual([]);
  });

  it('a page edited while it was being upgraded is left alone', async () => {
    const { svc, writes } = setup(() => DISPATCH_LIVE, { editedMeanwhile: true });
    const item = await svc.upgradeOne(row('d-dispatch', DISPATCH, 'Daily dispatch'), {}, null);
    expect(item).toMatchObject({ status: 'skipped', reason: 'edited while upgrading; run again' });
    expect(writes.some((w) => w.op === 'insert' && w.values.note === UPGRADE_NOTE)).toBe(false);
  });

  it('re-runs skip upgraded pages; force rewrites them', () => {
    const { svc } = setup(() => '');
    const done = row('d-done', withMarker(DISPATCH_LIVE), 'Already live');
    expect(svc.plan(done, {})).toMatchObject({ status: 'skipped', reason: 'already on SDK v2' });
    expect(svc.plan(done, { force: true }).status).toBe('would_upgrade');
    expect(svc.plan(row('d-static', '<html><body>Hello</body></html>', 'Static'), {})).toMatchObject({ status: 'skipped', reason: 'shows no Leadhood data' });
  });

  it('runs at most `concurrency` AI calls at once and reports every dashboard', async () => {
    const { svc, maxInFlight } = setup((html) => (html.includes('Daily dispatch') ? DISPATCH_LIVE : 'no page'));
    const many = Array.from({ length: 7 }, (_, i) => row(`d${i}`, DISPATCH, 'Daily dispatch'));
    const report = { counts: { would_upgrade: 0, upgraded: 0, skipped: 0, failed: 0 }, items: [], costUsd: 0 } as unknown as LiveUpgradeReport;
    await svc.runAll(report, many, { concurrency: 2 }, null);
    expect(maxInFlight()).toBe(2);
    expect(report.counts.upgraded).toBe(7);
    expect(report.items).toHaveLength(7);
  });

  it('one job at a time', async () => {
    const { svc, redis } = setup(() => DISPATCH_LIVE);
    jest.spyOn(svc as any, 'pick').mockResolvedValue([]);
    redis.setIfNotExists.mockResolvedValueOnce(false);
    await expect(svc.start({}, null)).rejects.toThrow(/already running/);
    const { jobId } = await svc.start({}, null);
    await new Promise((r) => setTimeout(r, 10));
    expect(svc.status(jobId)).toMatchObject({ mode: 'run', state: 'done' });
    expect(redis.del).toHaveBeenCalled();
  });
});
