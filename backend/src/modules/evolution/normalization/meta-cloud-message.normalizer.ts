import { Injectable } from '@nestjs/common';
import type { NormalizedMessage } from './message.normalizer.js';
import type { MetaAdsReferralPayload } from '../../meta-ads/meta-ads.types.js';
import { orderSummaryText, parseWhatsAppOrder } from '../../commerce/whatsapp-commerce.util.js';

/** Cloud API message kinds that carry no customer intent — never a customer turn. */
const NOISE_TYPES = new Set([
  'reaction',
  'system',
  'unsupported',
  'ephemeral',
  'request_welcome',
]);

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker']);

/** Media id of an inbound Cloud API message (used to download it with the number's token). */
export function metaCloudMediaId(rawMessage: any): string | null {
  const type = rawMessage?.type;
  if (!type || !MEDIA_TYPES.has(type)) return null;
  const id = rawMessage?.[type]?.id;
  return id ? String(id) : null;
}

/**
 * WhatsApp Cloud API webhook `value` (one `entry.changes[].value` with field
 * `messages`) → the CRM's NormalizedMessage list. Each message keeps its own
 * object as `rawPayload` so media ingest can read the media id later.
 */
@Injectable()
export class MetaCloudMessageNormalizer {
  normalize(value: any): NormalizedMessage[] {
    const phoneNumberId = value?.metadata?.phone_number_id;
    const list = Array.isArray(value?.messages) ? value.messages : [];
    if (!phoneNumberId || !list.length) return [];

    const names = new Map<string, string>();
    for (const contact of value.contacts || []) {
      if (contact?.wa_id && contact?.profile?.name) {
        names.set(String(contact.wa_id), String(contact.profile.name));
      }
    }

    const out: NormalizedMessage[] = [];
    for (const msg of list) {
      if (!msg?.from || !msg?.id || NOISE_TYPES.has(msg.type)) continue;
      const { type, content, mimeType, fileName } = this.describe(msg);
      // "Place order" from the catalog / a product message: the cart rides on the message.
      const order = parseWhatsAppOrder(msg);
      const seconds = Number(msg.timestamp);
      out.push({
        id: String(msg.id),
        providerInstanceId: String(phoneNumberId),
        customerPhone: String(msg.from),
        customerName: names.get(String(msg.from)) || '',
        type,
        content,
        mimeType,
        fileName,
        timestamp:
          Number.isFinite(seconds) && seconds > 0
            ? new Date(seconds * 1000)
            : new Date(),
        fromMe: false,
        rawPayload: msg,
        channel: 'whatsapp',
        mediaSource: 'meta_cloud',
        parentMessageId: msg.context?.id ? String(msg.context.id) : undefined,
        replyContextMessageIds: msg.context?.id
          ? [String(msg.context.id)]
          : undefined,
        referral: this.referral(msg.referral),
        ...(order ? { extraMetadata: { order } } : {}),
      });
    }
    return out;
  }

  private describe(
    msg: any,
  ): Pick<NormalizedMessage, 'type' | 'content' | 'mimeType' | 'fileName'> {
    switch (msg.type) {
      case 'text':
        return { type: 'text', content: msg.text?.body || '' };
      case 'image':
      case 'sticker':
        return {
          type: 'image',
          content: msg[msg.type]?.caption || '',
          mimeType: msg[msg.type]?.mime_type,
        };
      case 'video':
        return {
          type: 'video',
          content: msg.video?.caption || '',
          mimeType: msg.video?.mime_type,
        };
      case 'audio':
        return { type: 'audio', content: '', mimeType: msg.audio?.mime_type };
      case 'document':
        return {
          type: 'document',
          content: msg.document?.caption || msg.document?.filename || '',
          mimeType: msg.document?.mime_type,
          fileName: msg.document?.filename,
        };
      case 'button':
        return {
          type: 'text',
          content: msg.button?.text || msg.button?.payload || '',
        };
      case 'interactive': {
        const reply =
          msg.interactive?.button_reply || msg.interactive?.list_reply;
        return { type: 'text', content: reply?.title || reply?.id || '' };
      }
      case 'order': {
        const order = parseWhatsAppOrder(msg);
        return {
          type: 'text',
          content: order ? orderSummaryText(order) : msg.order?.text || '',
        };
      }
      case 'location': {
        const loc = msg.location || {};
        const label = [loc.name, loc.address].filter(Boolean).join(', ');
        return {
          type: 'text',
          content: `📍 ${label ? `${label} ` : ''}(${loc.latitude}, ${loc.longitude})`,
        };
      }
      case 'contacts': {
        const first = msg.contacts?.[0];
        const phone = first?.phones?.[0]?.phone || '';
        return {
          type: 'text',
          content:
            `Contact: ${first?.name?.formatted_name || ''} ${phone}`.trim(),
        };
      }
      default:
        return { type: 'other', content: '' };
    }
  }

  /** Click-to-WhatsApp ad referral → the shape the Ad ROI funnel already reads. */
  private referral(ref: any): MetaAdsReferralPayload | null {
    if (!ref || typeof ref !== 'object') return null;
    return {
      adId: ref.source_type === 'ad' ? ref.source_id || null : null,
      adTitle: ref.headline || null,
      source: ref.source_type || null,
      type: ref.media_type || null,
      ref: ref.ctwa_clid || null,
      postId: ref.source_type === 'post' ? ref.source_id || null : null,
      photoUrl: ref.image_url || null,
      videoUrl: ref.video_url || null,
      raw: ref,
    };
  }
}
