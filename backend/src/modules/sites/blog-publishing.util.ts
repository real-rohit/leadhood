import { createHash } from 'node:crypto';
import type { SitePostShare } from '../../core/database/schema/sites.js';

/**
 * G11.4: how a business publishes its blog (kept in organizations.settings.blogPublishing).
 * - mainAddress: where Google should treat the article as living when it is on both the Leadhood
 *   site and the business's own website: the other copy points there (canonical).
 * - redirectToWebsite (G11.5): when the website is the main address, the Leadhood page of a post
 *   that is live there sends readers on to it (one address per post); on by default.
 * - websiteMode: on "Publish", leave a draft on the website (default) or publish it there too.
 * - webhookUrl/webhookSecret: a developer's address told about published, updated and
 *   unpublished posts (signed with the secret).
 */
export interface BlogPublishing {
  mainAddress: 'website' | 'ventaiq';
  redirectToWebsite: boolean;
  websiteMode: 'draft' | 'publish';
  webhookUrl: string | null;
  webhookSecret: string | null;
}

export function blogPublishing(settings: unknown): BlogPublishing {
  const raw =
    settings && typeof settings === 'object'
      ? ((settings as Record<string, unknown>).blogPublishing as
          Record<string, unknown> | undefined)
      : undefined;
  const str = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim() : null;
  return {
    mainAddress: raw?.mainAddress === 'ventaiq' ? 'ventaiq' : 'website',
    redirectToWebsite: raw?.redirectToWebsite !== false,
    websiteMode: raw?.websiteMode === 'publish' ? 'publish' : 'draft',
    webhookUrl: str(raw?.webhookUrl),
    webhookSecret: str(raw?.webhookSecret),
  };
}

type SiteShare = Extract<SitePostShare, { externalId: string }>;

/** A copy of the post on the business's own website (not a social post). */
export const isSiteCopy = (x: SitePostShare): x is SiteShare =>
  'externalId' in x && Boolean(x.kind);

/** The website copy that is live, with its address (the newest one). */
export function liveWebsiteCopy(shared: SitePostShare[]): SiteShare | null {
  const copies = shared.filter(isSiteCopy);
  const live = copies.filter((c) => c.published && c.link);
  return live.length ? live[live.length - 1] : null;
}

/**
 * The canonical of the Leadhood copy: the post's own setting first; else, when articles live on
 * the website and the website copy is live, that copy's address.
 */
export function ventaiqCanonical(
  own: string | undefined,
  shared: SitePostShare[],
  publishing: BlogPublishing,
): string | undefined {
  if (own) return own;
  if (publishing.mainAddress !== 'website') return undefined;
  return liveWebsiteCopy(shared)?.link ?? undefined;
}

/**
 * G11.5: where the Leadhood page of a post sends readers instead: its live website copy, when
 * the website is the main address, redirecting is on and the post names no other main address
 * (an imported post names that copy itself).
 */
export function websiteRedirect(
  own: string | undefined,
  shared: SitePostShare[],
  publishing: BlogPublishing,
): string | null {
  if (publishing.mainAddress !== 'website' || !publishing.redirectToWebsite)
    return null;
  const link = liveWebsiteCopy(shared)?.link;
  if (!link || !/^https:\/\//.test(link)) return null;
  // A post that names another main address keeps its page (imported posts name this one).
  return own && own !== link ? null : link;
}

/** IndexNow's key for a Leadhood site: fixed per site, public by design (served at /indexnow.txt). */
export const indexNowKey = (siteId: string) =>
  createHash('sha256')
    .update(`ventaiq-indexnow:${siteId}`)
    .digest('hex')
    .slice(0, 32);

/** G11.5: a short fingerprint of a post's text (an imported post's text unchanged since import?). */
export const postTextHash = (html: string) =>
  createHash('sha256').update(html).digest('hex').slice(0, 24);

/**
 * G11.5: what an update sends for an imported post: its text only once it was changed in
 * Leadhood, and never the summary as the SEO description (the site's own description stays).
 */
export function importedExport(
  share: Pick<SiteShare, 'imported' | 'importedText'> | null | undefined,
  bodyHtml: string,
): { keepText: boolean; summaryAsDescription: boolean } {
  if (!share?.imported) return { keepText: false, summaryAsDescription: true };
  return {
    keepText: Boolean(
      share.importedText && share.importedText === postTextHash(bodyHtml),
    ),
    summaryAsDescription: false,
  };
}
