import type { BriefSearch } from '../../website-check/search-console.util.js';
import type { WeeklyBriefSummary } from '../../../core/database/schema/marketing_growth.js';
import type { PerformanceTotals } from './social-performance.service.js';

/**
 * Account check (G1.3): plain rules over the business's own data, each with the one thing
 * to do about it. Returned as ids + numbers; the web app words them in the user's language.
 */
export type AuditLevel = 'critical' | 'warn' | 'tip';

export interface AuditFinding {
  id: string;
  level: AuditLevel;
  params?: Record<string, string | number>;
  /** Where the fix is done in the app. */
  href: string;
}

export interface AuditInput {
  channels: { channel: string; name: string; connected: boolean }[];
  trackedLinks: boolean;
  linkNumber: string | null;
  publishedLast30: number;
  videoPostsLast30: number;
  socialProofPostsLast30: number;
  failedLast7: number;
  waitingApprovalOver48h: number;
  productsWithPhoto: number;
  approvedReviews: number;
  marketingPhotos: number;
  profileFilled: boolean;
  /** null = no website yet. */
  websitePublished: boolean | null;
  aiConfigured: boolean;
  aiPostsEver: number;
  /** Sum of daily follower gains over 30 days; null = no Instagram insights. */
  igFollowerGain30: number | null;
}

const SETTINGS = '/dashboard/social?tab=settings';

export function auditFindings(i: AuditInput): AuditFinding[] {
  const out: AuditFinding[] = [];
  const connected = i.channels.filter((c) => c.connected);

  if (!connected.length)
    out.push({ id: 'no_accounts', level: 'critical', href: SETTINGS });
  for (const c of i.channels.filter((ch) => !ch.connected)) {
    out.push({
      id: 'account_disconnected',
      level: 'critical',
      params: { name: c.name, channel: c.channel },
      href: SETTINGS,
    });
  }
  if (!i.profileFilled) {
    out.push({
      id: 'profile_missing',
      level: 'warn',
      href: '/dashboard/ai-orchestration',
    });
  }
  if (i.trackedLinks && !i.linkNumber) {
    out.push({ id: 'no_link_number', level: 'warn', href: SETTINGS });
  }
  if (!i.trackedLinks)
    out.push({ id: 'links_off', level: 'tip', href: SETTINGS });
  if (connected.length && i.publishedLast30 < 4) {
    out.push({
      id: 'post_more',
      level: 'warn',
      params: { n: i.publishedLast30 },
      href: '/dashboard/social?tab=ai',
    });
  }
  if (i.failedLast7 > 0) {
    out.push({
      id: 'failed_posts',
      level: 'warn',
      params: { n: i.failedLast7 },
      href: '/dashboard/social?tab=posts',
    });
  }
  if (i.waitingApprovalOver48h > 0) {
    out.push({
      id: 'waiting_approval',
      level: 'warn',
      params: { n: i.waitingApprovalOver48h },
      href: '/dashboard/social?tab=posts',
    });
  }
  if (i.productsWithPhoto === 0) {
    out.push({
      id: 'no_product_photos',
      level: 'warn',
      href: '/dashboard/products',
    });
  }
  if (!i.aiConfigured) {
    out.push({
      id: 'ai_not_set',
      level: 'warn',
      href: '/dashboard/ai-orchestration',
    });
  }
  if (i.publishedLast30 >= 4 && i.videoPostsLast30 === 0) {
    out.push({
      id: 'no_video',
      level: 'tip',
      href: '/dashboard/social?tab=videos',
    });
  }
  if (
    i.approvedReviews > 0 &&
    i.publishedLast30 >= 4 &&
    i.socialProofPostsLast30 === 0
  ) {
    out.push({
      id: 'no_social_proof',
      level: 'tip',
      href: '/dashboard/social?tab=ai',
    });
  }
  if (i.approvedReviews === 0) {
    out.push({
      id: 'no_reviews',
      level: 'tip',
      href: '/dashboard/ai-orchestration',
    });
  }
  if (i.marketingPhotos < 3) {
    out.push({
      id: 'few_photos',
      level: 'tip',
      params: { n: i.marketingPhotos },
      href: '/dashboard/marketing-materials',
    });
  }
  if (i.websitePublished !== true) {
    out.push({
      id: i.websitePublished === null ? 'no_website' : 'website_unpublished',
      level: 'tip',
      href: '/dashboard/website',
    });
  }
  if (i.aiConfigured && i.aiPostsEver === 0 && connected.length) {
    out.push({
      id: 'try_ai_planner',
      level: 'tip',
      href: '/dashboard/social?tab=ai',
    });
  }
  if (i.igFollowerGain30 !== null && i.igFollowerGain30 < 0) {
    out.push({
      id: 'followers_down',
      level: 'tip',
      params: { n: -i.igFollowerGain30 },
      href: '/dashboard/social?tab=performance',
    });
  }
  return out;
}

