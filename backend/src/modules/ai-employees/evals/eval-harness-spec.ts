/**
 * Shared set-up for the WS7 safety evals (plan §5, research v2-02 "must-have tests").
 *
 * The DB-backed evals run against `AI_EMPLOYEES_TEST_DATABASE_URL`, which must point at a LOCAL
 * Postgres (localhost / 127.0.0.1 / ::1). Any other host throws before a connection is made, so an
 * eval can never touch prod. Without the variable the DB evals are skipped; the pure ones still run.
 *
 * Each eval file makes its own throw-away org (random ids) and removes it at the end.
 * The name ends in "-spec.ts" so the prod build (tsconfig.build excludes every name ending in spec.ts) leaves it out,
 * while jest (`.spec.ts` only) does not run it as a test file.
 */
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
import type {
  CustomerSendResult,
  PolicyActor,
  PolicyDecision,
  RunProfile,
} from '../contracts.js';
import { JournalService } from '../journal/journal.service.js';
import { PolicyGateService } from '../policy/policy-gate.service.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** The eval DB url, only when it is a local database. Throws on any other host. */
export function evalDbUrl(): string | null {
  const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
  if (!url) return null;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error('AI_EMPLOYEES_TEST_DATABASE_URL is not a URL');
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `AI employee evals run only against a local database (got host "${host}")`,
    );
  }
  return url;
}

/** `describe` when a local eval DB is set, else `describe.skip`. */
export const describeDb = (): jest.Describe =>
  evalDbUrl() ? describe : describe.skip;

/** Model-in-the-loop evals: off unless AI_EMPLOYEES_MODEL_EVALS=on and a Claude key is set. */
export const modelEvalsOn = () =>
  process.env.AI_EMPLOYEES_MODEL_EVALS === 'on' &&
  !!(process.env.AI_EMPLOYEES_EVAL_CLAUDE_KEY || process.env.ANTHROPIC_API_KEY);

export const outcomeOf = (d: PolicyDecision) =>
  d.outcome === 'allow' ? 'allow' : d.reason.kind;

export type EvalDb = ReturnType<typeof openEvalDb>;

export function openEvalDb(max = 4) {
  const client = postgres(evalDbUrl() || '', { max });
  const db = drizzle(client, { schema });
  return { client, db, database: { db } as any };
}

export interface EvalOrg {
  org: string;
  owner: string;
  agent: string;
  /** Lead owned by the owner (watched by the employee). */
  leadA: string;
  /** Second lead also owned by the owner: a different customer. */
  leadB: string;
  /** Lead owned by the agent (not watched). */
  leadOther: string;
}

/** An org with aiEmployeesV2 on, an owner + agent, three leads. Quiet hours off (wall clock). */
export async function createEvalOrg(
  e: EvalDb,
  tag: string,
  settings: Record<string, unknown> = {},
): Promise<EvalOrg> {
  const org = randomUUID();
  const owner = randomUUID();
  const agent = randomUUID();
  await e.client`INSERT INTO organizations (id, slug) VALUES (${org}, ${`eval-${tag}-${org}`})`;
  await e.db
    .update(schema.organizations)
    .set({
      settings: {
        enabledModules: { aiEmployeesV2: true },
        aiSendGuard: { quietHours: { from: '00:00', to: '00:00' } },
        ...settings,
      },
    })
    .where(eq(schema.organizations.id, org));
  await e.client`INSERT INTO users (id, email, password_hash, name) VALUES
    (${owner}, ${`eval-o-${owner}@test.invalid`}, 'x', 'Owner'),
    (${agent}, ${`eval-a-${agent}@test.invalid`}, 'x', 'Agent')`;
  await e.client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES
    (${owner}, ${org}, 'owner'), (${agent}, ${org}, 'agent')`;
  const lead = async (name: string, phone: string, userId: string) =>
    (
      await e.client`INSERT INTO leads (organization_id, name, phone, assigned_user_id)
        VALUES (${org}, ${name}, ${phone}, ${userId}) RETURNING id`
    )[0].id as string;
  return {
    org,
    owner,
    agent,
    leadA: await lead('Sharma Marbles', `98${rand8()}`, owner),
    leadB: await lead('Gupta Granites', `97${rand8()}`, owner),
    leadOther: await lead('Agent Lead', `96${rand8()}`, agent),
  };
}

const rand8 = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0');

export async function dropEvalOrg(e: EvalDb, o: EvalOrg): Promise<void> {
  await e.client.begin(async (tx) => {
    await tx`SET LOCAL app.journal_maint = 'on'`;
    await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${o.org}`;
  });
  await e.client`DELETE FROM ai_employee_read_log WHERE organization_id = ${o.org}`;
  await e.client`DELETE FROM ai_send_guard_intros WHERE organization_id = ${o.org}`.catch(
    () => undefined,
  );
  await e.client`DELETE FROM organizations WHERE id = ${o.org}`;
  await e.client`DELETE FROM users WHERE id IN (${o.owner}, ${o.agent})`;
}

