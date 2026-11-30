/** Owner's 09:00 trading brief on WhatsApp (spec section 19). English, one message. Pure. */
export interface DailyBriefInput {
  dayKey: string;
  enquiries: number;
  rfqsSent: number;
  quotesIn: number;
  customerQuotes: number;
  dealsWon: number;
  margin: number;
  approvalsPending: number;
  stuck: { dealNo: number; stage: string; hours: number }[];
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function dailyBriefText(b: DailyBriefInput): string {
  const lines = [
    `Trading brief for ${b.dayKey}`,
    `Enquiries: ${b.enquiries} · RFQs sent: ${b.rfqsSent} · Vendor quotes: ${b.quotesIn} · Customer quotes: ${b.customerQuotes}`,
    `Deals won: ${b.dealsWon} · Margin: ${inr(b.margin)}`,
    `Approvals waiting: ${b.approvalsPending}`,
  ];
  if (b.stuck.length) {
    lines.push(
      `Stuck: ${b.stuck
        .slice(0, 3)
        .map((s) => `#${s.dealNo} ${s.stage} ${s.hours >= 48 ? `${Math.floor(s.hours / 24)} days` : `${Math.round(s.hours)} h`}`)
        .join(', ')}`,
    );
  }
  return lines.join('\n');
}

/** Is it the brief hour in the org's zone? (`hour` from zonedParts.) */
export function isBriefHour(hour: number, briefHour = 9): boolean {
  return hour === briefHour;
}
