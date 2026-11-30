/**
 * Payment collection (AI employee "Payment Collector", MCP get_payment_dues / draft_payment_reminder /
 * check_gstin). Pure: no database, no model. Money owed = accepted proformas with a balance; quotes
 * still waiting for the buyer are listed apart so the employee can chase acceptance, not payment.
 */
import {
  formatMoney,
  GST_STATES,
  validateGstin,
} from './proforma-calc.util.js';

export type DueRowInput = {
  id: string;
  kind?: string | null;
  number?: string | null;
  status: string;
  currency?: string | null;
  grandTotal?: unknown;
  receivedTotal?: unknown;
  leadId?: string | null;
  leadName?: string | null;
  buyerName?: string | null;
  buyerPhone?: string | null;
  issueDate?: string | null;
  sentAt?: Date | string | null;
  acceptedAt?: Date | string | null;
  createdBy?: string | null;
};

export type DueBucket = '0-7' | '8-30' | '31-60' | '60+';
export const DUE_BUCKETS: readonly DueBucket[] = [
  '0-7',
  '8-30',
  '31-60',
  '60+',
];

export type DueRow = {
  proformaId: string;
  number: string | null;
  status: string;
  leadId: string | null;
  customer: string;
  phone: string | null;
  currency: string;
  total: number;
  received: number;
  balance: number;
  /** Days since it was accepted (owed) or sent (waiting for the buyer). */
  ageDays: number;
  bucket: DueBucket;
};

