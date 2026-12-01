/**
 * Instructions sent with every call recording / voice note to the Gemini transcriber.
 * Speaker roles are decided by what people say, not by who talks first: on an outgoing call the
 * customer picks up and says "hello" first, so "first speaker = Agent" swaps the whole transcript.
 */
export function transcriptionPrompt(opts?: {
  extra?: string;
  businessName?: string | null;
}): string {
  const business = opts?.businessName?.trim();
  const ours = business ? `our business (${business})` : 'our business';
  return (
    (opts?.extra?.trim() ? `${opts.extra.trim()} ` : '') +
    'Please provide an accurate, verbatim transcription of this audio recording. ' +
    'If it is a conversation between two people, label each turn "Agent:" or "Customer:". ' +
    `The Agent is the person speaking for ${ours}: they introduce themselves with the business name, ` +
    'say they are calling from it, talk about its products or services, or ask the other person about their needs. ' +
    'The Customer is the other person. Do not decide by who speaks first: on an outgoing call the customer usually ' +
    'answers with "hello" before the agent speaks. Keep the same label for the same voice throughout. ' +
    'If the roles cannot be told apart, use "Speaker 1:" and "Speaker 2:" instead. ' +
    'Write the words in the language they were spoken (Hindi / Hinglish in Roman script); never translate. ' +
    'Format with clear paragraph breaks. Return only the transcript text without preamble or commentary.'
  );
}

const LABEL_RE = /^(\s*[*_]*)(Agent|Customer)([*_]*\s*:)/gim;

/** True when the transcript has both "Agent:" and "Customer:" turns. */
export function hasAgentCustomerTurns(text: string): boolean {
  return /^\s*[*_]*Agent[*_]*\s*:/im.test(text) && /^\s*[*_]*Customer[*_]*\s*:/im.test(text);
}

/** Swap every "Agent:" ⇄ "Customer:" turn label (start of line only; the words are untouched). */
export function swapSpeakerLabels(text: string): string {
  return text.replace(LABEL_RE, (_m, pre: string, who: string, post: string) => {
    const lower = who.toLowerCase() === 'agent' ? 'customer' : 'agent';
    const swapped =
      who === who.toUpperCase()
        ? lower.toUpperCase()
        : lower[0].toUpperCase() + lower.slice(1);
    return `${pre}${swapped}${post}`;
  });
}

/** Text-only check after transcription: which label did the transcriber give our business's person? */
export function speakerRoleCheckPrompt(
  transcript: string,
  businessName?: string | null,
): string {
  const business = businessName?.trim();
  return (
    `Business: ${business || '(name not given)'}. A call transcript follows, with turns labelled "Agent:" and "Customer:". ` +
    'The labels may be swapped. Decide which label belongs to the person speaking for the business ' +
    '(introduces themselves from it, says they are calling from it, offers its products or services, asks about needs or references). ' +
    'Answer "Agent" if the labels are right, "Customer" if the business person is labelled Customer, "unclear" if you cannot tell.\n\n' +
    transcript.slice(0, 4000)
  );
}

export const SPEAKER_ROLE_CHECK_SCHEMA = {
  type: 'object',
  properties: {
    businessSpeakerLabel: { type: 'string', enum: ['Agent', 'Customer', 'unclear'] },
  },
  required: ['businessSpeakerLabel'],
};
