/**
 * G8.1 offline campaigns: the kinds a small business runs, the WhatsApp message their QR code
 * opens, and what the numbers say per rupee spent.
 */

export const CAMPAIGN_KINDS = [
  'newspaper',
  'hoarding',
  'exhibition',
  'vehicle',
  'visiting_card',
  'flyer',
  'product_tag',
  'shop_board',
  'radio_tv',
  'other',
] as const;
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];

/** How a customer would name it in a message ("I saw your newspaper ad"). */
const SEEN_AS: Record<CampaignKind, string> = {
  newspaper: 'newspaper ad',
  hoarding: 'hoarding',
  exhibition: 'stall at the exhibition',
  vehicle: 'vehicle',
  visiting_card: 'visiting card',
  flyer: 'flyer',
  product_tag: 'product tag',
  shop_board: 'shop board',
  radio_tv: 'ad',
  other: 'ad',
};

/** The message the QR code fills in on WhatsApp (the ref code is added after it). */
export function campaignMessage(
  kind: CampaignKind,
  businessName: string | null,
): string {
  const to = businessName?.trim() ? `Hi ${businessName.trim()}` : 'Hi';
  return `${to}, I saw your ${SEEN_AS[kind]} and would like to know more`;
}

export interface CampaignNumbers {
  scans: number;
  enquiries: number;
  won: number;
  revenue: number;
}

export interface CampaignResult extends CampaignNumbers {
  /** Null when nothing was spent or nothing came in yet. */
  costPerEnquiry: number | null;
  costPerSale: number | null;
  /** Revenue per rupee spent, e.g. 4.2 = ₹4.2 back for each ₹1. Null without a cost. */
  returnPerRupee: number | null;
  /** Share of scans that became an enquiry (0–1); null without scans. */
  scanToEnquiry: number | null;
}

const round = (n: number, digits = 0) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

export function campaignResult(
  costInr: number,
  n: CampaignNumbers,
): CampaignResult {
  return {
    ...n,
    costPerEnquiry:
      costInr > 0 && n.enquiries ? round(costInr / n.enquiries) : null,
    costPerSale: costInr > 0 && n.won ? round(costInr / n.won) : null,
    returnPerRupee: costInr > 0 ? round(n.revenue / costInr, 1) : null,
    // Scans are counted once per visitor an hour, so this can't pass 100% by much; cap it.
    scanToEnquiry: n.scans
      ? Math.min(1, round(n.enquiries / n.scans, 2))
      : null,
  };
}

/** Totals over several campaigns (the same maths, on the sums). */
export function campaignTotals(
  rows: { costInr: number; numbers: CampaignNumbers }[],
): CampaignResult & { costInr: number } {
  const sum = rows.reduce(
    (acc, r) => ({
      costInr: acc.costInr + r.costInr,
      scans: acc.scans + r.numbers.scans,
      enquiries: acc.enquiries + r.numbers.enquiries,
      won: acc.won + r.numbers.won,
      revenue: acc.revenue + r.numbers.revenue,
    }),
    { costInr: 0, scans: 0, enquiries: 0, won: 0, revenue: 0 },
  );
  return { costInr: sum.costInr, ...campaignResult(sum.costInr, sum) };
}
