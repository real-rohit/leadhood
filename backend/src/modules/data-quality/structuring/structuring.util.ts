/**
 * S4 structuring proposals (pure). Free text (lead notes, call summaries, messages in WhatsApp groups that
 * have no group action, voice-note transcripts, bill photos read by the photo model) is checked by code
 * first; only texts that look like a business event go to one cheap model call (batched). The model's
 * answer becomes a proposal for a person; nothing is applied here.
 */
import type {
  DqProposalKind,
  DqSourceType,
} from '../../../core/database/schema/data_quality.js';

export const PROPOSAL_KINDS: DqProposalKind[] = [
  'sale',
  'payment',
  'dispatch',
  'visit',
  'complaint',
];

export interface SourceText {
  sourceType: DqSourceType;
  /** Stable id of the source row (activity, note, group message). */
  sourceRef: string;
  text: string;
  leadId: string | null;
  /** Phone of the sender (group messages) or of the lead. */
  phone?: string | null;
  at: string;
}

/** Cheap filter: words of money, goods leaving, a visit or a problem (English and common Hindi in Latin letters). */
const SIGNALS: Array<{ kind: DqProposalKind; re: RegExp }> = [
  {
    kind: 'sale',
    // business-words: ok (cheap filter; quantities in common units are a sign of a sale)
    re: /\b(sold|sale|order(ed)?|booked|booking|confirm(ed)?\s+order|final(i[sz]ed)?|deal\s+done|bik(a|i|gaya)|order\s+(de|diya|mila)|invoice|bill|pi\b|proforma|sq\.?\s*ft|sqft|slabs?|tonnes?|truck)\b/i,
  },
  {
    kind: 'payment',
    re: /\b(paid|payment|received|advance|balance|rtgs|neft|upi|gpay|phonepe|paytm|cheque|check|transfer(red)?|amount|rs\.?|inr|₹|lakh|lac|thousand|k\b|bhej(a|e|diya)\s+(paise|payment)|paise|jama)\b/i,
  },
  {
    kind: 'dispatch',
    re: /\b(dispatch(ed)?|loaded|loading|shipped|delivered|delivery|truck\s+(left|gaya|nikla)|lr\s*(no|number)|e-?way\s*bill|transport|gaadi|gadi\s+(nikli|gayi))\b/i,
  },
  {
    kind: 'visit',
    re: /\b(visit(ed)?|came\s+to|aaye|aaya|showroom|factory\s+visit|site\s+visit|meeting|met\s+(at|him|her)|milne)\b/i,
  },
  {
    kind: 'complaint',
    re: /\b(complain(t|ed)?|crack(ed)?|broken|damage(d)?|defect|wrong\s+(material|item|size|colour|color)|return|refund|unhappy|problem|issue|kharab|toot(a|i)|shikayat)\b/i,
  },
];

/** Kinds a text may be about (empty = skip without a model call). */
export function signalKinds(text: string): DqProposalKind[] {
  const t = String(text || '');
  if (t.trim().length < 8) return [];
  return SIGNALS.filter((s) => s.re.test(t)).map((s) => s.kind);
}

export const STRUCTURE_OP = 'data_quality_structure';
export const TEXTS_PER_CALL = 20;

export const STRUCTURE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer', description: 'Number of the text' },
          kind: {
            type: 'string',
            enum: ['sale', 'payment', 'dispatch', 'visit', 'complaint', 'none'],
          },
          customerName: {
            type: 'string',
            description: 'Customer as written, else empty',
          },
          customerPhone: {
            type: 'string',
            description: 'Customer phone as written, else empty',
          },
          amount: {
            type: 'number',
            description: 'Money amount in the text, 0 when none',
          },
          currency: {
            type: 'string',
            description:
              'Three-letter code when stated or obvious from ₹ / Rs, else empty',
          },
          product: {
            type: 'string',
            description: 'Product / item / lot as written, else empty',
          },
          quantity: { type: 'number', description: '0 when none' },
          unit: {
            type: 'string',
            description: 'Unit as written (pcs, kg, tonnes …), else empty',
          },
          summary: {
            type: 'string',
            description: 'One short English line: what happened, in our words',
          },
          evidence: {
            type: 'string',
            description:
              'The exact words of the text that show it (max 160 characters)',
          },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: [
          'n',
          'kind',
          'customerName',
          'customerPhone',
          'amount',
          'currency',
          'product',
          'quantity',
          'unit',
          'summary',
          'evidence',
          'confidence',
        ],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
} as const;

