import type { SaleSource } from '../../../core/database/schema/sales.js';

/** Sales that mark leads Won within this window go out as one message. */
export const WON_NOTICE_WINDOW_MS = 10 * 60_000;
/** Lines in a grouped message before "+N more". */
export const WON_NOTICE_MAX_LINES = 8;

/** One sale as the owner reads it. */
export interface WonNoticeItem {
  saleId: string;
  leadId: string;
  mode: 'won' | 'proposed';
  leadName: string;
  value: number | null;
  currency: string;
  valueStanding: string;
  products: string[];
  soldBy: string | null;
  source: SaleSource | string;
  via?: string | null;
  sourceLabel?: string | null;
}

export interface WonNoticeMessage {
  title: string;
  text: string;
  /** Web path the bell opens. */
  path: string;
}

export function money(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency || ''} ${Math.round(value)}`.trim();
  }
}

/** "₹1,20,000", "about ₹40,000 (estimated)" or "amount missing". */
export function amountText(i: Pick<WonNoticeItem, 'value' | 'currency' | 'valueStanding'>): string {
  if (i.value === null || !(i.value > 0) || i.valueStanding === 'missing')
    return 'amount missing';
  const m = money(i.value, i.currency);
  return i.valueStanding === 'estimated' ? `about ${m} (estimated)` : m;
}

/** Where the sale came from, in words. */
export function sourceText(i: Pick<WonNoticeItem, 'source' | 'via' | 'sourceLabel'>): string {
  const ref = i.sourceLabel ? ` ${i.sourceLabel}` : '';
  switch (i.source) {
    case 'form_entry':
      return 'form / group entry';
    case 'proforma':
      return `proforma${ref}`;
    case 'trade_deal':
      return `trade deal${ref}`;
    case 'import':
      return 'import';
    case 'manual':
      return i.via === 'mark_as_customer' ? 'mark as customer' : 'added by hand';
    default:
      return String(i.source || 'sale');
  }
}

function productText(products: string[]): string {
  const names = products.filter(Boolean);
  if (!names.length) return 'not given';
  return names.length > 3
    ? `${names.slice(0, 3).join(', ')} +${names.length - 3}`
    : names.join(', ');
}

/** The bell + WhatsApp text for one flush. Pure; English (owner rule: app text in English). */
export function buildWonNotice(items: WonNoticeItem[], appUrl: string): WonNoticeMessage | null {
  if (!items.length) return null;
  const base = appUrl.replace(/\/+$/, '');
  if (items.length === 1) {
    const i = items[0];
    const won = i.mode === 'won';
    const path = won
      ? `/dashboard/leads/${i.leadId}`
      : `/dashboard/sales?open=${i.saleId}`;
    const lines = [
      won ? `✅ *Sale marked a lead Won*` : `🟡 *Sale recorded: confirm to mark Won*`,
      `Lead: ${i.leadName || 'Unnamed'}`,
      `Amount: ${amountText(i)}`,
      `Product: ${productText(i.products)}`,
      `Sold by: ${i.soldBy || 'not given'}`,
      `From: ${sourceText(i)}`,
      won ? `Open the lead: ${base}${path}` : `Confirm or dismiss: ${base}${path}`,
    ];
    if (won)
      lines.push(
        'Not right? Open the lead and move it back to its earlier stage.',
      );
    return {
      title: won
        ? `Sale marked Won: ${i.leadName || 'Unnamed'}`
        : `Confirm Won: ${i.leadName || 'Unnamed'}`,
      text: lines.join('\n'),
      path,
    };
  }
  const wonCount = items.filter((i) => i.mode === 'won').length;
  const proposed = items.length - wonCount;
  const head =
    proposed === 0
      ? `✅ *${items.length} sales marked leads Won*`
      : wonCount === 0
        ? `🟡 *${items.length} sales wait for you to mark Won*`
        : `✅ *${items.length} sales: ${wonCount} marked Won, ${proposed} to confirm*`;
  const shown = items.slice(0, WON_NOTICE_MAX_LINES).map(
    (i, n) =>
      `${n + 1}. ${i.leadName || 'Unnamed'}: ${amountText(i)}, ${productText(i.products)}, by ${i.soldBy || 'not given'}, from ${sourceText(i)}${i.mode === 'proposed' ? ' (to confirm)' : ''}`,
  );
  const more =
    items.length > WON_NOTICE_MAX_LINES
      ? [`+${items.length - WON_NOTICE_MAX_LINES} more`]
      : [];
  const path = proposed ? '/dashboard/sales?winState=proposed' : '/dashboard/sales';
  return {
    title:
      proposed === 0
        ? `${items.length} sales marked leads Won`
        : `${items.length} sales to check`,
    text: [
      head,
      ...shown,
      ...more,
      `Open Sales: ${base}${path}`,
      ...(wonCount
        ? ['Not right? Open the lead and move it back to its earlier stage.']
        : []),
    ].join('\n'),
    path,
  };
}
