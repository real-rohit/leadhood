/**
 * P14 lost-reason backfill PROPOSAL (dry run only: it writes a report, never the database).
 *
 * Input: a JSONL export of an org's lost leads, one object per line:
 *   { id, stage, note (last stage_change description), marker (customer_data.NO_RESPONSE_FOLLOWUP_CAP),
 *     call (last call notes), notes (last lead notes), chat (last 6 messages "SENDER: text") }
 * (the SQL is in docs/ai/lost-reasons-dry-run-stone-expert.md; run it read-only).
 *
 *   cd backend
 *   node --env-file=<main checkout>/backend/.env node_modules/.bin/tsx \
 *     src/modules/followups/context-v3/cli/lost-reasons-backfill.ts --in <export.jsonl> --out <report.md> \
 *     [--sample 150] [--budget 1]
 *
 * Order: system markers (opted out, follow-up cap with no reply, window closed with no phone, vendor stage),
 * then the code reader on staff text (call notes, lead notes, stage note), then on the customer's own
 * messages; only what is still unclear goes to the model, and only a random sample of it (to estimate the
 * split; the real backfill would classify them all). The report holds counts and percentages only: no
 * names, phones or message text.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { ClaudeProvider } from '../../../ai/providers/claude.provider.js';
import {
  LOST_REASON_LABEL,
  LOST_REASON_MODEL_HINT,
  LOST_REASONS,
  type LostReasonCode,
} from '../contracts.js';
import {
  isLostReason,
  LOST_REASON_SCHEMA,
  LOST_REASON_SYSTEM,
  lostReasonFromText,
  lostReasonPrompt,
} from '../lost-reasons.util.js';
import { claudeCostUsd } from '../followups-v3-db.util.js';

type Row = {
  id: string;
  stage: string;
  note: string | null;
  marker: string | null;
  call: string | null;
  notes: string | null;
  chat: string | null;
};
type Out = {
  reason: LostReasonCode | 'unclear';
  by: string;
  confidence: 'high' | 'medium' | 'low';
};

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

/** System-written facts that decide the reason without reading people's text. */
export function systemReason(r: Row): Out | null {
  const note = String(r.note || '').toLowerCase();
  if (/opted out \(stop\)/.test(note))
    return {
      reason: 'other',
      by: 'system: opted out (never win back)',
      confidence: 'high',
    };
  if (/vendor/.test(String(r.stage || '').toLowerCase()))
    return {
      reason: 'just_browsing',
      by: 'system: vendor / supplier stage',
      confidence: 'high',
    };
  if (
    /no phone number and the instagram\/messenger 24h window closed/.test(note)
  )
    return {
      reason: 'no_response',
      by: 'system: window closed, no phone',
      confidence: 'high',
    };
  if (r.marker)
    return {
      reason: 'no_response',
      by: 'system: follow-up cap with no reply',
      confidence: 'high',
    };
  return null;
}

export function codeReason(r: Row): Out | null {
  const staff = [
    r.call,
    r.notes,
    /stage updated to|lead created automatically/i.test(String(r.note || ''))
      ? ''
      : r.note,
  ]
    .filter(Boolean)
    .join('\n');
  const s = lostReasonFromText(staff);
  if (s?.sure)
    return { reason: s.code, by: 'code: staff notes', confidence: 'high' };
  const customer = String(r.chat || '')
    .split('\n')
    .filter((l) => l.startsWith('CUSTOMER:'))
    .join('\n');
  const c = lostReasonFromText(customer);
  if (c?.sure && c.code !== 'no_response')
    return {
      reason: c.code,
      by: 'code: customer messages',
      confidence: 'medium',
    };
  // Customer never wrote back after our last message: no response.
  const lines = String(r.chat || '')
    .split('\n')
    .filter(Boolean);
  if (lines.length && !lines.some((l) => l.startsWith('CUSTOMER:')))
    return {
      reason: 'no_response',
      by: 'code: customer never wrote',
      confidence: 'medium',
    };
  return null;
}

