import {
  isPlatformSenderId,
  resolvePhoneForWhatsAppBridge,
} from '../../leads/utils/phone.util.js';

export const META_MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000;

export function isMetaMessagingWindowClosed(
  lastCustomerMessageAt: Date | string | number | null | undefined,
  now: number = Date.now(),
): boolean {
  if (lastCustomerMessageAt == null || lastCustomerMessageAt === '') {
    return true;
  }
  const t =
    lastCustomerMessageAt instanceof Date
      ? lastCustomerMessageAt.getTime()
      : typeof lastCustomerMessageAt === 'number'
        ? lastCustomerMessageAt
        : Date.parse(String(lastCustomerMessageAt));
  if (!Number.isFinite(t)) return true;
  return now - t > META_MESSAGING_WINDOW_MS;
}

/** Banner-friendly form of an Evolution JID local part (`9195…` → `+91 95…`). */
export function formatWhatsAppDisplayPhone(evoDigits: string): string {
  const d = String(evoDigits || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 12 && d.startsWith('91')) return `+91 ${d.slice(2)}`;
  return d.startsWith('+') ? String(evoDigits) : `+${d}`;
}

export function isSocialMetaThread(params: {
  customerPhone?: string | null;
  lastCustomerChannel?: string | null;
}): boolean {
  const ch = String(params.lastCustomerChannel || '').toLowerCase();
  if (ch === 'instagram' || ch === 'messenger') return true;
  return isPlatformSenderId(params.customerPhone || '');
}

export type InboxWhatsAppOverridePlan =
  | { action: 'none' }
  | { action: 'reject_no_phone' }
  | { action: 'bridge'; evoPhone: string };

/**
 * Merged Instant Form / Meta threads keep a real phone on the conversation.
 * Outbound is forced to WhatsApp — but a resolved Evolution instance must be
 * kept. Only drop the target when it is a Messenger/IG page id.
 */
export function shouldClearInstanceOnSocialWhatsAppRelink(params: {
  explicitOverride: boolean;
  targetIsWhatsAppInstance: boolean;
}): boolean {
  if (params.explicitOverride) return false;
  return !params.targetIsWhatsAppInstance;
}

/**
 * Explicit WhatsApp instance pick on an IG/Messenger (or PSID) thread:
 * merge/relink onto the lead phone, then Evolution — never Meta.
 */
export function planInboxWhatsAppOverride(params: {
  hasExplicitWhatsAppTarget: boolean;
  customerPhone: string;
  lastCustomerChannel?: string | null;
  reachableEvoPhone: string | null;
}): InboxWhatsAppOverridePlan {
  if (!params.hasExplicitWhatsAppTarget) return { action: 'none' };
  if (
    !isSocialMetaThread({
      customerPhone: params.customerPhone,
      lastCustomerChannel: params.lastCustomerChannel,
    })
  ) {
    return { action: 'none' };
  }
  if (!params.reachableEvoPhone) return { action: 'reject_no_phone' };
  return { action: 'bridge', evoPhone: params.reachableEvoPhone };
}

export function buildInboxWhatsAppBridgeFields(params: {
  customerPhone: string;
  leadPhone?: string | null;
  extractedData?: Record<string, unknown> | null;
  lastCustomerChannel?: string | null;
  lastCustomerMessageAt?: Date | string | number | null;
  defaultCountryCode?: string | null;
  now?: number;
}): { whatsappReachablePhone: string | null; metaWindowClosed: boolean } {
  const whatsappReachablePhone = resolvePhoneForWhatsAppBridge({
    leadPhone: params.leadPhone,
    extractedData: params.extractedData,
    defaultCountryCode: params.defaultCountryCode,
  });
  const isMeta = isSocialMetaThread({
    customerPhone: params.customerPhone,
    lastCustomerChannel: params.lastCustomerChannel,
  });
  return {
    whatsappReachablePhone,
    metaWindowClosed:
      isMeta &&
      isMetaMessagingWindowClosed(params.lastCustomerMessageAt, params.now),
  };
}