export const STRUCTURE_SYSTEM = `You read short business texts of a trading company: staff notes on a customer, call summaries, messages in staff WhatsApp groups, voice notes and bill photos read to text. For each text say if it reports one of these events that really happened (not a plan, not a question, not a price quote):
sale (a customer bought / ordered / booked), payment (money received or paid for an order), dispatch (goods loaded, sent or delivered), visit (a customer came to the shop, factory or site, or staff visited them), complaint (a customer reported a problem with goods or service).
Answer kind=none for anything else: greetings, prices offered, stock lists, plans, questions, internal chatter.
Copy names, phones, amounts and products only from the text; never guess them. One answer per text, the most important event.`;

export function structurePrompt(texts: SourceText[]): string {
  return texts
    .map(
      (t, i) =>
        `${i + 1}. [${t.sourceType.replace('_', ' ')}] ${t.text.replace(/\s+/g, ' ').slice(0, 700)}`,
    )
    .join('\n');
}

export interface StructureAnswer {
  n: number;
  kind: DqProposalKind | 'none';
  customerName: string;
  customerPhone: string;
  amount: number;
  currency: string;
  product: string;
  quantity: number;
  unit: string;
  summary: string;
  evidence: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface ProposalDraft {
  kind: DqProposalKind;
  sourceType: DqSourceType;
  sourceRef: string;
  leadId: string | null;
  customerName: string | null;
  summary: string;
  evidence: string | null;
  confidence: number;
  payload: {
    customerPhone?: string;
    amount?: number;
    currency?: string;
    product?: string;
    quantity?: number;
    unit?: string;
    at: string;
  };
}

const CONF = { high: 0.85, medium: 0.6, low: 0.35 } as const;

/** Model answers → proposal drafts. Low-confidence answers and `none` are dropped. */
export function draftsFromAnswers(
  texts: SourceText[],
  answers: StructureAnswer[],
): ProposalDraft[] {
  const out: ProposalDraft[] = [];
  for (const a of answers) {
    const src = texts[a.n - 1];
    if (
      !src ||
      a.kind === 'none' ||
      !PROPOSAL_KINDS.includes(a.kind) ||
      a.confidence === 'low'
    )
      continue;
    const summary = String(a.summary || '')
      .trim()
      .slice(0, 300);
    if (!summary) continue;
    const evidence = String(a.evidence || '')
      .trim()
      .slice(0, 160);
    // The evidence must be in the text (no invented quotes).
    const evidenceOk =
      !!evidence &&
      src.text.toLowerCase().includes(evidence.toLowerCase().slice(0, 40));
    out.push({
      kind: a.kind,
      sourceType: src.sourceType,
      sourceRef: src.sourceRef,
      leadId: src.leadId,
      customerName: a.customerName?.trim().slice(0, 255) || null,
      summary,
      evidence: evidenceOk ? evidence : null,
      confidence: evidenceOk ? CONF[a.confidence] : CONF[a.confidence] - 0.15,
      payload: {
        ...(a.customerPhone?.trim()
          ? { customerPhone: a.customerPhone.trim().slice(0, 40) }
          : {}),
        ...(a.amount > 0 ? { amount: Math.round(a.amount * 100) / 100 } : {}),
        ...(/^[A-Z]{3}$/.test(a.currency || '')
          ? { currency: a.currency }
          : {}),
        ...(a.product?.trim()
          ? { product: a.product.trim().slice(0, 160) }
          : {}),
        ...(a.quantity > 0 ? { quantity: a.quantity } : {}),
        ...(a.unit?.trim() ? { unit: a.unit.trim().slice(0, 20) } : {}),
        at: src.at,
      },
    });
  }
  return out;
}
