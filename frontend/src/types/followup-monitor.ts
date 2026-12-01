export type ChainStoppedReason =
  | 'closed_stage'
  | 'stop_label'
  | 'ladder_finished'
  | 'cold_bucket'
  | 'handed_to_agent'
  | 'not_a_customer'
  | 'bot_only'
  | 'campaign_only'
  | 'channel_off'
  | 'template_limit'
  | 'personal_number'
  | 'blocked';
export type ChainBrokenReason =
  | 'number_followups_off'
  | 'window_blocked'
  | 'unexplained';
export type ChainReason = ChainStoppedReason | ChainBrokenReason;

export interface FollowupsMonitorSummary {
  coldLeads: number;
  scheduledToday: number;
  overdue: number;
  atRiskAutoLost: number;
  waitingOnAi: number;
  chainHealthy: number;
  /**
   * Silent 24h+, prior follow-up done, none scheduled, and the lead SHOULD still be followed up
   * (number follow-ups off / 24h window / unexplained). See chainBrokeReasons.
   */
  chainBroke?: number;
  /** Same silence, but the chain ended on purpose (closed stage, stop label, ladder done, cold). */
  chainStopped?: number;
  chainBrokeReasons?: Partial<Record<ChainBrokenReason, number>>;
  chainStoppedReasons?: Partial<Record<ChainStoppedReason, number>>;
  /** Org follow-up policy: no customer message for this many days = cold bucket. */
  coldAfterDays?: number;
  /** Phase 3N / 3B owner KPIs */
  eligibleOpen?: number;
  eligibleSilentNoPipeline?: number;
  windowBlocked?: number;
  leadsQualified?: number;
  leadsClosedOrJunk?: number;
  fusPending?: number;
  fusDone7d?: number;
  safetyNetCancelledAutoHeal?: number;
}

export interface ColdLeadRow {
  leadId: string;
  conversationId: string;
  leadName: string;
  customerPhone: string;
  channel: 'whatsapp' | 'instagram' | 'messenger';
  stageName: string | null;
  aiStatus: string;
  silentHours: number;
  followupCount: number;
  followupCompleted: number;
  hasScheduledFollowup: boolean;
  /** New engine: the lead's customer type (segment) label, null = not decided yet. */
  customerType: string | null;
  lastMessagePreview: string;
  lastMessageAt: string | null;
  lastSenderType: string;
  leadSummary: { label: string; value: string; fullWidth?: boolean }[];
  bucket: 'never_scheduled' | 'chain_broke' | 'outbound_only';
  /** Why an ended chain has no next follow-up (chain_broke bucket only). */
  chainReason?: ChainReason | null;
  leadValue: number;
}

export interface ColdLeadTimelineEvent {
  type: string;
  at: string;
  title: string;
  detail?: string;
}

export interface ColdLeadTimelineResponse {
  leadId: string;
  leadName: string;
  conversationId: string;
  timeline: ColdLeadTimelineEvent[];
}
