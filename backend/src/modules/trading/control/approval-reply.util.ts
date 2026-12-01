/**
 * Approver replies on WhatsApp (CONTRACT "Approval message"):
 * `ok|yes|haan|approve` → approve; `no|nahi|reject` → reject; `counter <n>` or a bare number → counter.
 * A "#212" anywhere in the reply (or the quoted message) names the deal. Pure.
 */
export type ApprovalDecision = 'approve' | 'reject' | 'counter';

export interface ParsedApprovalReply {
  decision: ApprovalDecision;
  counter?: number;
  dealNo?: number;
}

const APPROVE = /^(ok|okay|okk|yes|y|haan|han|ha|approve|approved|done)$/;
const REJECT = /^(no|n|nahi|nahin|nai|reject|rejected)$/;

function toNumber(raw: string): number | null {
  const n = Number(raw.replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The deal number from "#212" / "Deal #212" (reply first, then the quoted approval message). */
export function dealNoFrom(...texts: (string | null | undefined)[]): number | undefined {
  for (const t of texts) {
    const m = /#\s?(\d{1,7})\b/.exec(t ?? '');
    if (m) return Number(m[1]);
  }
  return undefined;
}

export function parseApprovalReply(text: string | null | undefined, quotedText?: string | null): ParsedApprovalReply | null {
  const dealNo = dealNoFrom(text, quotedText);
  // Drop the deal reference and punctuation, keep words and numbers.
  const clean = String(text ?? '')
    .toLowerCase()
    .replace(/(deal\s*)?#\s?\d{1,7}\b/g, ' ')
    .replace(/[!?]+|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length > 40) return null;
  const withDeal = (p: ParsedApprovalReply): ParsedApprovalReply => (dealNo ? { ...p, dealNo } : p);

  const counter = /^(counter|c)\s*[:=]?\s*(₹?\s*[\d,]+(?:\.\d+)?)$/.exec(clean);
  if (counter) {
    const n = toNumber(counter[2]);
    return n ? withDeal({ decision: 'counter', counter: n }) : null;
  }
  if (/^₹?\s*[\d,]+(?:\.\d+)?$/.test(clean)) {
    const n = toNumber(clean);
    return n ? withDeal({ decision: 'counter', counter: n }) : null;
  }
  const first = clean.split(' ')[0];
  const rest = clean.split(' ').slice(1);
  // "ok" / "ok ji" / "yes please": the first word decides, short tails allowed.
  if (rest.length <= 2 && APPROVE.test(first)) return withDeal({ decision: 'approve' });
  if (rest.length <= 2 && REJECT.test(first)) return withDeal({ decision: 'reject' });
  return null;
}

/** The one-line WhatsApp to approvers. */
export function approvalMessage(contextLine: string, opts: { allowCounter: boolean }): string {
  const line = contextLine.trim().replace(/[.\s]+$/, '');
  return opts.allowCounter ? `${line}. Approve? Reply: OK / NO / counter <rate>` : `${line}. Approve? Reply: OK / NO`;
}