function shuffle<T>(a: T[], seed = 7): T[] {
  const out = [...a];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const pct = (n: number, d: number) =>
  d ? `${((n / d) * 100).toFixed(1)}%` : '0%';

async function main() {
  const file = arg('in');
  const outPath = arg('out');
  if (!file || !outPath)
    throw new Error('--in <export.jsonl> and --out <report.md> are required');
  const sample = Math.max(0, Math.min(500, Number(arg('sample') || 150)));
  const budget = Math.min(3, Number(arg('budget') || 1));
  const rows: Row[] = readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l));

  const results = new Map<string, Out>();
  for (const r of rows) {
    const o = systemReason(r) || codeReason(r);
    if (o) results.set(r.id, o);
  }
  const unclear = rows.filter((r) => !results.has(r.id));
  const picked = shuffle(unclear).slice(0, sample);
  const model = LOST_REASON_MODEL_HINT;
  const provider = sample
    ? new ClaudeProvider({ apiKey: process.env.ANTHROPIC_API_KEY || '', model })
    : null;
  const modelOut: Out[] = [];
  let spent = 0;
  let errors = 0;
  for (const r of picked) {
    if (spent >= budget) break;
    try {
      const res = await provider!.generateStructured<{
        reason: string;
        confidence: string;
      }>(
        lostReasonPrompt({
          staffNote: [r.note, r.notes].filter(Boolean).join('\n'),
          chat: r.chat || '',
          callNotes: r.call,
        }),
        LOST_REASON_SCHEMA as any,
        LOST_REASON_SYSTEM,
      );
      spent += claudeCostUsd(model, {
        inputTokens: res.usage?.promptTokens,
        outputTokens: res.usage?.completionTokens,
      });
      const reason = isLostReason(res.data?.reason) ? res.data.reason : 'other';
      const confidence = (['high', 'medium', 'low'] as const).includes(
        res.data?.confidence as any,
      )
        ? (res.data.confidence as Out['confidence'])
        : 'low';
      modelOut.push({ reason, by: 'model (sample)', confidence });
    } catch {
      errors++;
    }
  }

  const byCode = new Map<string, number>();
  const bySource = new Map<string, number>();
  for (const o of results.values()) {
    byCode.set(o.reason, (byCode.get(o.reason) || 0) + 1);
    bySource.set(o.by, (bySource.get(o.by) || 0) + 1);
  }
  const modelSplit = new Map<string, number>();
  const modelConf = { high: 0, medium: 0, low: 0 };
  for (const o of modelOut) {
    modelSplit.set(o.reason, (modelSplit.get(o.reason) || 0) + 1);
    modelConf[o.confidence]++;
  }
  // Projected: decided rows + unclear rows spread like the model sample.
  const projected = new Map<string, number>(byCode);
  for (const [k, v] of modelSplit)
    projected.set(
      k,
      (projected.get(k) || 0) +
        (v / Math.max(1, modelOut.length)) * unclear.length,
    );
  const winbackable = [
    'price_too_high',
    'not_stocked',
    'shade_or_design',
    'freight_or_distance',
  ];
  const fullRunUsd = modelOut.length
    ? (spent / modelOut.length) * unclear.length
    : 0;

  const lines: string[] = [];
  lines.push(
    `Total lost leads in the export: **${rows.length}**. Decided without a model: **${results.size}** (${pct(results.size, rows.length)}). Unclear: **${unclear.length}**; a random **${modelOut.length}** of them were read by ${model} to estimate their split (${errors} calls failed). Model spend: USD ${spent.toFixed(3)}; classifying every unclear lead would cost about USD ${fullRunUsd.toFixed(2)}.`,
  );
  lines.push('');
  lines.push('### How the decided ones were decided');
  lines.push('');
  lines.push('| Source | Leads | Share |');
  lines.push('|---|---:|---:|');
  for (const [k, v] of [...bySource.entries()].sort((a, b) => b[1] - a[1]))
    lines.push(`| ${k} | ${v} | ${pct(v, rows.length)} |`);
  lines.push('');
  lines.push('### Proposed reasons');
  lines.push('');
  lines.push(
    '| Reason | Decided by code / system | Model sample (of unclear) | Projected over all lost leads |',
  );
  lines.push('|---|---:|---:|---:|');
  for (const code of LOST_REASONS) {
    const d = byCode.get(code) || 0;
    const m = modelSplit.get(code) || 0;
    const p = projected.get(code) || 0;
    if (!d && !m) continue;
    lines.push(
      `| ${LOST_REASON_LABEL[code]}${winbackable.includes(code) ? ' (win-back can use)' : ''} | ${d} | ${m} (${pct(m, modelOut.length)}) | ~${Math.round(p)} (${pct(p, rows.length)}) |`,
    );
  }
  lines.push('');
  lines.push(
    `Model confidence on the sample: high ${modelConf.high}, medium ${modelConf.medium}, low ${modelConf.low}.`,
  );
  const wb = winbackable.reduce((n, c) => n + (projected.get(c) || 0), 0);
  lines.push('');
  lines.push(
    `Leads a later change could win back (price, not stocked, shade, freight): about **${Math.round(wb)}** (${pct(wb, rows.length)}).`,
  );
  writeFileSync(outPath, `${lines.join('\n')}\n`);
  console.log(
    JSON.stringify({
      rows: rows.length,
      decided: results.size,
      unclear: unclear.length,
      sampled: modelOut.length,
      spentUsd: Number(spent.toFixed(4)),
      fullRunUsd: Number(fullRunUsd.toFixed(2)),
    }),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
