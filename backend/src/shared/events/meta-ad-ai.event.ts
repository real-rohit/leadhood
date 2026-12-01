/**
 * In-process signals for ad lead scoring (Meta 360 C7). Raised on the global EventEmitter2 so the
 * AI reply engine and the lead routing rules need no import from the meta-ads module (no cycle).
 */

/** Something about an ad lead changed (a chat turn, a stage move): score it again soon. */
export const META_AD_LEAD_TOUCHED_EVENT = 'meta.ad.lead.touched';

export interface MetaAdLeadTouchedEvent {
  organizationId: string;
  leadId: string;
}

/** An ad lead's score crossed the hot line for the first time. */
export const META_AD_LEAD_HOT_EVENT = 'meta.ad.lead.hot';

export interface MetaAdLeadHotEvent {
  organizationId: string;
  leadId: string;
  score: number;
  /** Top reasons in plain English, strongest first. */
  reasons: string[];
}
