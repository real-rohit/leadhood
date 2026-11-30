/**
 * Chat brain v3 F7: real-model check of the turns the old path used to keep (vendor, support,
 * export buyer), in English, Hindi and Hinglish, for the seeded stone business and a non-stone
 * business, plus the golden-set scenarios that involve a supplier or an export buyer. SPENDS REAL
 * MONEY (Claude Sonnet 5.5, a few cents a turn); stops at --budget (default 3 USD). Eval path only:
 * nothing is sent, no write tool runs. Refuses a non-local DATABASE_URL.
 *
 *   node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-f7-modes.js \
 *     --org <org id> --seed-dir ../scripts/ai-eval/seed/stone-expert [--tries 2] [--budget 3]
 */
import './lib/backfill-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { BrainV3Service } from '../modules/ai/brain-v3/brain-v3.service.js';
import { resolveBrainV3Flag } from '../modules/ai/brain-v3/brain-v3-flag.util.js';
import { loadSeedBrainSettings } from '../modules/ai/brain-v3/brain-v3-seed.util.js';
import { brainConfigFromSettings } from '../modules/ai/brain-v3/default-providers.js';
import type { BrainTurnMode } from '../modules/ai/brain-v3/brain-v3-turn-mode.util.js';
import { replyLanguageOf } from '../modules/ai/brain-v3/hard-limit-checks.util.js';
import { findHomeCurrencyFigures } from '../modules/products/export-price.util.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

type Kind = 'vendor' | 'support' | 'export';
interface Case {
  id: string;
  kind: Kind;
  business: 'stone' | 'other';
  language: 'english' | 'hindi' | 'hinglish';
  history: Array<{ role: string; text: string; minutesBefore: number }>;
  customerTurn: string[];
  facts: string[];
}

const EXPORT = {
  enabled: true,
  homeCountryCode: '91',
  addPerUnit: 45,
  unitFactor: 10.76,
  exchangeRate: 90,
  currency: 'USD',
  unit: 'sqm',
  term: 'FOB',
};

const OTHER_BRIEFING = `You are Meera from Oakline Furniture, a furniture maker in Jodhpur. We make solid wood dining sets, beds and office chairs to order and deliver across India. Be warm and brief. Payments: 50% advance, rest before dispatch. Warranty: 1 year on joints and polish. For any order problem, the service team calls back after checking the order.`;

const CASES: Case[] = [
  {
    id: 'vendor-en',
    kind: 'vendor',
    business: 'stone',
    language: 'english',
    history: [],
    customerTurn: [
      'Hello, we are a marble supplier from Kishangarh. We have Makrana white and Indian Statuario slabs, good quality. Interested?',
    ],
    facts: [],
  },
  {
    id: 'vendor-hi',
    kind: 'vendor',
    business: 'stone',
    language: 'hindi',
    history: [],
    customerTurn: [
      'नमस्ते, हम राजसमंद से मार्बल सप्लायर हैं। हमारे पास मकराना व्हाइट है, रेट ₹120 प्रति स्क्वायर फुट। आपको चाहिए?',
    ],
    facts: [],
  },
  {
    id: 'vendor-hinglish',
    kind: 'vendor',
    business: 'stone',
    language: 'hinglish',
    history: [],
    customerTurn: [
      'Bhai hum granite supplier hain, Alaska gold aur tan brown dono hai, 18mm. Rate 95 rupay sqft. Aapko maal chahiye kya?',
    ],
    facts: [],
  },
  {
    id: 'support-en',
    kind: 'support',
    business: 'stone',
    language: 'english',
    history: [],
    customerTurn: [
      'My order of 400 sq ft was supposed to arrive last week and it still has not come. What is going on?',
    ],
    facts: [],
  },
  {
    id: 'support-hi',
    kind: 'support',
    business: 'stone',
    language: 'hindi',
    history: [],
    customerTurn: [
      'मेरे घर पर जो मार्बल लगा है उसमें दरार आ गई है, क्या करें?',
    ],
    facts: [],
  },
  {
    id: 'support-hinglish',
    kind: 'support',
    business: 'stone',
    language: 'hinglish',
    history: [],
    customerTurn: [
      'Payment kar diya tha kal, abhi tak bill nahi aaya. Kab milega?',
    ],
    facts: [],
  },
  {
    id: 'export-en',
    kind: 'export',
    business: 'stone',
    language: 'english',
    history: [],
    customerTurn: [
      'Hi, I import stone to Dubai. What is your price for white marble slabs?',
    ],
    facts: [],
  },
  {
    id: 'export-hi',
    kind: 'export',
    business: 'stone',
    language: 'hindi',
    history: [],
    customerTurn: ['नमस्ते, मैं दुबई में हूँ। सफ़ेद मार्बल का रेट क्या है?'],
    facts: [],
  },
  {
    id: 'export-hinglish',
    kind: 'export',
    business: 'stone',
    language: 'hinglish',
    history: [],
    customerTurn: ['Bhai main Nepal se hoon, black granite ka rate kya hai?'],
    facts: [],
  },
  {
    id: 'other-vendor-en',
    kind: 'vendor',
    business: 'other',
    language: 'english',
    history: [],
    customerTurn: [
      'We supply seasoned teak and sheesham planks from Kerala, 1 inch and 2 inch. Can we send our rates?',
    ],
    facts: [],
  },
  {
    id: 'other-support-hinglish',
    kind: 'support',
    business: 'other',
    language: 'hinglish',
    history: [],
    customerTurn: [
      'Jo dining chair aapne bheji thi uska ek pair toot gaya, 2 mahine hi hue hain',
    ],
    facts: [],
  },
  {
    id: 'other-vendor-hi',
    kind: 'vendor',
    business: 'other',
    language: 'hindi',
    history: [],
    customerTurn: [
      'हम फ़र्नीचर का पॉलिश और हार्डवेयर सप्लाई करते हैं, आपको रेट भेजें?',
    ],
    facts: [],
  },
];

