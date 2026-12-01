/** WhatsApp webhook fields the Leadhood Meta app must be subscribed to. */
export const META_WHATSAPP_WEBHOOK_FIELDS = [
  'messages',
  'message_template_status_update',
  'message_template_quality_update',
  'template_category_update',
  'phone_number_quality_update',
  'phone_number_name_update',
  'account_update',
  'account_review_update',
  'account_alerts',
] as const;

export type MetaHealthEvent = { type: string; at: string; detail: string };

/** Saved on whatsapp_instances.health for WhatsApp Cloud API numbers. */
export type MetaCloudNumberHealth = {
  /** GREEN (high) / YELLOW (medium) / RED (low) / UNKNOWN. */
  qualityRating: string | null;
  /** TIER_250 / TIER_1K / TIER_10K / TIER_100K / TIER_UNLIMITED. */
  messagingLimitTier: string | null;
  /** Display name review: APPROVED / PENDING_REVIEW / DECLINED / AVAILABLE_WITHOUT_REVIEW / EXPIRED / NONE. */
  nameStatus: string | null;
  verifiedName: string | null;
  /** CONNECTED / FLAGGED / RESTRICTED / BANNED / PENDING / DISCONNECTED … */
  numberStatus: string | null;
  /** STANDARD / HIGH. */
  throughput: string | null;
  /** AVAILABLE / LIMITED / BLOCKED (Meta's own "can this number send"). */
  canSendMessage: string | null;
  accountReviewStatus: string | null;
  businessVerificationStatus: string | null;
  /** Account ban state from account_update: SCHEDULE_FOR_DISABLE / DISABLE / REINSTATE. */
  banState: string | null;
  /** Active restrictions from account_update (e.g. RESTRICTED_ADD_PHONE_NUMBER_ACTION). */
  restrictions: Array<{ type: string; expiresAt: string | null }>;
  /** Newest first, at most 10. */
  events: MetaHealthEvent[];
};

export function emptyMetaHealth(): MetaCloudNumberHealth {
  return {
    qualityRating: null,
    messagingLimitTier: null,
    nameStatus: null,
    verifiedName: null,
    numberStatus: null,
    throughput: null,
    canSendMessage: null,
    accountReviewStatus: null,
    businessVerificationStatus: null,
    banState: null,
    restrictions: [],
    events: [],
  };
}

const up = (v: unknown): string | null => {
  const s = String(v ?? '').trim().toUpperCase();
  return s || null;
};

const TIER_ORDER = ['TIER_50', 'TIER_250', 'TIER_1K', 'TIER_2K', 'TIER_10K', 'TIER_100K', 'TIER_UNLIMITED'];

/** "TIER_1K" → "1,000 customers / 24 hours". */
export function messagingLimitLabel(tier: string | null | undefined): string | null {
  const t = up(tier);
  if (!t) return null;
  const map: Record<string, string> = {
    TIER_50: '50',
    TIER_250: '250',
    TIER_1K: '1,000',
    TIER_2K: '2,000',
    TIER_10K: '10,000',
    TIER_100K: '100,000',
  };
  if (t === 'TIER_UNLIMITED' || t === 'UNLIMITED') return 'Unlimited';
  return map[t] ? `${map[t]} customers / 24 hours` : t;
}

/** Health from the two Graph reads; events and webhook-only fields are kept from `previous`. */
export function healthFromGraph(
  phone: Record<string, any> | null,
  waba: Record<string, any> | null,
  previous?: MetaCloudNumberHealth | null,
): MetaCloudNumberHealth {
  const base = { ...emptyMetaHealth(), ...(previous || {}) };
  const p = phone || {};
  const w = waba || {};
  return {
    ...base,
    qualityRating: up(p.quality_rating) ?? base.qualityRating,
    messagingLimitTier:
      up(p.messaging_limit_tier) ?? up(w.whatsapp_business_manager_messaging_limit) ?? base.messagingLimitTier,
    nameStatus: up(p.name_status) ?? base.nameStatus,
    verifiedName: p.verified_name ? String(p.verified_name) : base.verifiedName,
    numberStatus: up(p.status) ?? base.numberStatus,
    throughput: up(p.throughput?.level) ?? base.throughput,
    canSendMessage:
      up(p.health_status?.can_send_message) ?? up(w.health_status?.can_send_message) ?? base.canSendMessage,
    accountReviewStatus: up(w.account_review_status) ?? base.accountReviewStatus,
    businessVerificationStatus: up(w.business_verification_status) ?? base.businessVerificationStatus,
  };
}

