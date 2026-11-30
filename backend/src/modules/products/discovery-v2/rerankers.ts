/**
 * Discovery engine v2 (D3): rerankers. One interface, three implementations to compare on the
 * discovery test set (D6):
 *  - gemini_decision: Google's gemini-decision-1 (Decisions API). No text, one call answers a
 *    choice question per lot (fits / fits except one / does not fit) with probabilities.
 *  - claude: the reply-tier Claude model with a strict tool for the verdicts.
 *  - rules: no model; verdicts from the truth-card facts only.
 * Every model verdict passes guardVerdict: a model can never call a lot "fits" when its card shows
 * a must-have not met.
 */
import type { AttrDef } from '../truth-card/truth-card.types.js';
import type {
  Candidate,
  LotVerdict,
  Requirement,
  RerankInput,
  RerankOutput,
  Reranker,
  VerdictKind,
} from './discovery-v2.types.js';
import { guardVerdict, rulesVerdict } from './lot-match.util.js';

export const GEMINI_DECISION_MODEL = 'gemini-decision-1';
export const GEMINI_DECISION_URL =
  'https://generativelanguage.googleapis.com/v1beta/decisions';
/** USD per million input tokens (Decisions API, Nov 2026); no output charge. */
export const GEMINI_DECISION_USD_PER_M = 0.1;
/** Rough Claude prices per million tokens (input, output) for the trace; the usage log has the real cost. */
const CLAUDE_USD: Array<[RegExp, number, number]> = [
  [/haiku/, 1, 5],
  [/sonnet/, 3, 15],
  [/opus/, 5, 25],
];

const shortId = (i: number) => `L${i + 1}`;

/** One plain line per lot: name, category, every recorded attribute, price, stock. */
export function lotLine(lot: Candidate, defs: AttrDef[]): string {
  const label = (k: string) =>
    defs.find((d) => d.key === k)?.label || k.replace(/_/g, ' ');
  const unit = (k: string) => defs.find((d) => d.key === k)?.unit || '';
  const parts: string[] = [lot.name];
  if (lot.categoryName) parts.push(`category ${lot.categoryName}`);
  for (const [k, v] of Object.entries(lot.facets || {})) {
    if (k === 'price_on_request' || typeof v === 'boolean') continue;
    parts.push(
      `${label(k).toLowerCase()} ${Array.isArray(v) ? v.join('/') : v}`,
    );
  }
  for (const [k, v] of Object.entries(lot.measures || {})) {
    if (k === 'price') continue;
    parts.push(`${label(k).toLowerCase()} ${v}${unit(k) ? ` ${unit(k)}` : ''}`);
  }
  parts.push(
    lot.priceAmount !== null
      ? `price ${lot.priceAmount}`
      : lot.priceOnRequest
        ? 'price on request'
        : 'price not recorded',
  );
  if (lot.inStock === false) parts.push('out of stock');
  if (!lot.hasCard)
    parts.push('(no fact card: only the name and category are known)');
  return parts.join(' | ');
}

function requirementBlock(req: Requirement): string {
  const lines = req.constraints.map(
    (c) => `${c.id}. ${req.summary[req.constraints.indexOf(c)]}`,
  );
  return [
    `Customer asked: "${req.askedFor || req.searchText}"`,
    'Requirement:',
    ...(lines.length ? lines : ['(no specific requirement)']),
  ].join('\n');
}

export class RulesReranker implements Reranker {
  readonly id = 'rules' as const;
  async rerank(input: RerankInput): Promise<RerankOutput> {
    const t0 = Date.now();
    return {
      verdicts: input.candidates.map((c) => rulesVerdict(c, input.requirement)),
      model: 'rules',
      costUsd: 0,
      latencyMs: Date.now() - t0,
    };
  }
}