/** Quotes the buyer still has to accept: chase acceptance. */
const WAITING = ['sent', 'viewed', 'approved'];

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const day = (v: Date | string | null | undefined) => {
  if (!v) return null;
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

export function bucketFor(ageDays: number): DueBucket {
  if (ageDays <= 7) return '0-7';
  if (ageDays <= 30) return '8-30';
  if (ageDays <= 60) return '31-60';
  return '60+';
}

function toDue(r: DueRowInput, since: string | null, today: string): DueRow {
  const total = round2(num(r.grandTotal));
  const received = round2(num(r.receivedTotal));
  const ageDays = since ? daysBetween(since, today) : 0;
  return {
    proformaId: r.id,
    number: r.number ?? null,
    status: r.status,
    leadId: r.leadId ?? null,
    customer: (r.buyerName || r.leadName || '').trim() || 'Customer',
    phone: r.buyerPhone ?? null,
    currency: (r.currency || 'INR').toUpperCase(),
    total,
    received,
    balance: round2(Math.max(0, total - received)),
    ageDays,
    bucket: bucketFor(ageDays),
  };
}

/**
 * Splits proformas into money owed (accepted, balance > 0) and quotes waiting for the buyer, oldest
 * first, with totals per currency and per age bucket. Packing lists and fully paid PIs drop out.
 */
export function summarizeDues(
  rows: DueRowInput[],
  today: string,
  opts: { minAgeDays?: number } = {},
) {
  const minAge = Math.max(0, Math.floor(opts.minAgeDays ?? 0));
  const owed: DueRow[] = [];
  const waiting: DueRow[] = [];
  for (const r of rows) {
    if ((r.kind ?? 'proforma') !== 'proforma') continue;
    if (r.status === 'accepted') {
      const d = toDue(
        r,
        day(r.acceptedAt) ?? day(r.sentAt) ?? day(r.issueDate),
        today,
      );
      if (d.balance > 0.009 && d.ageDays >= minAge) owed.push(d);
    } else if (WAITING.includes(r.status)) {
      const d = toDue(r, day(r.sentAt) ?? day(r.issueDate), today);
      if (d.ageDays >= minAge) waiting.push(d);
    }
  }
  const byAge = (a: DueRow, b: DueRow) =>
    b.ageDays - a.ageDays || b.balance - a.balance;
  owed.sort(byAge);
  waiting.sort(byAge);
  const totals: Record<
    string,
    { owed: number; count: number; byBucket: Record<DueBucket, number> }
  > = {};
  for (const d of owed) {
    const t = (totals[d.currency] ??= {
      owed: 0,
      count: 0,
      byBucket: { '0-7': 0, '8-30': 0, '31-60': 0, '60+': 0 },
    });
    t.owed = round2(t.owed + d.balance);
    t.count += 1;
    t.byBucket[d.bucket] = round2(t.byBucket[d.bucket] + d.balance);
  }
  return { today, owed, waiting, totals };
}

const VPA = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/i;
export const isUpiId = (v: unknown): v is string =>
  typeof v === 'string' && VPA.test(v.trim());

/**
 * A `upi://pay` link (NPCI deep link: opens any UPI app with payee, amount and note filled). Needs no
 * payment gateway. INR only; null when the UPI ID or amount is not usable.
 */
export function upiPayLink(p: {
  upiId?: string | null;
  payeeName?: string | null;
  amount: number;
  currency?: string | null;
  note?: string | null;
}): string | null {
  if (!isUpiId(p.upiId)) return null;
  if ((p.currency || 'INR').toUpperCase() !== 'INR') return null;
  if (!(p.amount > 0)) return null;
  const q = [
    `pa=${encodeURIComponent(p.upiId.trim().toLowerCase())}`,
    p.payeeName
      ? `pn=${encodeURIComponent(p.payeeName.trim().slice(0, 60))}`
      : null,
    `am=${round2(p.amount).toFixed(2)}`,
    'cu=INR',
    p.note ? `tn=${encodeURIComponent(p.note.trim().slice(0, 60))}` : null,
  ].filter(Boolean);
  return `upi://pay?${q.join('&')}`;
}

export type ReminderTone = 'gentle' | 'firm';

/** The reminder the employee puts in front of a human (or sends through the gate). English; the bot may translate. */
export function reminderText(p: {
  customer: string;
  number: string | null;
  balance: number;
  currency: string;
  ageDays: number;
  firmName?: string | null;
  upiLink?: string | null;
  publicUrl?: string | null;
  bankLine?: string | null;
  tone?: ReminderTone;
}): string {
  const amount = formatMoney(p.balance, p.currency);
  const ref = p.number ? `proforma ${p.number}` : 'your order';
  const lines = [
    `Hello ${p.customer},`,
    p.tone === 'firm'
      ? `This is a reminder that ${amount} against ${ref} is still pending${p.ageDays ? ` (${p.ageDays} days)` : ''}. Please clear it today so we can keep your order moving.`
      : `Hope you are doing well. A small reminder: ${amount} against ${ref} is pending. Please let us know when we can expect it.`,
  ];
  if (p.upiLink) lines.push(`Pay by UPI: ${p.upiLink}`);
  if (p.bankLine) lines.push(`Bank transfer: ${p.bankLine}`);
  if (p.publicUrl) lines.push(`Proforma: ${p.publicUrl}`);
  lines.push(
    'If you have already paid, please share the UTR / reference and we will update it.',
  );
  lines.push(p.firmName ? `Thank you,\n${p.firmName}` : 'Thank you');
  return lines.join('\n');
}

/** GSTIN check without any GST portal call: format, check digit, state and PAN. */
export function checkGstin(raw: unknown) {
  const gstin = (typeof raw === 'string' ? raw : '').trim().toUpperCase();
  const v = validateGstin(gstin);
  if (!v.valid) return { gstin, valid: false, reason: v.reason ?? 'format' };
  const stateCode = v.stateCode ?? gstin.slice(0, 2);
  return {
    gstin,
    valid: true,
    stateCode,
    stateName: GST_STATES[stateCode] ?? null,
    pan: gstin.slice(2, 12),
    /** Same PAN can hold several registrations (one per state / business vertical). */
    entityNumber: gstin[12],
    note: 'Checked offline (format and check digit). It does not prove the GSTIN is active on the GST portal.',
  };
}