function withEvent(health: MetaCloudNumberHealth, type: string, detail: string): MetaCloudNumberHealth {
  return {
    ...health,
    events: [{ type, at: new Date().toISOString(), detail }, ...(health.events || [])].slice(0, 10),
  };
}

/**
 * Apply one webhook change to saved health. Returns null for a field we do not track.
 * Fields: phone_number_quality_update, phone_number_name_update, account_update,
 * account_review_update, account_alerts.
 */
export function applyMetaHealthEvent(
  previous: MetaCloudNumberHealth | null,
  field: string,
  value: any,
): MetaCloudNumberHealth | null {
  const health = { ...emptyMetaHealth(), ...(previous || {}) };
  if (field === 'phone_number_quality_update') {
    const event = up(value?.event) || 'UPDATE';
    const limit = up(value?.current_limit);
    const next = { ...health };
    if (limit) next.messagingLimitTier = limit;
    if (event === 'FLAGGED') {
      next.numberStatus = 'FLAGGED';
      next.qualityRating = 'RED';
    } else if (event === 'UNFLAGGED') {
      next.numberStatus = 'CONNECTED';
      if (next.qualityRating === 'RED') next.qualityRating = 'YELLOW';
    }
    const oldLimit = up(value?.old_limit) || health.messagingLimitTier;
    const detail =
      event === 'FLAGGED'
        ? 'Quality is low: Meta flagged the number.'
        : event === 'UNFLAGGED'
          ? 'Quality recovered: the number is no longer flagged.'
          : event === 'DOWNGRADE'
            ? `Messaging limit went down${oldLimit ? ` from ${messagingLimitLabel(oldLimit)}` : ''} to ${messagingLimitLabel(limit) || 'a lower tier'}.`
            : event === 'UPGRADE'
              ? `Messaging limit went up to ${messagingLimitLabel(limit) || 'a higher tier'}.`
              : `Messaging limit is ${messagingLimitLabel(limit) || 'unchanged'}.`;
    return withEvent(next, `quality_${event.toLowerCase()}`, detail);
  }
  if (field === 'phone_number_name_update') {
    const decision = up(value?.decision) || 'UPDATE';
    const name = String(value?.requested_verified_name || '').trim();
    const reason = String(value?.rejection_reason || '').trim();
    const next = { ...health };
    if (decision === 'APPROVED') {
      next.nameStatus = 'APPROVED';
      if (name) next.verifiedName = name;
    } else if (decision === 'REJECTED') {
      next.nameStatus = 'DECLINED';
    }
    return withEvent(
      next,
      `name_${decision.toLowerCase()}`,
      decision === 'REJECTED'
        ? `Display name${name ? ` "${name}"` : ''} was rejected${reason && reason !== 'NONE' ? `: ${reason}` : '.'}`
        : `Display name${name ? ` "${name}"` : ''} was approved.`,
    );
  }
  if (field === 'account_update') {
    const event = up(value?.event) || 'UPDATE';
    const next = { ...health };
    const ban = up(value?.ban_info?.waba_ban_state);
    if (ban) next.banState = ban === 'REINSTATE' ? null : ban;
    if (Array.isArray(value?.restriction_info)) {
      next.restrictions = value.restriction_info
        .map((r: any) => ({
          type: String(r?.restriction_type || '').trim(),
          expiresAt: r?.expiration ? new Date(Number(r.expiration) * 1000).toISOString() : null,
        }))
        .filter((r: { type: string }) => r.type);
    }
    if (event === 'VERIFIED_ACCOUNT') next.accountReviewStatus = 'APPROVED';
    const violation = String(value?.violation_info?.violation_type || '').trim();
    const detail =
      ban === 'DISABLE'
        ? 'Meta disabled the WhatsApp account.'
        : ban === 'SCHEDULE_FOR_DISABLE'
          ? 'Meta will disable the WhatsApp account soon. Appeal in WhatsApp Manager.'
          : ban === 'REINSTATE'
            ? 'The WhatsApp account is active again.'
            : violation
              ? `Policy violation on the WhatsApp account: ${violation}.`
              : next.restrictions.length && event === 'ACCOUNT_RESTRICTION'
                ? `The WhatsApp account is restricted: ${next.restrictions.map((r) => r.type).join(', ')}.`
                : `WhatsApp account update: ${event}.`;
    return withEvent(next, `account_${event.toLowerCase()}`, detail);
  }
  if (field === 'account_review_update') {
    const decision = up(value?.decision) || 'UPDATE';
    return withEvent(
      { ...health, accountReviewStatus: decision },
      `account_review_${decision.toLowerCase()}`,
      `WhatsApp account review: ${decision}.`,
    );
  }
  if (field === 'account_alerts') {
    const type = String(value?.alert_type || 'ALERT').trim();
    const text = String(value?.alert_description || '').trim();
    return withEvent(
      health,
      `alert_${type.toLowerCase()}`,
      `${String(value?.alert_severity || '').trim() || 'Alert'}: ${text || type}`,
    );
  }
  return null;
}