/** 100 = nothing to fix. Critical −25, warning −10, tip −3. */
export function auditScore(findings: AuditFinding[]): number {
  const cost = { critical: 25, warn: 10, tip: 3 } as const;
  return Math.max(0, 100 - findings.reduce((sum, f) => sum + cost[f.level], 0));
}

export interface BriefMetrics {
  current: PerformanceTotals;
  previous: PerformanceTotals;
  topPost: {
    caption: string;
    enquiries: number;
    won: number;
    reach: number;
  } | null;
  bestChannel: { channel: string; enquiries: number; reach: number } | null;
  bestFormat: { label: string; enquiries: number } | null;
  bestHours: number[];
  website: { enquiries: number; won: number; revenue: number };
  /** Google search (G7.4), when Search Console is connected: last 7 days of data vs the 7 before. */
  search?: BriefSearch | null;
}

const inr = (n: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(n);
const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const change = (cur: number, prev: number) =>
  prev === cur
    ? 'same as last week'
    : `${cur > prev ? 'up' : 'down'} from ${prev} last week`;

/** Plain wording from the numbers alone: used when the org's AI is unavailable or over budget. */
export function templateBrief(
  m: BriefMetrics,
  actions: string[],
): WeeklyBriefSummary {
  const c = m.current;
  const headline =
    c.enquiries || c.won
      ? `This week your posts brought ${c.enquiries} enquir${c.enquiries === 1 ? 'y' : 'ies'} (${change(c.enquiries, m.previous.enquiries)}) and ${c.won} sale${c.won === 1 ? '' : 's'} worth ${inr(c.revenue)}.`
      : `This week: ${c.posts} post${c.posts === 1 ? '' : 's'} published, ${c.clicks} WhatsApp link click${c.clicks === 1 ? '' : 's'}, no enquiries yet.`;

  const worked: string[] = [];
  if (m.topPost) {
    worked.push(
      `Best post: "${clip(m.topPost.caption, 70)}" — ${m.topPost.enquiries} enquir${m.topPost.enquiries === 1 ? 'y' : 'ies'}${m.topPost.reach ? `, reached ${m.topPost.reach}` : ''}.`,
    );
  }
  if (m.bestChannel && (m.bestChannel.enquiries || m.bestChannel.reach)) {
    const e = m.bestChannel.enquiries;
    worked.push(
      `${m.bestChannel.channel[0].toUpperCase()}${m.bestChannel.channel.slice(1)} did best (${e} enquir${e === 1 ? 'y' : 'ies'}).`,
    );
  }
  if (m.website.enquiries)
    worked.push(
      `Your website brought ${m.website.enquiries} enquir${m.website.enquiries === 1 ? 'y' : 'ies'}.`,
    );

  const search = m.search;
  if (search && search.clicks > 0 && search.clicks >= search.previousClicks)
    worked.splice(
      1,
      0,
      `${search.clicks} visits from Google search (${change(search.clicks, search.previousClicks)})${search.topQuery ? `; top search: "${clip(search.topQuery, 40)}"` : ''}.`,
    );

  const improve: string[] = [];
  if (
    search &&
    search.previousClicks >= 20 &&
    search.clicks <= search.previousClicks * 0.7
  )
    improve.push(
      `Clicks from Google fell to ${search.clicks} (from ${search.previousClicks}). See Website → Google search.`,
    );
  if (c.posts === 0) improve.push('Nothing was published this week.');
  else if (c.posts < 3)
    improve.push(
      `Only ${c.posts} post${c.posts === 1 ? '' : 's'} this week; 3–4 keeps you visible.`,
    );
  if (c.clicks > 0 && c.enquiries === 0)
    improve.push(
      'People clicked your WhatsApp links but didn’t message — make the next step clearer.',
    );
  if (m.previous.reach > 0 && c.reach < m.previous.reach * 0.7)
    improve.push(`Instagram reach fell (${c.reach} vs ${m.previous.reach}).`);

  const todo = [...actions];
  if (m.bestFormat && m.bestFormat.enquiries > 0)
    todo.unshift(
      `Make another "${m.bestFormat.label}" post — it brought the most enquiries.`,
    );
  if (m.bestHours.length)
    todo.push(
      `Post around ${m.bestHours.map((h) => `${h}:00`).join(' or ')} — when your posts reach the most people.`,
    );
  return {
    headline,
    worked: worked.slice(0, 3),
    improve: improve.slice(0, 3),
    actions: todo.slice(0, 3),
  };
}

/** Monday 00:00 UTC of the week containing `d`, as YYYY-MM-DD. */
export function weekStartUtc(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7; // 0 = Monday
  const monday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day),
  );
  return monday.toISOString().slice(0, 10);
}
