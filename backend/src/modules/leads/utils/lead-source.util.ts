import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * Where a lead came from (§10br). Set once when the lead is created; an ad match later upgrades a
 * channel/import source to the ad, because the ad is what actually produced the enquiry.
 */
export const LEAD_SOURCES = [
  'meta_form', // Meta lead-form ad (instant form)
  'meta_ctwa', // Meta click-to-WhatsApp / Messenger / IG ad (referral)
  'indiamart',
  'whatsapp', // organic WhatsApp message
  'instagram',
  'messenger',
  'instagram_comment', // comment on an Instagram post that looked like an enquiry
  'facebook_comment', // comment on a Facebook Page post that looked like an enquiry
  'import', // bulk CSV/Excel import
  'manual', // created by a user / API
  'sandbox', // AI playground / simulator
  'website', // contact form on the org's Leadhood website
  'own_website', // enquiry form the Leadhood script adds to the org's own website (G7.5)
  'email', // mail to an org address on our own MX
  'web_capture', // read from a B2B directory page by the Leadhood Capture browser extension
  'linkedin', // accepted a LinkedIn connection request from the LinkedIn outreach queue
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  meta_form: 'Meta form ad',
  meta_ctwa: 'Meta click-to-WhatsApp ad',
  indiamart: 'IndiaMART',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  instagram_comment: 'Instagram comment',
  facebook_comment: 'Facebook comment',
  import: 'Import',
  manual: 'Manual',
  sandbox: 'Sandbox',
  website: 'Website',
  own_website: 'Own website',
  email: 'Email',
  web_capture: 'Web capture',
  linkedin: 'LinkedIn',
};

export function isLeadSource(value: unknown): value is LeadSource {
  return (
    typeof value === 'string' &&
    (LEAD_SOURCES as readonly string[]).includes(value)
  );
}

/** Source for a lead created from an inbound chat message. */
export function sourceForInboundChannel(
  channel: string | null | undefined,
  isLeadFormMessage: boolean,
): LeadSource {
  if (isLeadFormMessage) return 'meta_form';
  if (channel === 'instagram') return 'instagram';
  if (channel === 'messenger') return 'messenger';
  if (channel === 'email') return 'email';
  return 'whatsapp';
}

/** Ad sources win over everything else; an existing ad source is never replaced. */
export function sourceAfterAdMatch(
  current: string | null | undefined,
  adSource: 'meta_form' | 'meta_ctwa',
): LeadSource {
  if (current === 'meta_form' || current === 'meta_ctwa') return current;
  return adSource;
}

/**
 * Lead sources that are not a chat channel. In every "Lead Source" filter they sit next to
 * the WhatsApp numbers / Instagram / Messenger pages (which filter by the chat's origin).
 */
export const NON_CHANNEL_LEAD_SOURCES = [
  'indiamart',
  'import',
  'meta_form',
  'meta_ctwa',
  'manual',
  'web_capture',
  'linkedin',
] as const;

export function isNonChannelLeadSource(value: string): boolean {
  return (NON_CHANNEL_LEAD_SOURCES as readonly string[]).includes(value);
}

/**
 * SQL for a lead's effective source, given its `source` column: a known source as is,
 * anything else (empty, or a free-text import label like "easystone") counts as `import`.
 */
export function effectiveLeadSourceSql(sourceColumn: SQL | AnyColumn): SQL<string> {
  return sql<string>`(CASE WHEN ${sourceColumn} IN (${sql.join(
    LEAD_SOURCES.map((s) => sql`${s}`),
    sql`, `,
  )}) THEN ${sourceColumn} ELSE 'import' END)`;
}
