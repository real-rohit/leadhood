/**
 * AI email drafts: the prompt, the JSON shape the model fills, and turning it into blocks. Pure.
 * The model writes sections (heading + body + optional button); prices, dates and links it
 * cannot know go into `fillIns` for the owner instead of being invented.
 */
import type { EmailBlock } from '../../../core/database/schema/email_marketing.js';
import { normalizeEmailBlocks } from './email-blocks.util.js';

export type AiEmailDraft = {
  subject: string;
  preheader: string;
  headline: string;
  sections: Array<{ heading: string; body: string; buttonLabel: string; buttonUrl: string }>;
  fillIns: string[];
};

export const EMAIL_DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string' },
    preheader: { type: 'string' },
    headline: { type: 'string' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          body: { type: 'string' },
          buttonLabel: { type: 'string' },
          buttonUrl: { type: 'string' },
        },
        required: ['heading', 'body', 'buttonLabel', 'buttonUrl'],
      },
    },
    fillIns: { type: 'array', items: { type: 'string' } },
  },
  required: ['subject', 'preheader', 'headline', 'sections', 'fillIns'],
};

export const EMAIL_DRAFT_SYSTEM =
  'You write marketing emails for a small Indian business. Plain, friendly and specific, like the owner writing to a customer they know. ' +
  'Short paragraphs. One clear call to action. Never invent prices, discounts, dates, stock, guarantees, certifications, customer names or numbers: ' +
  'when the goal does not give one, write a placeholder like [price] and list it in fillIns. Never write spammy words like FREE!!! or all-caps subjects.';

export function emailDraftPrompt(input: {
  goal: string;
  businessName: string;
  industry?: string | null;
  description?: string | null;
  audience?: string | null;
  tone?: string | null;
  language?: string | null;
}): string {
  const language = input.language === 'hindi' ? 'Hindi' : input.language === 'hinglish' ? 'Hinglish (Hindi in Latin letters)' : 'English';
  return [
    `Business: ${input.businessName || 'our business'}${input.industry ? ` (${input.industry})` : ''}.`,
    input.description ? `About the business: ${input.description}` : '',
    input.audience ? `Customers: ${input.audience}` : '',
    `Goal of this email: ${input.goal}`,
    input.tone ? `Tone: ${input.tone}` : '',
    `Write the email in ${language}.`,
    '',
    'Return:',
    '- subject: under 60 characters, no emoji spam, may use {{first_name}};',
    '- preheader: one line under 90 characters that adds to the subject;',
    '- headline: the big line at the top;',
    '- sections: 1 to 3, each a short heading and a body of 1-3 short paragraphs (blank line between). Start the first body with "Hello {{first_name|there}},". Put a button only where it helps (empty strings otherwise); buttonUrl must be a real https link from the goal or "[link]";',
    '- fillIns: everything the owner must fill or check before sending.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Model output → subject, preheader and email blocks (+ a product block when products were picked). */
export function aiDraftToContent(draft: Partial<AiEmailDraft> | null | undefined, productIds?: string[]) {
  const d = draft || {};
  const fillIns = (Array.isArray(d.fillIns) ? d.fillIns : []).map((f) => String(f).slice(0, 200)).slice(0, 10);
  const raw: unknown[] = [];
  if (d.headline) raw.push({ type: 'heading', text: d.headline, level: 1 });
  for (const s of (Array.isArray(d.sections) ? d.sections : []).slice(0, 4)) {
    if (s?.heading) raw.push({ type: 'heading', text: s.heading, level: 2 });
    if (s?.body) raw.push({ type: 'text', body: s.body });
    const url = String(s?.buttonUrl || '').trim();
    if (s?.buttonLabel && /^https:\/\//i.test(url)) raw.push({ type: 'button', label: s.buttonLabel, href: url });
    else if (s?.buttonLabel && url) fillIns.push(`Link for the "${s.buttonLabel}" button`);
  }
  if (productIds?.length) raw.push({ type: 'products', heading: '', productIds, showPrices: true });
  const blocks: EmailBlock[] = normalizeEmailBlocks(raw);
  return {
    subject: String(d.subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 255),
    preheader: String(d.preheader || '').trim().slice(0, 255),
    blocks,
    fillIns: [...new Set(fillIns)],
  };
}