type GeminiDeps = {
  apiKey: (organizationId: string) => Promise<string | null>;
  logUsage: (
    organizationId: string,
    u: { costUsd: number; latencyMs: number; inputTokens: number },
  ) => Promise<void>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export class GeminiDecisionReranker implements Reranker {
  readonly id = 'gemini_decision' as const;
  constructor(private readonly deps: GeminiDeps) {}

  buildRequest(input: RerankInput) {
    const musts = input.requirement.constraints.filter(
      (c) => c.level === 'must',
    );
    const questions: Record<string, unknown> = {};
    input.candidates.forEach((_c, i) => {
      const id = shortId(i);
      questions[id] = {
        type: 'choice',
        instructions: `How well does lot ${id} meet the customer's requirement? Judge only from the lot's recorded facts and name. A must-have that is not recorded for the lot is not met. Lot ${id}: ${input.lotLines[i]}`,
        criteria: {
          fits: 'Meets every must-have requirement.',
          fits_except:
            'Meets every must-have except exactly one (or one is not recorded).',
          no_fit:
            'Misses two or more must-haves, or is a different product from what the customer named.',
        },
      };
      if (musts.length)
        questions[`${id}_miss`] = {
          type: 'choice',
          instructions: `Which must-have does lot ${id} miss? Lot ${id}: ${input.lotLines[i]}`,
          criteria: Object.fromEntries([
            ...musts.map((c) => [
              c.id,
              input.requirement.summary[
                input.requirement.constraints.indexOf(c)
              ],
            ]),
            ['none', 'It misses none.'],
          ]),
        };
    });
    return {
      model: GEMINI_DECISION_MODEL,
      input: requirementBlock(input.requirement),
      questions,
    };
  }

  async rerank(input: RerankInput): Promise<RerankOutput> {
    const t0 = Date.now();
    const fallback = (why: string): RerankOutput => ({
      verdicts: input.candidates.map((c) => rulesVerdict(c, input.requirement)),
      model: GEMINI_DECISION_MODEL,
      costUsd: 0,
      latencyMs: Date.now() - t0,
      fellBack: why,
    });
    if (!input.candidates.length)
      return {
        verdicts: [],
        model: GEMINI_DECISION_MODEL,
        costUsd: 0,
        latencyMs: 0,
      };
    const key = await this.deps.apiKey(input.organizationId);
    if (!key) return fallback('no Gemini key');
    const body = this.buildRequest(input);
    let json: any;
    try {
      const res = await (this.deps.fetchImpl ?? fetch)(GEMINI_DECISION_URL, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.deps.timeoutMs ?? 15_000),
      });
      json = await res.json().catch(() => ({}));
      if (!res.ok) return fallback(`HTTP ${res.status}`);
    } catch (e: any) {
      return fallback(
        String(e?.name === 'TimeoutError' ? 'timeout' : e?.message || e).slice(
          0,
          80,
        ),
      );
    }
    const latencyMs = Date.now() - t0;
    const usage = json?.usage || json?.usageMetadata || {};
    const inputTokens =
      Number(
        usage.inputTokens ??
          usage.input_tokens ??
          usage.promptTokenCount ??
          usage.totalTokens ??
          0,
      ) || Math.ceil(JSON.stringify(body).length / 4);
    const costUsd = (inputTokens * GEMINI_DECISION_USD_PER_M) / 1e6;
    await this.deps
      .logUsage(input.organizationId, { costUsd, latencyMs, inputTokens })
      .catch(() => undefined);
    const answers = json?.answers || {};
    const verdicts = input.candidates.map((c, i): LotVerdict => {
      const a = answers[shortId(i)];
      const choice = String(a?.choice || '') as VerdictKind;
      if (!['fits', 'fits_except', 'no_fit'].includes(choice))
        return rulesVerdict(c, input.requirement);
      const p = Number(a?.probabilities?.[choice]);
      const confidence =
        Number.isFinite(p) && p > 0 ? p : Number(a?.confidence) || 0.5;
      const miss = answers[`${shortId(i)}_miss`]?.choice;
      const v: LotVerdict = {
        productId: c.productId,
        verdict: choice,
        confidence: Math.max(0, Math.min(1, confidence)),
        unmetConstraintId:
          choice === 'fits'
            ? null
            : miss && miss !== 'none'
              ? String(miss)
              : null,
        difference: null,
      };
      return guardVerdict(c, input.requirement, v);
    });
    return { verdicts, model: GEMINI_DECISION_MODEL, costUsd, latencyMs };
  }
}

type ClaudeDeps = {
  call: (
    organizationId: string,
    body: Record<string, any>,
  ) => Promise<{
    data: any;
    usage?: { promptTokens?: number; completionTokens?: number };
  }>;
  model: string;
};

