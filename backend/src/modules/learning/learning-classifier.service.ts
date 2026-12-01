import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  CLASSIFIER_CLASSES,
  PLAYBOOK_KINDS,
} from '../../core/database/schema/learning.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import type { PlaybookItemView, TeachInput, Understood } from './contracts.js';
import { WHEN_FIELDS } from './contracts.js';
import { cleanWhen, defaultKindFor } from './learning-rules.util.js';

const SYSTEM = `You sort what a business owner teaches their WhatsApp sales AI. Classify the input as one of:
- fact: something true about the business ("we do not deliver on Sundays", "the shop is in Kishangarh").
- style: how to write (tone, words, language, length, names).
- approach: how to sell (question order, objection handling, follow-up timing, an example chat to copy).
- policy: a commercial limit or promise (discounts, prices, refunds, warranty, delivery promises, banned claims, when to hand over).
Then fill the structured trigger ("when") only with what the input says: customerType, productFamily, stage, objection, channel. Leave a field empty when the input does not narrow it.
"doText" is the behavior or fact in short plain English sentences. Keep every step, condition and exception the input gives (what to ask, in which order, what to send, when to give a price and what to say otherwise); never drop a part to stay short.
"claim" is true for a legal or product claim. "permissionChange" is true when it asks to change permissions, tools or data access.
"conflictsWith" lists ids of the given active items the new one disagrees with (same situation, opposite behavior). Never list an item that only overlaps.
"summary" is one sentence to show the owner what you understood, e.g. "I will treat this as a limit on discounts."
Write every field in English.`;

const SCHEMA = {
  type: 'object',
  properties: {
    learningClass: { type: 'string', enum: [...CLASSIFIER_CLASSES] },
    kind: { type: 'string', enum: [...PLAYBOOK_KINDS], nullable: true },
    when: {
      type: 'object',
      properties: Object.fromEntries(
        WHEN_FIELDS.map((f) => [f, { type: 'string', nullable: true }]),
      ),
    },
    doText: { type: 'string' },
    factKey: { type: 'string', nullable: true },
    claim: { type: 'boolean' },
    permissionChange: { type: 'boolean' },
    tierHint: { type: 'number', nullable: true },
    conflictsWith: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
  },
  required: [
    'learningClass',
    'doText',
    'summary',
    'claim',
    'permissionChange',
    'conflictsWith',
  ],
};

/**
 * One model call per teaching input: fact / style / approach / policy, the structured trigger and which
 * of the given active items it disagrees with. The code decides tier, authority and conflict outcome.
 * Never runs inside a customer turn.
 */
@Injectable()
export class LearningClassifierService {
  private readonly logger = new Logger(LearningClassifierService.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  private get ai(): AiCoreService | null {
    try {
      return this.moduleRef.get(AiCoreService, { strict: false });
    } catch {
      return null;
    }
  }

  async classify(
    organizationId: string,
    input: TeachInput,
    neighbours: PlaybookItemView[],
  ): Promise<Understood> {
    const ai = this.ai;
    if (!ai)
      throw new ServiceUnavailableException(
        'The AI could not read this right now. Try again.',
      );
    const prompt = [
      `INPUT KIND: ${input.inputKind}`,
      `WHAT THE PERSON WROTE:\n${input.text.slice(0, 4000)}`,
      input.correctedText
        ? `CORRECTED REPLY:\n${input.correctedText.slice(0, 2000)}`
        : '',
      neighbours.length
        ? `ACTIVE ITEMS (id: kind | when | do):\n${neighbours
            .slice(0, 40)
            .map(
              (n) =>
                `${n.id}: ${n.kind} | ${WHEN_FIELDS.map((f) => n.when[f] || '*').join(', ')} | ${n.doText.slice(0, 300)}`,
            )
            .join('\n')}`
        : 'ACTIVE ITEMS: none',
    ]
      .filter(Boolean)
      .join('\n\n');
    let out: Understood;
    try {
      out = await ai.generateStructured<Understood>(
        organizationId,
        'learning_classify',
        prompt,
        SCHEMA,
        SYSTEM,
        'low',
        { claudeEffort: 'medium' },
      );
    } catch (err) {
      this.logger.warn(
        `classify failed for ${organizationId}: ${(err as Error)?.message}`,
      );
      throw new ServiceUnavailableException(
        'The AI could not read this right now. Try again.',
      );
    }
    return normalizeUnderstood(
      out,
      input,
      new Set(neighbours.map((n) => n.id)),
    );
  }
}

/** Keep only what the code can trust: known class / kind, clean trigger, conflicts among the given ids. */
export function normalizeUnderstood(
  raw: Partial<Understood> | null | undefined,
  input: Pick<TeachInput, 'inputKind' | 'text'>,
  knownIds?: Set<string>,
): Understood {
  const cls = (CLASSIFIER_CLASSES as readonly string[]).includes(
    String(raw?.learningClass),
  )
    ? (raw!.learningClass as Understood['learningClass'])
    : input.inputKind === 'fact'
      ? 'fact'
      : 'approach';
  const kindOk = (PLAYBOOK_KINDS as readonly string[]).includes(
    String(raw?.kind),
  );
  const kind =
    cls === 'fact' || cls === 'policy'
      ? null
      : input.inputKind === 'example_chat'
        ? 'example_chat'
        : kindOk
          ? raw!.kind
          : defaultKindFor(cls, input.inputKind);
  const doText = String(raw?.doText ?? '').trim() || input.text.trim();
  return {
    learningClass: cls,
    kind,
    when: cleanWhen(raw?.when),
    doText: doText.slice(0, 2000),
    factKey: raw?.factKey ? String(raw.factKey).slice(0, 120) : null,
    claim: raw?.claim === true,
    permissionChange: raw?.permissionChange === true,
    tierHint: Number.isFinite(Number(raw?.tierHint))
      ? Number(raw?.tierHint)
      : null,
    conflictsWith: (Array.isArray(raw?.conflictsWith) ? raw.conflictsWith : [])
      .map(String)
      .filter((id) => !knownIds || knownIds.has(id)),
    supersedesId: raw?.supersedesId ? String(raw.supersedesId) : null,
    summary:
      String(raw?.summary ?? '')
        .trim()
        .slice(0, 400) || doText.slice(0, 200),
  };
}
