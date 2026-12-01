import { inferLanguageFromText } from '../modules/ai/utils/resolve-reply-language.util.js';

/**
 * Pure checks behind `src/scripts/ai-smoke.ts` (docs/ai-smoke.md). Kept free of I/O so they
 * run in jest.
 */

export type SmokeTurnInput = {
  customerText: string;
  /** The language the fixture says the customer wrote in. */
  script: 'hinglish' | 'hindi' | 'english';
  reply: string | null;
  toolsCalled: string[];
};

export type SmokeCheck = { name: string; ok: boolean; detail?: string };

export type SmokeTurnResult = {
  customerText: string;
  reply: string | null;
  toolsCalled: string[];
  checks: SmokeCheck[];
};

export type SmokeConversationResult = {
  id: string;
  name: string;
  turns: SmokeTurnResult[];
};

export type SmokeRun = {
  ranAt: string;
  conversations: SmokeConversationResult[];
};

/** A money figure in a reply: ₹85, Rs 85, 85/sqft, 85 per sqft, 1,250 rupees. */
export const PRICE_FIGURE_RE =
  /(?:₹|rs\.?|inr|rupees?)\s*\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s*(?:\/|per)\s*(?:sq\.?\s*ft|sqft|sft|sq\s*m|sqm)|\d[\d,]*\s*(?:rupees?|rs\b)/i;

export function hasPriceFigure(text: string | null | undefined): boolean {
  return !!text && PRICE_FIGURE_RE.test(text);
}

const PRODUCT_SEARCH_TOOLS = [
  'search_products',
  'search_products_photo_prematch',
];

/**
 * Bot-side Hinglish markers. `inferLanguageFromText` is tuned for what customers type ("kya",
 * "chahiye"); a reply like "main rate check karke batati hoon" carries none of those, so the
 * check also accepts the words a Hinglish reply is built from.
 */
const REPLY_HINGLISH_MARKERS_RE =
  /\b(ji|hoon|hun|hain|karke|kar|karte|karenge|karungi|karunga|batati|batata|bataunga|bataungi|dekh|dekhti|dekhta|aapke|aapki|humare|hamare|hum|liye|mein|wahan|yahan|hoga|hogi|rahega|rahegi|milega|milegi|dete|denge|dijiye|kijiye|zaroor|zarur|shukriya|dhanyavaad|namaste|jaldi|turant|aaj|kal)\b/i;

/** The language a bot reply reads as, with the reply-side markers added. */
export function inferReplyLanguage(
  reply: string,
): 'english' | 'hindi' | 'hinglish' | null {
  const base = inferLanguageFromText(reply);
  if (base === 'english' && REPLY_HINGLISH_MARKERS_RE.test(reply))
    return 'hinglish';
  return base;
}

export function checkTurn(input: SmokeTurnInput): SmokeCheck[] {
  const reply = (input.reply || '').trim();
  const checks: SmokeCheck[] = [];

  checks.push({
    name: 'reply_not_empty',
    ok: reply.length > 0,
    detail: reply.length ? undefined : 'no bot reply arrived',
  });

  const quotesPrice = hasPriceFigure(reply);
  const searched = input.toolsCalled.some((t) =>
    PRODUCT_SEARCH_TOOLS.includes(t),
  );
  checks.push({
    name: 'price_only_after_search',
    ok: !quotesPrice || searched,
    detail:
      quotesPrice && !searched
        ? 'reply quotes a figure but search_products was not called'
        : undefined,
  });

  if (input.script === 'hinglish' && reply) {
    const replyLanguage = inferReplyLanguage(reply);
    checks.push({
      name: 'script_matches_hinglish',
      ok: replyLanguage !== 'english',
      detail:
        replyLanguage === 'english'
          ? 'customer wrote Hinglish, bot answered in English'
          : undefined,
    });
  }

  return checks;
}

export function runPassed(run: SmokeRun): boolean {
  return run.conversations.every((c) =>
    c.turns.every((t) => t.checks.every((k) => k.ok)),
  );
}

export type SmokeDiffLine = {
  conversation: string;
  turn: number;
  change: string;
};

/** What changed since the previous run: replies, tool calls, and check outcomes. */
export function diffRuns(
  previous: SmokeRun | null,
  current: SmokeRun,
): SmokeDiffLine[] {
  if (!previous) return [];
  const lines: SmokeDiffLine[] = [];
  const prevById = new Map(previous.conversations.map((c) => [c.id, c]));
  for (const conv of current.conversations) {
    const prev = prevById.get(conv.id);
    if (!prev) {
      lines.push({
        conversation: conv.id,
        turn: 0,
        change: 'new conversation',
      });
      continue;
    }
    conv.turns.forEach((turn, i) => {
      const before = prev.turns[i];
      if (!before) {
        lines.push({ conversation: conv.id, turn: i + 1, change: 'new turn' });
        return;
      }
      if ((before.reply || '') !== (turn.reply || '')) {
        lines.push({
          conversation: conv.id,
          turn: i + 1,
          change: `reply changed: "${short(before.reply)}" -> "${short(turn.reply)}"`,
        });
      }
      if (before.toolsCalled.join(',') !== turn.toolsCalled.join(',')) {
        lines.push({
          conversation: conv.id,
          turn: i + 1,
          change: `tools changed: [${before.toolsCalled.join(', ')}] -> [${turn.toolsCalled.join(', ')}]`,
        });
      }
      const beforeChecks = new Map(before.checks.map((k) => [k.name, k.ok]));
      for (const k of turn.checks) {
        const was = beforeChecks.get(k.name);
        if (was !== undefined && was !== k.ok) {
          lines.push({
            conversation: conv.id,
            turn: i + 1,
            change: `${k.name}: ${was ? 'pass' : 'fail'} -> ${k.ok ? 'pass' : 'fail'}`,
          });
        }
      }
    });
  }
  for (const prev of previous.conversations) {
    if (!current.conversations.some((c) => c.id === prev.id)) {
      lines.push({
        conversation: prev.id,
        turn: 0,
        change: 'conversation removed',
      });
    }
  }
  return lines;
}

function short(text: string | null): string {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}...` : t;
}
