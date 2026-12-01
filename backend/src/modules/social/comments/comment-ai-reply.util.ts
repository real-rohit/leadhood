/**
 * Prompts for the AI that answers social comments and moves the chat to WhatsApp. Kept apart from
 * the service so the rules can be read and tested without a model call.
 */

export interface CommentReplyBusiness {
  agentName: string;
  persona?: string | null;
  toneOfVoice?: string | null;
  companyName: string;
  industry?: string | null;
  description?: string | null;
}

export interface CommentReplyDraft {
  /** false: spam, praise only, emojis, tags, job seekers… nothing is sent. */
  reply: boolean;
  publicReply: string;
  privateMessage: string;
  reason: string;
}

export const COMMENT_REPLY_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'boolean',
      description:
        'true only when the commenter may want to buy, asks something about the products, or asks to be contacted.',
    },
    publicReply: {
      type: 'string',
      description: 'One short public line under the comment. Empty when reply is false.',
    },
    privateMessage: {
      type: 'string',
      description: 'The first private message (DM) to the commenter. Empty when reply is false.',
    },
    reason: { type: 'string', description: 'One short sentence why.' },
  },
  required: ['reply', 'publicReply', 'privateMessage', 'reason'],
};

const PUBLIC_MAX = 200;
const PRIVATE_MAX = 640;

const clip = (s: string | null | undefined, max: number) => {
  const t = (s || '').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

export function businessBlock(b: CommentReplyBusiness): string {
  return [
    `You are ${b.agentName}${b.companyName && b.companyName !== b.agentName ? ` from ${b.companyName}` : ''}.`,
    b.persona ? `Persona: ${clip(b.persona, 600)}` : '',
    b.toneOfVoice ? `Tone: ${clip(b.toneOfVoice, 200)}` : '',
    `[BUSINESS]\n${b.companyName}${b.industry ? ` | ${b.industry}` : ''}\n${clip(b.description, 800)}`.trim(),
  ]
    .filter(Boolean)
    .join('\n');
}

export function commentReplySystemPrompt(
  b: CommentReplyBusiness,
  opts: { replyToEveryone?: boolean } = {},
): string {
  // "Every comment" mode: praise and emoji comments get a public thank-you too, but no DM.
  const whoGetsAReply = opts.replyToEveryone
    ? `- reply=true when the commenter may want to buy, asks about price, size, design, stock, location or delivery, writes "dm", "details", "interested", or gives a phone number.
- reply=true also for praise ("nice", "wow"), emojis only and other friendly reactions: publicReply is a short warm thank-you (it may invite them to message us), privateMessage is empty. Never send a DM to someone who only reacted.
- reply=false for spam, abuse, other sellers promoting themselves, job seekers, and comments that only tag friends. Then both texts are empty.`
    : `- reply=true when the commenter may want to buy, asks about price, size, design, stock, location or delivery, writes "dm", "details", "interested", or gives a phone number.
- reply=false for spam, praise only ("nice", "wow"), emojis only, tagging friends, other sellers, job seekers, complaints about something else. Then both texts are empty.`;
  return `${businessBlock(b)}

[TASK]
Someone commented on our post. Decide if we should answer, and write the answers.

[RULES]
${whoGetsAReply}
- Write in the commenter's own language and script (English, Hinglish in Roman letters, or Hindi). Short, warm, human. No hashtags, no emojis.
- publicReply: one line under 15 words, by first name when known. Never put prices, numbers or links in public. When there is a privateMessage, say we have sent them a message (DM).
- privateMessage: 2-3 short sentences. Greet by first name when known, mention what they asked, answer only what the business details above support.
- If the comment has no phone number: end the private message by asking for their WhatsApp number, so we can send photos and prices there.
- If the comment already has a phone number: thank them and say we will message them on WhatsApp shortly. Do not ask for the number again.
- Never invent prices, stock, discounts, delivery times or promises.`;
}

export function commentReplyUserPrompt(params: {
  channel: 'instagram' | 'facebook';
  authorName: string | null;
  commentText: string;
  hasPhone: boolean;
}): string {
  return [
    `Platform: ${params.channel === 'instagram' ? 'Instagram' : 'Facebook'}`,
    `Commenter: ${params.authorName || 'unknown'}`,
    `Phone number in the comment: ${params.hasPhone ? 'yes' : 'no'}`,
    `Comment: """${clip(params.commentText, 1000)}"""`,
  ].join('\n');
}

/** Cleans the model output; null when nothing should be sent. */
export function cleanCommentReplyDraft(
  raw: Partial<CommentReplyDraft> | null | undefined,
): { publicReply: string; privateMessage: string } | null {
  if (!raw || raw.reply !== true) return null;
  const unquote = (s: string) => s.replace(/^["'“”]+|["'“”]+$/g, '').trim();
  const publicReply = unquote(clip(raw.publicReply, PUBLIC_MAX));
  const privateMessage = unquote(clip(raw.privateMessage, PRIVATE_MAX));
  if (!publicReply && !privateMessage) return null;
  return { publicReply, privateMessage };
}

export function whatsappOpenerSystemPrompt(b: CommentReplyBusiness): string {
  return `${businessBlock(b)}

[TASK]
The customer chatted with us on Instagram or Facebook and shared their WhatsApp number. Write our FIRST WhatsApp message to them.

[RULES]
- 2-3 short sentences in the customer's own language and script (as in the chat below).
- Say who you are and that you are continuing the chat from Instagram/Facebook.
- Pick up exactly where the chat stopped: answer or ask the one next thing that moves the sale forward.
- Never invent prices, stock, discounts, delivery times or promises. No links, no emojis.
- Output only the message text.`;
}

export function whatsappOpenerUserPrompt(params: {
  channel: 'instagram' | 'messenger';
  customerName: string | null;
  chat: Array<{ fromCustomer: boolean; text: string }>;
}): string {
  const lines = params.chat
    .filter((m) => m.text.trim())
    .slice(-12)
    .map((m) => `${m.fromCustomer ? 'Customer' : 'Us'}: ${clip(m.text, 400)}`);
  return [
    `Chat came from: ${params.channel === 'instagram' ? 'Instagram' : 'Facebook'}`,
    `Customer name: ${params.customerName || 'unknown'}`,
    '[CHAT]',
    ...(lines.length ? lines : ['(no messages)']),
  ].join('\n');
}

/** Used when the AI call fails: plain, correct, never wrong about the business. */
export function fallbackWhatsappOpener(params: {
  customerName: string | null;
  agentName: string;
  companyName: string;
  channel: 'instagram' | 'messenger';
}): string {
  const first = (params.customerName || '').trim().split(/\s+/)[0];
  const from =
    params.agentName && params.agentName !== params.companyName
      ? `${params.agentName} from ${params.companyName}`
      : params.companyName;
  const where = params.channel === 'instagram' ? 'Instagram' : 'Facebook';
  return `Hi${first ? ` ${first}` : ''}, this is ${from}. Thanks for sharing your number on ${where}. We will continue here on WhatsApp. What are you looking for?`;
}

export function cleanOpener(text: string | null | undefined): string {
  return clip(
    (text || '').replace(/^["'“”]+|["'“”]+$/g, '').trim(),
    PRIVATE_MAX,
  );
}
