/**
 * Email step of follow-up campaigns (followup_campaigns.channel = 'email', migration 0373).
 * The email-marketing module registers the sender at start-up, so FollowupsModule does not import
 * it (no module cycle). Unset (e.g. in specs) = the email step is skipped with outcome
 * `email_channel_unavailable`.
 */
export type FollowupEmailSend = (p: {
  organizationId: string;
  leadId: string;
  followupCampaignId: string;
  emailTemplateId: string | null;
}) => Promise<{ ok: boolean; outcome: string }>;

let handler: FollowupEmailSend | null = null;

export const followupEmailChannel = {
  set(fn: FollowupEmailSend | null) {
    handler = fn;
  },
  get(): FollowupEmailSend | null {
    return handler;
  },
};

export type FollowupChannel = 'whatsapp' | 'email';

export function normalizeFollowupChannel(value: unknown): FollowupChannel {
  return value === 'email' ? 'email' : 'whatsapp';
}
