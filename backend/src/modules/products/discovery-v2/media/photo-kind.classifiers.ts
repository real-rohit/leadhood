/**
 * Photo-kind check (package D4): what does the customer photo show, before any search. Two
 * implementations of `PhotoKindClassifier`:
 *  - `DecisionKindClassifier`: Gemini Decisions API (`gemini-decision-1`), one choice question with
 *    probabilities; about 1–3 s and a fraction of a cent.
 *  - `VisionKindClassifier`: the org's photo-reading model with a JSON enum answer.
 * The service tries the configured one and falls back to the other when it fails.
 */
import type { AiCoreService } from '../../../ai/services/ai-core.service.js';
import {
  MEDIA_PHOTO_KINDS,
  type MediaPhotoKind,
  type PhotoKindClassifier,
  type PhotoKindResult,
} from './contracts.js';
import {
  callDecision,
  choiceProbabilities,
  type InlineMedia,
} from './media-gemini.util.js';

export const KIND_OPERATION = 'discovery_photo_kind';

const KIND_QUESTION =
  'What does this customer photo mainly show? Judge the photo, not any text written on it.';

/** Highest-probability kind; ties and unknown answers become not_product only with real weight. */
export function pickKind(
  probs: Partial<Record<MediaPhotoKind, number>>,
  answered?: string | null,
): { kind: MediaPhotoKind; confidence: number } {
  let best: MediaPhotoKind | null = null;
  let p = -1;
  for (const k of MEDIA_PHOTO_KINDS) {
    const v = probs[k];
    if (typeof v === 'number' && v > p) {
      p = v;
      best = k;
    }
  }
  if (best) return { kind: best, confidence: Math.round(p * 1000) / 1000 };
  const k = (MEDIA_PHOTO_KINDS as readonly string[]).includes(answered || '')
    ? (answered as MediaPhotoKind)
    : 'close_up';
  return { kind: k, confidence: 0.5 };
}

export class DecisionKindClassifier implements PhotoKindClassifier {
  readonly id = 'decision' as const;
  constructor(
    private readonly aiCore: Pick<
      AiCoreService,
      'geminiKeyForPaidCall' | 'logExternalMediaUsage'
    >,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  async classify(
    organizationId: string,
    image: InlineMedia,
    kindDescriptions: Record<MediaPhotoKind, string>,
  ): Promise<PhotoKindResult & { costUsd: number }> {
    const key = await this.aiCore.geminiKeyForPaidCall(
      organizationId,
      KIND_OPERATION,
    );
    if (!key)
      throw new Error('Gemini API key required for the photo kind check');
    const r = await callDecision(
      key,
      [
        {
          type: 'image',
          data: image.base64,
          mime_type: image.mimeType,
          resolution: 'low',
        },
      ],
      {
        kind: {
          type: 'choice',
          instructions: KIND_QUESTION,
          criteria: kindDescriptions,
        },
      },
      { fetchImpl: this.fetchImpl },
    );
    await this.aiCore
      .logExternalMediaUsage(organizationId, {
        operationType: KIND_OPERATION,
        provider: 'gemini',
        model: 'gemini-decision-1',
        costUsd: r.costUsd,
        latencyMs: r.ms,
        meta: { inputTokens: r.inputTokens },
      })
      .catch(() => undefined);
    const probs = choiceProbabilities(r.answers.kind, MEDIA_PHOTO_KINDS);
    const pick = pickKind(probs, r.answers.kind?.choice);
    return {
      ...pick,
      probabilities: probs,
      by: 'decision',
      ms: r.ms,
      costUsd: r.costUsd,
    };
  }
}

export class VisionKindClassifier implements PhotoKindClassifier {
  readonly id = 'vision' as const;
  constructor(
    private readonly aiCore: Pick<AiCoreService, 'generateJsonFromMedia'>,
    private readonly model: () => string | undefined,
  ) {}

  async classify(
    organizationId: string,
    image: InlineMedia,
    kindDescriptions: Record<MediaPhotoKind, string>,
  ): Promise<PhotoKindResult & { costUsd: number }> {
    const t0 = Date.now();
    const prompt = [
      KIND_QUESTION,
      ...MEDIA_PHOTO_KINDS.map((k) => `- ${k}: ${kindDescriptions[k]}`),
      'Answer with the kind and your confidence from 0 to 1.',
    ].join('\n');
    const { data } = await this.aiCore.generateJsonFromMedia<{
      kind?: string;
      confidence?: number;
    }>(
      organizationId,
      KIND_OPERATION,
      prompt,
      [image],
      {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', enum: [...MEDIA_PHOTO_KINDS] },
          confidence: { type: 'NUMBER' },
        },
        required: ['kind', 'confidence'],
      },
      undefined,
      { model: this.model() || undefined },
    );
    const kind = (MEDIA_PHOTO_KINDS as readonly string[]).includes(
      String(data?.kind),
    )
      ? (data.kind as MediaPhotoKind)
      : 'close_up';
    const c =
      typeof data?.confidence === 'number'
        ? Math.max(0, Math.min(1, data.confidence))
        : 0.5;
    // Cost is logged by generateJsonFromMedia itself; not repeated here.
    return {
      kind,
      confidence: c,
      by: 'vision',
      ms: Date.now() - t0,
      costUsd: 0,
    };
  }
}

/**
 * Whether a photo-kind answer stops the product search. Only a confident not_product does: a
 * doubtful one still searches (missing a real product photo costs a sale, a wasted search costs
 * a few seconds).
 */
export function blocksSearch(
  kind: PhotoKindResult,
  minConfidence: number,
): boolean {
  return kind.kind === 'not_product' && kind.confidence >= minConfidence;
}
