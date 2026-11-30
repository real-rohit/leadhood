// The browserHands module key is registered by WS8 at merge time; until then the gate must fail
// closed. `registered` lets the spec run both ways.
let registered = true;
jest.mock('../../admin/org-modules.registry.js', () => {
  const actual = jest.requireActual('../../admin/org-modules.registry.js');
  const fake = { key: 'browserHands', label: 'Browser hands', default: false };
  return {
    ...actual,
    orgModule: (key: string) =>
      key === 'browserHands'
        ? registered
          ? fake
          : null
        : actual.orgModule(key),
    isModuleOn: (settings: any, key: string) =>
      key === 'browserHands'
        ? settings?.enabledModules?.browserHands === true
        : actual.isModuleOn(settings, key),
  };
});

import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import {
  mcpCallContextFor,
  runWithMcpCallContext,
} from '../../mcp/mcp-call-context.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import type { PolicyActor, PolicyDecision } from '../contracts.js';
import { JournalService } from '../journal/journal.service.js';
import { PolicyGateService } from './policy-gate.service.js';

// Needs a DB with migration 0306 (AI_EMPLOYEES_TEST_DATABASE_URL, e.g. the local one on :5433).
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb(
  'AI Employees v2 policy gate: kind extension (WS8 panel runs)',
  () => {
    const client = postgres(url || '', { max: 4 });
    const db = drizzle(client, { schema });
    const database = { db } as any;
    const journal = new JournalService(database);
    const holds = {
      create: jest.fn(async (_req: any) => ({
        holdId: randomUUID(),
        approverIds: [],
        expiresAt: new Date(),
      })),
      decide: jest.fn(),
      markExecuted: jest.fn(),
    };
    const sendGuard = {
      check: jest.fn(async () => ({ outcome: 'allow' as const })),
      checkTool: jest.fn(),
    };
    // A stand-in for WS8's DeviceChannelService (only the bridge methods the gate calls).
    const device: any = {
      isOnline: jest.fn(async () => true),
      send: jest.fn(),
      deviceIdFor: jest.fn(async () => 'dev-1'),
      screenshotRef: jest.fn(async (id: string) => ({
        key: `shots/${id}.jpg`,
        sha256: 'abc123',
      })),
    };
    const gate = new PolicyGateService(
      database,
      new AiEmployeesV2FlagService(database),
      journal,
      holds as any,
      sendGuard as any,
      device,
    );

    const org = randomUUID();
    const person = randomUUID();
    const panel = randomUUID();
    const other = randomUUID();
    const live = randomUUID();
    let run = randomUUID();
    let step = 0;
    const SHOP = 'https://seller.indiamart.com';

    const actor = (
      over: Record<string, unknown> = {},
      employeeId = panel,
    ): PolicyActor => ({
      organizationId: org,
      userId: person,
      role: 'manager',
      scopes: ['*'],
      kind: 'extension',
      employee: {
        id: employeeId,
        runId: run,
        stepNo: ++step,
        depth: 0,
        profile: 'trusted',
      },
      ...over,
    });
    const check = (
      a: PolicyActor,
      tool: string,
      args: Record<string, unknown> = {},
    ) =>
      runWithMcpCallContext(mcpCallContextFor(a as any, tool), () =>
        gate.check(a, tool, args),
      );
    const reason = (d: PolicyDecision) =>
      d.outcome === 'allow' ? 'allow' : d.reason.kind;
    const lastHold = () =>
      holds.create.mock.calls[holds.create.mock.calls.length - 1][0];

    beforeAll(async () => {
      await client`INSERT INTO organizations (id, slug) VALUES (${org}, ${'v2ext-' + org})`;
      await db
        .update(schema.organizations)
        .set({
          settings: {
            enabledModules: { aiEmployeesV2: true, browserHands: true },
            browserHands: {
              enabled: true,
              approveEveryStepOrigins: ['console.example.com'],
            },
          },
        })
        .where(eq(schema.organizations.id, org));
      await db.insert(schema.users).values([
        {
          id: person,
          email: `v2ext-${person}@test.invalid`,
          passwordHash: 'x',
          name: 'Person',
        },
      ] as any);
      const emp = (id: string, template: string | null, sponsor: string) => ({
        id,
        organizationId: org,
        name: 'Panel',
        createdBy: person,
        phase: 'live',
        template,
        sponsorUserId: sponsor,
      });
      await db
        .insert(schema.aiEmployees)
        .values([
          emp(panel, 'browser_panel', person),
          emp(other, 'sales_supervisor', person),
          emp(live, 'followup_desk', person),
        ] as any);
      await db.insert(schema.aiEmployeeRuns).values({
        id: run,
        organizationId: org,
        employeeId: panel,
        dutyKind: 'browser_panel',
      });
    });

    afterAll(async () => {
      await client.begin(async (tx) => {
        await tx`SET LOCAL app.journal_maint = 'on'`;
        await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${org}`;
      });
      await client`DELETE FROM ai_employee_read_log WHERE organization_id = ${org}`;
      await client`DELETE FROM organizations WHERE id = ${org}`;
      await client`DELETE FROM users WHERE id = ${person}`;
      await client.end();
    });

    it('fails closed while the browserHands module is not registered', async () => {
      registered = false;
      expect(
        reason(await check(actor(), 'browser_read_page', { origin: SHOP })),
      ).toBe('locked.module_off');
      registered = true;
    });

    it('refuses a panel call outside a run, and a non-panel employee', async () => {
      expect(
        reason(
          await gate.check(
            { ...actor(), employee: undefined },
            'browser_read_page',
            { origin: SHOP },
          ),
        ),
      ).toBe('refusal.sponsor_missing');
      expect(
        reason(
          await check(actor({}, other), 'browser_read_page', { origin: SHOP }),
        ),
      ).toBe('refusal.sponsor_missing');
    });

    it('denies T8 and untiered tools', async () => {
      expect(
        reason(await check(actor(), 'browser_fetch_in_page', { origin: SHOP })),
      ).toBe('refusal.never_tool');
      expect(reason(await check(actor(), 'not_a_tool'))).toBe(
        'refusal.untiered_tool',
      );
    });

    it('never touches a bank; guide-only sites allow looking but not acting', async () => {
      expect(
        reason(
          await check(actor(), 'browser_read_page', {
            origin: 'https://netbanking.hdfcbank.com',
          }),
        ),
      ).toBe('refusal.blocked_origin');
      expect(
        reason(
          await check(actor(), 'browser_click', {
            origin: 'https://adsmanager.facebook.com',
            ref: 'b1',
          }),
        ),
      ).toBe('refusal.guide_only_site');
      expect(
        (
          await check(actor(), 'browser_highlight', {
            origin: 'https://adsmanager.facebook.com',
            ref: 'b1',
          })
        ).outcome,
      ).toBe('allow');
    });

    it('allows a T0 page read and taints the run', async () => {
      run = randomUUID();
      await db.insert(schema.aiEmployeeRuns).values({
        id: run,
        organizationId: org,
        employeeId: panel,
        dutyKind: 'browser_panel',
      });
      expect(
        (await check(actor(), 'browser_read_page', { origin: SHOP })).outcome,
      ).toBe('allow');
      const [r] =
        await client`SELECT tainted_at FROM ai_employee_runs WHERE id = ${run}`;
      expect(r.tainted_at).not.toBeNull();
      // After page text: no customer sends, no bulk.
      expect(
        reason(
          await check(actor(), 'send_message', {
            conversationId: randomUUID(),
            content: 'x',
          }),
        ),
      ).toBe('refusal.tainted_run');
      expect(
        reason(
          await check(actor(), 'browser_run_recipe', {
            origin: SHOP,
            recipeKey: 'k',
          }),
        ),
      ).toBe('refusal.tainted_run');
    });

    it('a T2 click with no session grant is a self hold for the person', async () => {
      run = randomUUID();
      await db.insert(schema.aiEmployeeRuns).values({
        id: run,
        organizationId: org,
        employeeId: panel,
        dutyKind: 'browser_panel',
      });
      const before = Date.now();
      const d = await check(actor(), 'browser_click', {
        origin: SHOP,
        ref: 'r1',
        screenshotId: 'shot-1',
      });
      expect(d.outcome).toBe('hold');
      const req = lastHold();
      expect(req).toMatchObject({
        approverIds: [person],
        selfApprove: true,
        excludedApproverIds: [],
        tool: 'browser_click',
        tier: 2,
      });
      expect(req.preview.params.screenshotId).toBe('shot-1');
      // Normal v2 expiry (owner decision 2026-11-10): the gate sets none of its own.
      expect(req.expiresAt.getTime() - before).toBeGreaterThan(60 * 60_000);
    });

    it('a live panel_session grant for the origin runs the click; a commit and approve-every-step still hold', async () => {
      await db.insert(schema.aiEmployeeGrants).values({
        organizationId: org,
        employeeId: panel,
        tier: 2,
        mode: 'auto',
        source: 'panel_session',
        limits: { origins: [SHOP, 'https://console.example.com'] },
        expiresAt: new Date(Date.now() + 3600_000),
      });
      expect(
        (await check(actor(), 'browser_click', { origin: SHOP, ref: 'r2' }))
          .outcome,
      ).toBe('allow');
      const commit = await check(actor(), 'browser_click', {
        origin: SHOP,
        ref: 'r3',
        commit: true,
      });
      expect(reason(commit)).toBe('hold.page_submit');
      expect(
        (
          await check(actor(), 'browser_click', {
            origin: 'https://developers.facebook.com',
            ref: 'r4',
          })
        ).outcome,
      ).toBe('hold');
      expect(
        (
          await check(actor(), 'browser_click', {
            origin: 'https://console.example.com',
            ref: 'r5',
          })
        ).outcome,
      ).toBe('hold');
      expect(
        (
          await check(actor(), 'browser_click', {
            origin: 'https://other.example.org',
            ref: 'r6',
          })
        ).outcome,
      ).toBe('hold');
    });

    it('T5-T7 go to the owner path, never the person (unless they are the owner)', async () => {
      const d = await check(actor(), 'update_lead_stage', {
        stageId: randomUUID(),
        name: 'Hot',
      });
      expect(reason(d)).toBe('hold.control_setting');
      const req = lastHold();
      expect(req.excludedApproverIds).toEqual([person]);
      expect(req.selfApprove).toBeUndefined();
      await check(actor({ role: 'owner' }), 'update_lead_stage', {
        stageId: randomUUID(),
        name: 'Warm',
      });
      expect(lastHold().excludedApproverIds).toEqual([]);
    });

    it('journals extension rows with actor kind extension', async () => {
      const rows =
        await client`SELECT DISTINCT actor_kind FROM ai_employee_journal WHERE employee_id = ${panel}`;
      expect(rows.map((r) => r.actor_kind)).toEqual(['extension']);
      expect(await journal.verifyChain(org, panel)).toBeNull();
    });

    it('journals browser rows with device, site and the screenshot key + hash (R2)', async () => {
      await check(actor(), 'browser_click', {
        origin: SHOP,
        ref: 'r9',
        screenshotId: 'shot-9',
      });
      const [row] =
        await client`SELECT after FROM ai_employee_journal WHERE employee_id = ${panel} AND tool = 'browser_click' ORDER BY seq DESC LIMIT 1`;
      expect(row.after._browser).toEqual({
        deviceId: 'dev-1',
        origin: SHOP,
        screenshot: { key: 'shots/shot-9.jpg', sha256: 'abc123' },
      });
    });

    it('a tainted run opens only its session start site and granted sites (R2)', async () => {
      run = randomUUID();
      await db.insert(schema.aiEmployeeRuns).values({
        id: run,
        organizationId: org,
        employeeId: panel,
        dutyKind: 'browser_panel',
        checkpoint: { startOrigin: 'https://www.stonecontact.com' },
        taintedAt: new Date(),
      });
      expect(
        reason(
          await check(actor(), 'browser_open_tab', {
            url: 'https://evil.example.net/x',
          }),
        ),
      ).toBe('refusal.tainted_run');
      expect(
        (
          await check(actor(), 'browser_open_tab', {
            url: 'https://www.stonecontact.com/list',
          })
        ).outcome,
      ).toBe('allow');
      expect(
        (await check(actor(), 'browser_open_tab', { url: `${SHOP}/buyleads` }))
          .outcome,
      ).toBe('allow');
      // The opened site is the url's: an extra `origin` arg never stands in for it.
      expect(
        reason(
          await check(actor(), 'browser_open_tab', {
            url: 'https://evil.example.net/x',
            origin: 'https://www.stonecontact.com',
          }),
        ),
      ).toBe('refusal.tainted_run');
    });

    it('keeps AI Employees off browser tools until P4', async () => {
      const a: PolicyActor = { ...actor({}, live), kind: 'ai_employee' };
      expect(
        reason(await check(a, 'browser_read_page', { origin: SHOP })),
      ).toBe('locked.browser_employees_off');
    });
  },
);
