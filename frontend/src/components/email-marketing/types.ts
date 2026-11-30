import type { AppKey, AppT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';

export type EmailBlock = { id?: string; type: string } & Record<string, any>;

export type CampaignStats = {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
  replied: number;
};

export type CampaignRow = {
  id: string;
  name: string;
  status: string;
  subject: string;
  audienceId: string | null;
  audienceName?: string | null;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdById: string | null;
  createdAt: string;
  lastError?: string | null;
  /** cold = to a Prospecting list, with the cold rules (sending window, warm-up cap, follow-ups). */
  kind?: 'standard' | 'cold';
  stats: CampaignStats;
};

/** A cold campaign's follow-up, sent afterDays after the previous mail to people who did not reply. */
export type FollowupStep = { afterDays: number; subject: string; blocks: EmailBlock[] };

export type Campaign = CampaignRow & {
  goal: string | null;
  preheader: string;
  blocks: EmailBlock[];
  fromAddressId: string | null;
  fromName: string | null;
  replyTo: string | null;
  templateId: string | null;
  lastTestAt: string | null;
  steps?: FollowupStep[];
  problems: string[];
};

export type Template = {
  id: string;
  name: string;
  subject: string;
  preheader: string;
  blocks: EmailBlock[];
  archivedAt: string | null;
  updatedAt: string;
};

export type Audience = {
  id: string;
  name: string;
  description: string | null;
  source: 'filter' | 'segment' | 'tag' | 'csv' | 'prospect_list';
  prospectListId?: string | null;
  leadQuery: Record<string, string>;
  filterSpec: { filters: unknown[]; logic: 'AND' | 'OR'; explanation?: string } | null;
  consentMode: 'opt_out' | 'opt_in_only' | null;
  contactCount: number | null;
  updatedAt: string;
};

export type FromAddress = { id: string; address: string; displayName: string | null };

export type Overview = {
  settings: {
    businessName: string;
    postalAddress: string;
    footerNote: string;
    defaultFromAddressId: string | null;
    sendRatePerMinute: number;
    consentMode: 'opt_out' | 'opt_in_only';
    coldEnabled?: boolean;
  };
  fromAddresses: FromAddress[];
  canSend: boolean;
  mergeFields: string[];
};

export type AudienceCount = {
  matched: number;
  sendable: number;
  skipReasons: Record<string, number>;
  sample: Array<{ leadId: string | null; name: string | null; email: string | null }>;
};

export const STATUS_COLOR: Record<string, string> = {
  draft: 'neutral',
  scheduled: 'info',
  sending: 'primary',
  paused: 'caution',
  sent: 'success',
  cancelled: 'danger',
  failed: 'danger',
};

const STATUS_KEYS: Record<string, AppKey> = {
  draft: 'webEmailMarketing.status.draft',
  scheduled: 'webEmailMarketing.status.scheduled',
  sending: 'webEmailMarketing.status.sending',
  paused: 'webEmailMarketing.status.paused',
  sent: 'webEmailMarketing.status.sent',
  cancelled: 'webEmailMarketing.status.cancelled',
  failed: 'webEmailMarketing.status.failed',
};

export function campaignStatusLabel(t: AppT, status: string): string {
  return STATUS_KEYS[status] ? t(STATUS_KEYS[status]) : status;
}

const SKIP_KEYS: Record<string, AppKey> = {
  no_email: 'webEmailMarketing.skip.no_email',
  invalid_email: 'webEmailMarketing.skip.invalid_email',
  duplicate: 'webEmailMarketing.skip.duplicate',
  unsubscribed: 'webEmailMarketing.skip.unsubscribed',
  suppressed: 'webEmailMarketing.skip.suppressed',
  no_consent: 'webEmailMarketing.skip.no_consent',
  cancelled: 'webEmailMarketing.skip.cancelled',
};

export function skipReasonLabel(t: AppT, reason: string): string {
  return SKIP_KEYS[reason] ? t(SKIP_KEYS[reason]) : reason;
}

const PROBLEM_KEYS: Record<string, AppKey> = {
  no_subject: 'webEmailMarketing.problem.no_subject',
  no_content: 'webEmailMarketing.problem.no_content',
  no_audience: 'webEmailMarketing.problem.no_audience',
  no_from_address: 'webEmailMarketing.problem.no_from_address',
  no_postal_address: 'webEmailMarketing.problem.no_postal_address',
  no_business_name: 'webEmailMarketing.problem.no_business_name',
  prospect_audience_cold_only: 'webColdEmail.problem.prospect_audience_cold_only',
  cold_audience: 'webColdEmail.problem.cold_audience',
  cold_not_enabled: 'webColdEmail.problem.cold_not_enabled',
  cold_domain: 'webColdEmail.problem.cold_domain',
  cold_blocks: 'webColdEmail.problem.cold_blocks',
  cold_links: 'webColdEmail.problem.cold_links',
  cold_sending_off: 'webColdEmail.problem.cold_sending_off',
};

export function problemLabel(t: AppT, code: string): string {
  return PROBLEM_KEYS[code] ? t(PROBLEM_KEYS[code]) : code;
}

export function pct(n: number, d: number): string {
  return d ? `${Math.round((n / d) * 1000) / 10}%` : '–';
}

export function errorMessage(err: unknown, fallback: string): string {
  const e = err as { message?: string; response?: { data?: { message?: string | { message?: string } } } };
  const m = e?.response?.data?.message;
  // Server messages are fixed English sentences; show them in the reader's language.
  if (typeof m === 'string') return translateServerText(m);
  if (m && typeof m === 'object' && typeof m.message === 'string') return translateServerText(m.message);
  return e?.message || fallback;
}