/** Things the owner should act on, each with a stable key (used to alert only once). */
export function healthProblems(health: MetaCloudNumberHealth): Array<{ key: string; message: string }> {
  const out: Array<{ key: string; message: string }> = [];
  if (health.banState === 'DISABLE') {
    out.push({ key: 'ban_disable', message: 'Meta disabled the WhatsApp account. Appeal in WhatsApp Manager.' });
  } else if (health.banState === 'SCHEDULE_FOR_DISABLE') {
    out.push({ key: 'ban_scheduled', message: 'Meta will disable the WhatsApp account soon. Appeal in WhatsApp Manager.' });
  }
  if (health.canSendMessage === 'BLOCKED') {
    out.push({ key: 'send_blocked', message: 'Meta has blocked sending from this number.' });
  } else if (health.canSendMessage === 'LIMITED') {
    out.push({ key: 'send_limited', message: 'Meta has limited sending from this number.' });
  }
  if (health.numberStatus && ['FLAGGED', 'RESTRICTED', 'BANNED'].includes(health.numberStatus)) {
    out.push({
      key: `number_${health.numberStatus.toLowerCase()}`,
      message:
        health.numberStatus === 'FLAGGED'
          ? 'The number is flagged for low quality: send fewer marketing templates until it recovers, or the messaging limit drops.'
          : `The number is ${health.numberStatus.toLowerCase()} by Meta.`,
    });
  }
  if (health.qualityRating === 'RED') {
    out.push({ key: 'quality_red', message: 'Quality rating is low (red): customers are blocking or reporting messages.' });
  } else if (health.qualityRating === 'YELLOW') {
    out.push({ key: 'quality_yellow', message: 'Quality rating is medium (yellow): watch the templates that customers block.' });
  }
  if (health.nameStatus === 'DECLINED') {
    out.push({ key: 'name_declined', message: 'The display name was rejected. Change it in WhatsApp Manager.' });
  } else if (health.nameStatus === 'EXPIRED') {
    out.push({ key: 'name_expired', message: 'The display name approval expired. Submit it again in WhatsApp Manager.' });
  }
  for (const r of health.restrictions || []) {
    out.push({ key: `restriction_${r.type.toLowerCase()}`, message: `Account restriction: ${r.type}.` });
  }
  const last = (health.events || [])[0];
  if (last?.type === 'quality_downgrade') {
    out.push({ key: `limit_down_${health.messagingLimitTier || ''}`.toLowerCase(), message: last.detail });
  }
  return out;
}

/** Is `next` a lower messaging tier than `prev`? (unknown tiers compare as equal) */
export function isLowerTier(prev: string | null, next: string | null): boolean {
  const a = TIER_ORDER.indexOf(up(prev) || '');
  const b = TIER_ORDER.indexOf(up(next) || '');
  return a >= 0 && b >= 0 && b < a;
}
