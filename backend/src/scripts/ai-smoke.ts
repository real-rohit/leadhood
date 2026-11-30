/**
 * AI reply smoke suite (R10, docs/ai-smoke.md).
 *
 * Replays the fixed customer conversations in `data/ai-smoke-conversations.json` through the
 * real reply engine of a LOCAL backend that runs with the deterministic fake provider, reads
 * every bot reply back from the local database, runs the pure checks in `ai-smoke.checks.ts`
 * and prints a diff against the previous run (`backend/.ai-smoke/last-run.json`).
 *
 *   # backend started with: AI_FAKE_PROVIDER=true DISABLE_BACKGROUND_WORKERS=true SANDBOX_MESSAGE_WORKERS=true
 *   node --env-file=backend/.env scripts/dev/local-login.mjs
 *   cd backend && npm run smoke:ai
 *
 * Env: API_URL (default http://localhost:4000/api), DATABASE_URL (local only), SMOKE_TURN_TIMEOUT_MS
 * (default 60000), SMOKE_ONLY=<conversation id> to run one. Exit code 1 when a check fails.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import postgres from 'postgres';
import {
  checkTurn,
  diffRuns,
  runPassed,
  type SmokeConversationResult,
  type SmokeRun,
  type SmokeTurnResult,
} from './ai-smoke.checks.js';

type Fixture = {
  id: string;
  name: string;
  script: 'hinglish' | 'hindi' | 'english';
  turns: string[];
};

const here = __dirname;

const API_URL = (process.env.API_URL || 'http://localhost:4000/api').replace(
  /\/$/,
  '',
);
const TURN_TIMEOUT_MS = Number(process.env.SMOKE_TURN_TIMEOUT_MS || 60_000);
const POLL_MS = 1500;
const PHONE_BASE = 919100000000;
const LAST_RUN_PATH = resolve(here, '../../.ai-smoke/last-run.json');
const TOKENS_PATH = resolve(here, '../../../scripts/dev/.local-tokens.json');

const dbUrl = process.env.DATABASE_URL || '';
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(dbUrl)) {
  throw new Error(
    'DATABASE_URL is not a local database - the smoke suite never runs against prod',
  );
}
if (!existsSync(TOKENS_PATH)) {
  throw new Error(
    `No ${TOKENS_PATH}; run: node --env-file=backend/.env scripts/dev/local-login.mjs`,
  );
}
const tokens = JSON.parse(readFileSync(TOKENS_PATH, 'utf8')) as {
  org: string;
  accounts: { key: string; token: string }[];
};
const owner = tokens.accounts.find((a) => a.key === 'owner');
if (!owner) throw new Error('No owner token in .local-tokens.json');

const headers = {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${owner.token}`,
  'x-organization-id': tokens.org,
};
const sql = postgres(dbUrl, { max: 1 });

async function api<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok)
    throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function fakeProviderIsOn(): Promise<void> {
  const rows = await sql`
    select count(*)::int as n from ai_usage_logs
    where organization_id = ${tokens.org} and model = 'fake-deterministic' and created_at > now() - interval '1 day'`;
  if (rows[0].n === 0) {
    console.warn(
      'warning: no fake-deterministic usage rows in the last day. Is the backend running with AI_FAKE_PROVIDER=true? Continuing.',
    );
  }
}

type BotRow = {
  id: string;
  content: string;
  sender_type: string;
  metadata: any;
  created_at: Date;
};

async function waitForReply(
  conversationId: string,
  afterIso: string,
): Promise<BotRow | null> {
  const deadline = Date.now() + TURN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const rows = (await sql`
      select id, content, sender_type, metadata, created_at from messages
      where conversation_id = ${conversationId} and sender_type <> 'customer'
        and created_at > ${afterIso}::timestamptz
      order by created_at asc limit 1`) as unknown as BotRow[];
    if (rows.length) {
      // Give the engine a moment to attach the trace to the same row.
      await sleep(500);
      const [fresh] =
        (await sql`select id, content, sender_type, metadata, created_at from messages where id = ${rows[0].id}`) as unknown as BotRow[];
      return fresh || rows[0];
    }
    await sleep(POLL_MS);
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runConversation(
  fixture: Fixture,
  index: number,
): Promise<SmokeConversationResult> {
  const phone = String(PHONE_BASE + index);
  await api('POST', '/playground/session/reset', { phone });
  const started = await api<{ conversationId: string }>(
    'POST',
    '/playground/session/start',
    { phone },
  );
  const conversationId = started.conversationId;
  const turns: SmokeTurnResult[] = [];

  for (const customerText of fixture.turns) {
    const sentAt = new Date().toISOString();
    await api('POST', '/playground/message', { phone, text: customerText });
    const bot = await waitForReply(conversationId, sentAt);
    const toolsCalled: string[] = Array.isArray(
      bot?.metadata?.decisionTrace?.toolsCalled,
    )
      ? bot.metadata.decisionTrace.toolsCalled
      : [];
    const reply = bot?.content ?? null;
    turns.push({
      customerText,
      reply,
      toolsCalled,
      checks: checkTurn({
        customerText,
        script: fixture.script,
        reply,
        toolsCalled,
      }),
    });
  }
  return { id: fixture.id, name: fixture.name, turns };
}

function loadPreviousRun(): SmokeRun | null {
  try {
    return existsSync(LAST_RUN_PATH)
      ? (JSON.parse(readFileSync(LAST_RUN_PATH, 'utf8')) as SmokeRun)
      : null;
  } catch {
    return null;
  }
}

async function main(): Promise<number> {
  const fixtures = JSON.parse(
    readFileSync(resolve(here, 'data/ai-smoke-conversations.json'), 'utf8'),
  ) as Fixture[];
  const only = process.env.SMOKE_ONLY;
  const selected = only ? fixtures.filter((f) => f.id === only) : fixtures;
  if (!selected.length)
    throw new Error(`No fixture matches SMOKE_ONLY=${only}`);

  await fakeProviderIsOn();
  const run: SmokeRun = { ranAt: new Date().toISOString(), conversations: [] };
  for (const [i, fixture] of selected.entries()) {
    process.stdout.write(`\n== ${fixture.id} (${fixture.name})\n`);
    const result = await runConversation(
      fixture,
      fixtures.indexOf(fixture) + 1,
    );
    run.conversations.push(result);
    result.turns.forEach((t, n) => {
      const bad = t.checks.filter((c) => !c.ok);
      const mark = bad.length ? 'FAIL' : 'ok  ';
      process.stdout.write(`  ${mark} t${n + 1} customer: ${t.customerText}\n`);
      process.stdout.write(
        `          bot: ${(t.reply || '<no reply>').replace(/\s+/g, ' ').slice(0, 160)}\n`,
      );
      if (t.toolsCalled.length)
        process.stdout.write(`          tools: ${t.toolsCalled.join(', ')}\n`);
      for (const c of bad)
        process.stdout.write(`          x ${c.name}: ${c.detail || ''}\n`);
    });
    void i;
  }

  const previous = loadPreviousRun();
  const diff = diffRuns(previous, run);
  process.stdout.write(
    `\n== diff vs last run (${previous?.ranAt || 'none'})\n`,
  );
  if (!diff.length) process.stdout.write('  no changes\n');
  for (const d of diff)
    process.stdout.write(`  ${d.conversation} t${d.turn}: ${d.change}\n`);

  if (!only) {
    mkdirSync(dirname(LAST_RUN_PATH), { recursive: true });
    writeFileSync(LAST_RUN_PATH, JSON.stringify(run, null, 2));
  }

  const total = run.conversations.reduce((n, c) => n + c.turns.length, 0);
  const failed = run.conversations.reduce(
    (n, c) => n + c.turns.filter((t) => t.checks.some((k) => !k.ok)).length,
    0,
  );
  process.stdout.write(`\n${total - failed}/${total} turns passed\n`);
  return runPassed(run) ? 0 : 1;
}

main()
  .then(async (code) => {
    await sql.end();
    process.exit(code);
  })
  .catch(async (err) => {
    console.error(err);
    await sql.end().catch(() => undefined);
    process.exit(2);
  });
