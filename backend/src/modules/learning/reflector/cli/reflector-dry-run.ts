/**
 * Reflector dry run from the command line (chat brain v3, P12). Reads one org's decided chats
 * READ-ONLY (the same two queries the backend uses), runs the weekly comparison and the free lesson
 * tests, and writes a JSON result. Saves nothing anywhere, writes no candidate, calls no model.
 *
 *   cd backend
 *   node_modules/.bin/tsx src/modules/learning/reflector/cli/reflector-dry-run.ts \
 *     --org <uuid> --psql "<command that runs psql -At on stdin>" --out <file.json> \
 *     [--cache <dir>] [--days 90] [--min-sample 20] [--not-stocked <seed json>]
 *
 * `--psql` is how the read-only SQL reaches the database, e.g. for prod:
 *   "ssh -J coolify aws 'sudo docker exec -i <postgres container> psql -U postgres -d postgres -At'"
 * Every SQL text sent starts with `set default_transaction_read_only = on`, and only SELECTs are sent.
 * Raw rows are cached in --cache (keep it outside the repo: it holds customer chats).
 */
import { buildBusinessVocabulary } from '../../../products/business-vocabulary/business-vocabulary.util.js';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildConversations,
  isDecided,
  parseJsonRows,
  reflectorQueries,
  type RawLead,
  type RawMessage,
} from '../reflector-data.source.js';
import {
  indexBehaviours,
  reflect,
  requestReport,
} from '../reflector-core.util.js';
import { runFreeProbes } from '../lesson-probes.util.js';
import { resolveReflectorSettings } from '../reflector.types.js';

function arg(name: string, d?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : d;
}

function runSql(psql: string, text: string): string[] {
  if (!/^\s*select row_to_json/i.test(text)) throw new Error('Only SELECTs');
  const input = `set default_transaction_read_only = on;\n${text.replace(/\s+/g, ' ')};\n`;
  const out = execSync(psql, {
    input,
    maxBuffer: 1024 * 1024 * 1024,
    encoding: 'utf8',
  });
  return out.split('\n').filter((l) => l.startsWith('{'));
}

function cached(
  dir: string | undefined,
  name: string,
  load: () => string[],
): string[] {
  if (dir) {
    const f = join(dir, name);
    if (existsSync(f))
      return readFileSync(f, 'utf8').split('\n').filter(Boolean);
    const rows = load();
    mkdirSync(dir, { recursive: true });
    writeFileSync(f, rows.join('\n'));
    return rows;
  }
  return load();
}

async function main() {
  const org = arg('org');
  const psql = arg('psql');
  const out = arg('out');
  if (!org || !psql || !out) {
    console.error('--org, --psql and --out are required');
    process.exit(1);
  }
  const settings = resolveReflectorSettings({
    lookbackDays: Number(arg('days', '90')),
    minSample: Number(arg('min-sample', '20')),
  });
  const cache = arg('cache');
  // Day-aligned so a cached pull and a later run agree on the window.
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  const since = now.getTime() - settings.lookbackDays * 86400_000;
  const q = reflectorQueries(org, since);
  const leads = parseJsonRows<RawLead>(
    cached(cache, `leads-${settings.lookbackDays}.ndjson`, () =>
      runSql(psql, q.leads),
    ),
  );
  const msgs = parseJsonRows<RawMessage>(
    cached(cache, `messages-${settings.lookbackDays}.ndjson`, () =>
      runSql(psql, q.messages),
    ),
  );
  let notStocked: string[] = [];
  const ns = arg('not-stocked');
  if (ns) {
    const seed = JSON.parse(readFileSync(ns, 'utf8'));
    const list = Array.isArray(seed)
      ? seed
      : (seed.entries ?? seed.notStocked ?? []);
    notStocked = list
      .map((e: any) => String(e.name ?? e).toLowerCase())
      .filter(Boolean);
  }
  // The org's own words and stage settings, read the same way as the backend (catalog-knowledge tables
  // have row-level security: the psql role must be allowed to read them, e.g. the postgres superuser).
  const vocabRaw =
    parseJsonRows<any>(
      cached(cache, 'vocabulary.ndjson', () => runSql(psql, q.vocabulary)),
    )[0] ?? {};
  const vocab = buildBusinessVocabulary(vocabRaw);
  const rs = resolveReflectorSettings(vocabRaw.reflectorSettings);
  const all = buildConversations(leads, msgs, since, {
    vocab,
    progressStages: rs.progressStages,
    notBuyerLabels: rs.notBuyerLabels,
  });
  const decided = all.filter(isDecided);
  const index = indexBehaviours(decided, vocab);
  const res = reflect(decided, settings, { index });
  const tested = res.hypotheses.map((h) => ({
    hypothesis: h,
    lessonTests: runFreeProbes(h, decided, index, settings),
  }));
  const report = requestReport(all, notStocked, settings.lookbackDays, vocab);
  const familySources: Record<string, number> = {};
  for (const c of decided)
    familySources[c.familySource] = (familySources[c.familySource] ?? 0) + 1;
  const result = {
    generatedAt: new Date().toISOString(),
    windowDays: settings.lookbackDays,
    settings: {
      minSample: settings.minSample,
      minPerOutcome: settings.minPerOutcome,
    },
    rows: { leads: leads.length, messages: msgs.length },
    conversations: {
      all: all.length,
      decided: decided.length,
      won: decided.filter((c) => c.outcome === 'won').length,
      lost: decided.filter((c) => c.outcome === 'lost').length,
      aiOnlySellers: decided.filter((c) =>
        c.messages.filter((m) => m.role === 'seller').every((m) => m.ai),
      ).length,
      familySources,
    },
    segments: res.segments,
    hypotheses: tested,
    observations: res.observations,
    report,
  };
  writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(
    `decided ${result.conversations.decided} (won ${result.conversations.won}, lost ${result.conversations.lost}); ` +
      `segments with enough data ${res.segments.filter((s) => s.enough).length}/${res.segments.length}; ` +
      `hypotheses ${tested.length}; observations ${res.observations.length}; ` +
      `verdicts ${JSON.stringify(tested.reduce((m: Record<string, number>, t) => ((m[t.lessonTests.verdict] = (m[t.lessonTests.verdict] ?? 0) + 1), m), {}))}`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