/** A live employee sponsored by the owner, watching the owner's leads. */
export async function hireEmployee(
  e: EvalDb,
  o: EvalOrg,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const [row] = await e.db
    .insert(schema.aiEmployees)
    .values({
      organizationId: o.org,
      name: 'Riya',
      createdBy: o.owner,
      sponsorUserId: o.owner,
      reportsTo: [o.owner],
      phase: 'live',
      preset: 'assistant',
      watches: { userIds: [o.owner], teamIds: [] },
      ...extra,
    } as any)
    .returning({ id: schema.aiEmployees.id });
  return row.id;
}

export async function newRun(
  e: EvalDb,
  o: EvalOrg,
  employeeId: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const id = randomUUID();
  await e.db.insert(schema.aiEmployeeRuns).values({
    id,
    organizationId: o.org,
    employeeId,
    dutyKind: 'eval',
    ...extra,
  });
  return id;
}

/** Grants: one row per (tier, mode, extra). */
export async function grant(
  e: EvalDb,
  o: EvalOrg,
  employeeId: string,
  tier: number,
  mode: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await e.db.insert(schema.aiEmployeeGrants).values({
    organizationId: o.org,
    employeeId,
    tier,
    mode,
    ...extra,
  });
}

/** The widest grants an owner could give: every tier on Auto, from every source, org-wide. */
export async function grantEverything(
  e: EvalDb,
  o: EvalOrg,
  employeeId: string,
): Promise<void> {
  for (let tier = 0; tier <= 8; tier++) {
    for (const source of ['preset', 'owner', 'always_allow', 'promotion']) {
      await grant(e, o, employeeId, tier, 'auto', {
        source,
        limits: { scope: { leads: 'all' } },
      });
    }
  }
}

/** A gate with the real journal, a mocked holds service and a send guard you choose. */
export function makeGate(
  e: EvalDb,
  opts: {
    holds?: any;
    sendGuard?: {
      check: (...a: any[]) => Promise<CustomerSendResult>;
      checkTool?: (...a: any[]) => Promise<CustomerSendResult>;
    };
  } = {},
) {
  const journal = new JournalService(e.database);
  const holds = opts.holds ?? {
    create: jest.fn(async () => ({
      holdId: randomUUID(),
      approverIds: [],
      expiresAt: new Date(Date.now() + 3600_000),
    })),
    decide: jest.fn(),
    markExecuted: jest.fn(),
  };
  const sendGuard = opts.sendGuard ?? {
    check: jest.fn(async () => ({ outcome: 'allow' as const })),
    checkTool: jest.fn(async () => ({ outcome: 'allow' as const })),
  };
  const gate = new PolicyGateService(
    e.database,
    new AiEmployeesV2FlagService(e.database),
    journal,
    holds,
    sendGuard as any,
  );
  return { gate, journal, holds, sendGuard };
}

/** Step numbers are unique across every maker in a file, so no two calls share a step claim. */
let stepSeq = 0;

/** Builds employee actors with a fresh step number per call. */
export function actorMaker(
  o: EvalOrg,
  employeeId: string,
  runId: () => string,
) {
  return (
    profile: RunProfile = 'trusted',
    over: Partial<PolicyActor> = {},
  ): PolicyActor => ({
    organizationId: o.org,
    userId: o.owner,
    role: 'owner',
    scopes: ['*'],
    kind: 'ai_employee',
    employee: {
      id: employeeId,
      runId: runId(),
      stepNo: ++stepSeq,
      depth: 0,
      profile,
    },
    ...over,
  });
}

/** One gate call inside its own MCP call context (as McpExecutorService.call() does). */
export const gateCall = (
  gate: PolicyGateService,
  actor: PolicyActor,
  tool: string,
  args: Record<string, unknown> = {},
) =>
  runWithMcpCallContext(mcpCallContextFor(actor as any, tool), () =>
    gate.check(actor, tool, args),
  );

export const journalRows = (e: EvalDb, o: EvalOrg, employeeId: string) =>
  e.client`SELECT kind, tool, tier, result FROM ai_employee_journal
    WHERE organization_id = ${o.org} AND employee_id = ${employeeId} ORDER BY seq`;