const VERDICT_TOOL = {
  name: 'record_verdicts',
  strict: true,
  description: 'Record one verdict per lot.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['verdicts'],
    properties: {
      verdicts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['lot', 'verdict', 'unmet', 'difference', 'confidence'],
          properties: {
            lot: { type: 'string', description: 'Lot id, e.g. L1' },
            verdict: {
              type: 'string',
              enum: ['fits', 'fits_except', 'no_fit'],
            },
            unmet: {
              type: 'string',
              description:
                'Id of the must-have not met (e.g. c2), or "" when none',
            },
            difference: {
              type: 'string',
              description:
                'fits_except: the one difference in a few plain English words; else ""',
            },
            confidence: { type: 'number', description: '0 to 1' },
          },
        },
      },
    },
  },
};

export class ClaudeReranker implements Reranker {
  readonly id = 'claude' as const;
  constructor(private readonly deps: ClaudeDeps) {}

  buildBody(input: RerankInput) {
    const lots = input.candidates
      .map((_c, i) => `${shortId(i)}: ${input.lotLines[i]}`)
      .join('\n');
    return {
      model: this.deps.model,
      max_tokens: 1800,
      system:
        'You check product lots against a customer requirement for a sales assistant. Judge only from the facts given for each lot and its name. ' +
        '"fits" = every must-have is met. "fits_except" = all must-haves met except exactly one (a must-have that is not recorded for the lot counts as that one). ' +
        '"no_fit" = two or more must-haves missed, or the lot is a different product from the one the customer named. Nice-to-haves never decide the verdict. ' +
        'Confidence is how sure you are of the verdict (0 to 1). Never guess facts that are not written. Answer only by calling record_verdicts once, with every lot.',
      messages: [
        {
          role: 'user',
          content: `${requirementBlock(input.requirement)}\n\nLots:\n${lots}\n\nRecord a verdict for every lot.`,
        },
      ],
      tools: [VERDICT_TOOL],
      // Forced tool choice is refused by the reply-tier models: auto + a strict tool + the instruction.
      tool_choice: { type: 'auto' },
    };
  }

  async rerank(input: RerankInput): Promise<RerankOutput> {
    const t0 = Date.now();
    if (!input.candidates.length)
      return { verdicts: [], model: this.deps.model, costUsd: 0, latencyMs: 0 };
    let data: any;
    let usage: { promptTokens?: number; completionTokens?: number } | undefined;
    try {
      ({ data, usage } = await this.deps.call(
        input.organizationId,
        this.buildBody(input),
      ));
    } catch (e: any) {
      return {
        verdicts: input.candidates.map((c) =>
          rulesVerdict(c, input.requirement),
        ),
        model: this.deps.model,
        costUsd: 0,
        latencyMs: Date.now() - t0,
        fellBack: String(e?.message || e).slice(0, 80),
      };
    }
    const block = (data?.content || []).find(
      (b: any) => b?.type === 'tool_use',
    );
    const list: any[] = Array.isArray(block?.input?.verdicts)
      ? block.input.verdicts
      : [];
    const byLot = new Map(list.map((v) => [String(v?.lot || ''), v]));
    const price =
      CLAUDE_USD.find(([re]) => re.test(this.deps.model)) ?? CLAUDE_USD[1];
    const costUsd =
      ((usage?.promptTokens || 0) * price[1] +
        (usage?.completionTokens || 0) * price[2]) /
      1e6;
    const verdicts = input.candidates.map((c, i): LotVerdict => {
      const v = byLot.get(shortId(i));
      const kind = String(v?.verdict || '') as VerdictKind;
      if (!['fits', 'fits_except', 'no_fit'].includes(kind))
        return rulesVerdict(c, input.requirement);
      return guardVerdict(c, input.requirement, {
        productId: c.productId,
        verdict: kind,
        confidence: Math.max(0, Math.min(1, Number(v.confidence) || 0.5)),
        unmetConstraintId: v.unmet ? String(v.unmet) : null,
        difference:
          kind === 'fits_except' && v.difference
            ? String(v.difference).slice(0, 160)
            : null,
      });
    });
    return {
      verdicts,
      model: this.deps.model,
      costUsd,
      latencyMs: Date.now() - t0,
    };
  }
}
