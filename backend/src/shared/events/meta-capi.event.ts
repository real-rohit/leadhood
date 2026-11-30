/**
 * In-process signals for the Meta Conversions API (Meta 360 WS3). Emitters need no import from the
 * meta-ads module (no module cycle): they raise the event on the global EventEmitter2 and
 * MetaCapiRealtimeService queues one delayed send for the org.
 */

/** Something Meta should hear about may have changed for this lead / org. */
export const META_CAPI_SIGNAL_EVENT = 'meta.capi.signal';

export type MetaCapiSignalReason =
  | 'lead_created'
  | 'stage_changed'
  | 'visit_form'
  | 'proforma_sent'
  | 'proforma_accepted'
  | 'payment_added'
  /** The sales ledger (modules/sales) recorded, changed or cancelled a sale on this lead. */
  | 'sale_recorded'
  | 'attribution'
  /** An ad lead's score became hot (Meta 360 C7): the optional HighIntent event. */
  | 'high_intent';

export interface MetaCapiSignalEvent {
  organizationId: string;
  /** When given, the send is queued only if this lead came from a Meta ad. */
  leadId?: string | null;
  reason: MetaCapiSignalReason;
}

/** A public page (site form, catalog link) saw a visitor that came from an ad click. */
export const META_WEB_CLICK_EVENT = 'meta.web.click';

export interface MetaWebClickEvent {
  organizationId: string;
  leadId?: string | null;
  /** Used to find the lead when the form's phone already belonged to one. */
  phone?: string | null;
  /** Raw click data from the browser: fbclid, fbc, fbp, utm_*, url (cleaned by the listener). */
  click: unknown;
  userAgent?: string | null;
  ip?: string | null;
  /** site_form | catalog */
  origin: string;
}
