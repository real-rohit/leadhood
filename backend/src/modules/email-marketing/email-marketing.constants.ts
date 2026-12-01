export const EMAIL_CAMPAIGNS_QUEUE = 'email-campaigns';

export type EmailCampaignJob = { organizationId: string; campaignId: string };

export const EMAIL_AI_OPERATION = 'marketing_email_draft';

/** Fixed sentences shown on a cold campaign that stopped (translated on web and app). */
export const COLD_STOP_REASONS = {
  sendingOff: 'Cold email sending is switched off on this server. The campaign is paused; nothing was sent.',
  notEnabled: 'Cold email is not switched on for this business. Turn it on in Email marketing settings, then resume.',
  complaint: 'Someone reported a mail as spam. The campaign is paused to protect your sender reputation.',
  bounces: 'More than 3% of mails bounced. The campaign is paused; check the list before you resume.',
} as const;
