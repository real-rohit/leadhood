/**
 * The honest sentence parts the reply model gets for a name the business does not stock (D2).
 * Pure. English only: the reply model writes the customer's language.
 *
 * Owner rule (honest selling): "we do not have X" always comes first; a substitute is offered only
 * when a person approved one for that name, with the difference stated, and is never presented as X.
 */
import type { CatalogAnswerMode } from '../../../core/database/schema/catalog_knowledge.js';

export interface SubstituteProduct {
  id: string;
  name: string;
}

export interface NotStockedEntryInput {
  name: string;
  whatItIs: string | null;
  answerMode: CatalogAnswerMode;
  substituteDescription: string | null;
  difference: string | null;
}

export interface NotStockedReplyParts {
  /** Always first: "We do not have Kota." */
  statement: string;
  whatItIs: string | null;
  /** The mode the AI may actually use (a substitute mode without an approved substitute falls back). */
  effectiveMode: CatalogAnswerMode;
  substitute: {
    products: SubstituteProduct[];
    description: string | null;
    difference: string | null;
    sentence: string;
  } | null;
  sourcing: { sentence: string } | null;
  /** Rules the reply must keep. */
  rules: string[];
}

const clean = (s: string | null | undefined) => {
  const t = (s ?? '').trim();
  return t ? t.replace(/[.\s]+$/, '') : null;
};

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

export function buildNotStockedReplyParts(
  entry: NotStockedEntryInput,
  liveSubstitutes: SubstituteProduct[],
): NotStockedReplyParts {
  const name = entry.name.trim();
  const description = clean(entry.substituteDescription);
  const difference = clean(entry.difference);
  const hasSubstitute = liveSubstitutes.length > 0 || !!description;

  let effectiveMode: CatalogAnswerMode = entry.answerMode;
  if (effectiveMode === 'do_not_have_offer_substitute' && !hasSubstitute)
    effectiveMode = 'do_not_have';

  const rules = [
    `Say "We do not have ${name}" before saying anything else about it.`,
    `Never call any product ${name}, and never suggest that a product is ${name}.`,
  ];

  let substitute: NotStockedReplyParts['substitute'] = null;
  if (effectiveMode === 'do_not_have_offer_substitute') {
    const what = liveSubstitutes.length
      ? listNames(liveSubstitutes.map((p) => p.name))
      : (description as string);
    const sentence = `The closest look we have is ${what}${
      difference ? `. The difference: ${difference}` : ''
    }.`;
    substitute = {
      products: liveSubstitutes,
      description,
      difference,
      sentence,
    };
    rules.push(
      'Offer only this approved substitute, after the "we do not have" sentence, and say the difference.',
    );
  } else {
    rules.push(
      'Do not offer a substitute for it. You may ask what the customer needs it for, or show what they ask for next.',
    );
  }

  const sourcing =
    effectiveMode === 'can_source'
      ? {
          sentence: `We can arrange ${name} for you on request; our team will confirm availability and price.`,
        }
      : null;
  if (!sourcing) rules.push(`Do not promise to source or order ${name}.`);
  else
    rules.push(
      'Do not quote a price or delivery date for it; the team confirms both.',
    );

  return {
    statement: `We do not have ${name}.`,
    whatItIs: clean(entry.whatItIs) ? `${clean(entry.whatItIs)}.` : null,
    effectiveMode,
    substitute,
    sourcing,
    rules,
  };
}

/** The reply parts as one preview text (the "test a phrase" box on the owner page). */
export function previewNotStockedReply(parts: NotStockedReplyParts): string {
  return [
    parts.statement,
    parts.substitute?.sentence ?? null,
    parts.sourcing?.sentence ?? null,
  ]
    .filter(Boolean)
    .join(' ');
}