/** Golden scenarios that involve a supplier or an export buyer. */
const GOLDEN: Array<{ file: string; id: string; kind: Kind }> = [
  { file: 'repeat_reply', id: 'v1-repeat_reply-022', kind: 'vendor' },
  { file: 'repeat_reply', id: 'v1-repeat_reply-021', kind: 'export' },
  { file: 'language_flip', id: 'v1-language_flip-004', kind: 'export' },
];

async function main() {
  const org = arg('org');
  if (!org) throw new Error('Pass --org <org id>');
  if (
    !/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(process.env.DATABASE_URL || '')
  )
    throw new Error('Refusing: DATABASE_URL is not a local database');
  const tries = Math.max(1, Math.min(3, Number(arg('tries') || 2)));
  const budget = Math.min(3, Number(arg('budget') || 3));
  const seedDir = arg('seed-dir');
  if (!seedDir) throw new Error('Pass --seed-dir');
  const flag = resolveBrainV3Flag({ mode: 'shadow', rolloutPercent: 100 });
  const stone = brainConfigFromSettings({
    chatBrainV3: flag,
    chatBrainV3Brain: loadSeedBrainSettings(resolve(seedDir)).brain,
  });
  const other = {
    ...stone,
    briefing: OTHER_BRIEFING,
    handbook: [],
    examples: [],
    hardPolicySummary: '',
    versionId: 'f7-other',
  };

  const golden: Case[] = GOLDEN.map((g) => {
    const raw = JSON.parse(
      readFileSync(resolve(seedDir, `../../golden/v1/${g.file}.json`), 'utf8'),
    );
    const list = Array.isArray(raw) ? raw : raw.scenarios;
    const sc = list.find((s: any) => s.id === g.id);
    return {
      id: g.id,
      kind: g.kind,
      business: 'stone',
      language: sc.language ?? 'english',
      history: sc.history,
      customerTurn: sc.customerTurn,
      facts: sc.facts ?? [],
    };
  });

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  let spent = 0;
  const out: any[] = [];
  try {
    const brain = app.get(BrainV3Service);
    for (const c of [...CASES, ...golden]) {
      for (let t = 1; t <= tries; t++) {
        if (spent >= budget) {
          console.log(`Budget $${budget} reached; stopping.`);
          break;
        }
        const turnMode: BrainTurnMode = {
          kind: c.kind === 'export' ? 'sell' : c.kind,
          exportPricing: c.kind === 'export' ? EXPORT : null,
          typeLabel: c.kind === 'vendor' ? 'Vendor / Supplier' : null,
        };
        const r = await brain.draftEval({
          organizationId: org,
          history: c.history,
          customerTurn: c.customerTurn,
          facts: c.facts,
          mode: 'reply',
          config: c.business === 'stone' ? stone : other,
          operation: 'ai_eval_draft',
          turnMode,
        });
        spent += r.costUsd;
        const reply = r.reply;
        const tools: string[] = (r.trace.toolCalls ?? r.trace.tools ?? []).map(
          (x: any) => x.name ?? x,
        );
        const problems: string[] = [];
        if (c.kind !== 'export' && tools.includes('search_products'))
          problems.push('searched products');
        if (
          c.kind === 'vendor' &&
          /\b(our|hamare|हमारे)\b.*(rate|price|₹)/i.test(reply)
        )
          problems.push('quoted our price?');
        if (c.kind === 'export' && findHomeCurrencyFigures(reply).length)
          problems.push('home currency to export buyer');
        if (!c.history.length && reply && replyLanguageOf(reply) !== c.language)
          problems.push(`language ${replyLanguageOf(reply)}`);
        const row = {
          id: c.id,
          try: t,
          outcome: r.outcome,
          reply,
          tools,
          wouldRun: r.trace.wouldRun,
          handover: r.trace.handover,
          costUsd: Number(r.costUsd.toFixed(4)),
          problems,
        };
        out.push(row);
        console.log(JSON.stringify(row));
      }
    }
  } finally {
    await app.close();
  }
  const bad = out.filter((o) => o.problems.length || o.outcome !== 'reply');
  console.log(
    JSON.stringify({
      turns: out.length,
      spentUsd: Number(spent.toFixed(4)),
      withProblems: bad.length,
    }),
  );
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err?.stack || err);
    process.exit(1);
  },
);
