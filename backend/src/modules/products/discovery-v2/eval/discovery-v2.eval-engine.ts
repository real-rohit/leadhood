/**
 * Discovery engine v2 on the discovery test set (D6): three engines (one per reranker) registered
 * with D6's DiscoveryEngineRegistry on start, scored like today's engine
 * (`--engine v2-gemini | v2-claude | v2-rules`, web page or MCP).
 */
import { Logger } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { DiscoveryEngineRegistry } from '../../../ai-eval/discovery/discovery-engine.registry.js';
import type {
  DiscoveryCase,
  DiscoveryEngine,
  EngineOutput,
} from '../../../ai-eval/discovery/discovery-eval.types.js';
import type { DiscoveryV2Service } from '../discovery-v2.service.js';
import type {
  AnswerType,
  DiscoveryV2Input,
  DiscoveryV2Result,
  RerankerId,
} from '../discovery-v2.types.js';

type EvalCase = DiscoveryCase;
type EvalOutput = EngineOutput;

/** The case photo, the way today's engine gets it (local runs serve the cached photos over AI_EVAL_MEDIA_URL). */
function photoRef(
  c: EvalCase,
): NonNullable<DiscoveryV2Input['customerImages']> {
  const p = c.request.photo;
  if (!p?.storageKey) return [];
  const mimeType = p.mimeType || 'image/jpeg';
  const base = process.env.AI_EVAL_MEDIA_URL;
  if (base)
    return [
      {
        url: `${base.replace(/\/$/, '')}/${p.storageKey.replace(/[^\w.-]+/g, '_')}`,
        mimeType,
      },
    ];
  return [{ storageKey: p.storageKey, mimeType }];
}

/** Answer type → the test set's answer: exact = match; one stated difference or a labelled substitute = partial; else none. */
export function evalAnswer(
  r: Pick<DiscoveryV2Result, 'answerType' | 'lots'>,
): EvalOutput['answer'] {
  const a: AnswerType = r.answerType;
  if (a === 'exact_match') return 'match';
  if (a === 'fits_with_difference') return 'partial';
  if (a === 'not_stocked') return r.lots.length ? 'partial' : 'none';
  return 'none';
}

/** A test case → the engine's input (search arguments as today's brain passed them, the chat, the request as the latest line). */
export function evalInput(
  organizationId: string,
  c: EvalCase,
  reranker: RerankerId,
): DiscoveryV2Input {
  const a = c.searchArgs || { query: '' };
  const requestText = c.request.voiceTranscript || c.request.text || '';
  const price =
    a.price && (a.price.maxPrice || a.price.minPrice || a.price.cheapest)
      ? {
          ...(a.price.maxPrice ? { maxPrice: Number(a.price.maxPrice) } : {}),
          ...(a.price.minPrice ? { minPrice: Number(a.price.minPrice) } : {}),
          ...(a.price.cheapest ? { cheapest: true } : {}),
        }
      : null;
  return {
    organizationId,
    // As today's brain passed it (often empty): the request itself is the latest chat line below.
    query: String(a.query || '').slice(0, 300),
    category: String(a.category || '').slice(0, 120),
    color: String(a.color || '').slice(0, 60),
    memoryHints: (a.memoryHints || []).map(String).slice(0, 6),
    exclude: (a.exclude || []).map(String).slice(0, 20),
    price,
    conversation: [
      ...(c.context || [])
        .filter((l) => l && typeof l.text === 'string')
        .map((l) => ({ who: l.who, text: l.text })),
      ...(requestText ? [{ who: 'customer' as const, text: requestText }] : []),
    ],
    // Photos: D4 is not in yet; the engine reads the old photo matcher through D4's interface.
    customerImages: photoRef(c),
    reranker,
    source: 'test',
  };
}

export class DiscoveryV2EvalEngine implements DiscoveryEngine {
  readonly id: string;
  readonly label: string;
  readonly estimatedUsdPerCase: number;

  constructor(
    private readonly engine: DiscoveryV2Service,
    private readonly reranker: RerankerId,
    /** Today's engine, for photo-only requests (the live handler routes them the same way until D4). */
    private readonly photoEngine: DiscoveryEngine | null = null,
  ) {
    this.id = `v2-${reranker === 'gemini_decision' ? 'gemini' : reranker}`;
    this.label = `Engine v2 (${reranker === 'gemini_decision' ? 'Gemini decision rerank' : reranker === 'claude' ? 'Claude rerank' : 'rules only'})`;
    this.estimatedUsdPerCase =
      reranker === 'claude'
        ? 0.03
        : reranker === 'gemini_decision'
          ? 0.0005
          : 0.00002;
  }

  async search(organizationId: string, c: EvalCase): Promise<EvalOutput> {
    const t0 = Date.now();
    if (
      this.photoEngine &&
      c.request.photo?.storageKey &&
      !String(c.searchArgs?.query || '').trim()
    ) {
      const o = await this.photoEngine.search(organizationId, c);
      return { ...o, outcome: `photo_only→today:${o.outcome}` };
    }
    const r = await this.engine.search(
      evalInput(organizationId, c, this.reranker),
    );
    return {
      answer: evalAnswer(r),
      productIds: r.lots.map((l) => l.productId),
      outcome: `${r.answerType}${r.trace.reranker?.fellBack ? ` (rules: ${r.trace.reranker.fellBack})` : ''}`,
      latencyMs: Date.now() - t0,
      costUsd: r.trace.costUsd,
      note: r.requirement.join(' / ').slice(0, 300),
    };
  }
}

/** Registers the three engines with D6's runner when the test-set module is loaded. */
export function createDiscoveryV2EvalEngines(
  engine: DiscoveryV2Service,
  moduleRef: ModuleRef,
) {
  let registry: DiscoveryEngineRegistry;
  try {
    registry = moduleRef.get(DiscoveryEngineRegistry, { strict: false });
  } catch {
    return [];
  }
  const today = registry.get('today') ?? null;
  const engines = (['gemini_decision', 'claude', 'rules'] as RerankerId[]).map(
    (r) => new DiscoveryV2EvalEngine(engine, r, today),
  );
  for (const e of engines) registry.register(e);
  new Logger('DiscoveryV2').log(
    `Registered ${engines.length} engine v2 variants with the discovery test runner`,
  );
  return engines;
}
