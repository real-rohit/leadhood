import { Injectable } from '@nestjs/common';
import { NormalizedMessage } from './message.normalizer.js';
import {
  extractInboundReplyContextIds,
  primaryInboundReplyContextId,
} from '../utils/doubletick-payload.util.js';
import type { MetaAdsReferralPayload } from '../../meta-ads/meta-ads.types.js';

/** DoubleTick's id for an inbound message, or '' when the event carries none. */
export function doubletickInboundMessageId(payload: any): string {
  return String(
    payload?.dtMessageId || payload?.messageId || payload?.metaMessageId || '',
  );
}

@Injectable()
export class DoubletickMessageNormalizer {
  normalize(payload: any): NormalizedMessage[] {
    // Check if it's a message event
    if (!payload || !payload.message || !payload.from) {
      return [];
    }
    // DoubleTick also posts a "conversation opened" copy of a message with no message id.
    // The real event (with dtMessageId) always comes alongside it; saving the copy under a
    // made-up id showed every such message twice in the chat.
    const messageId = doubletickInboundMessageId(payload);
    if (!messageId) return [];

    // DoubleTick incoming message format
    const dtMessage = payload.message;
    const customerPhone = payload.from;
    const providerInstanceId = payload.to; // This is the WABA number, we can use it as instance ID or match against it

    let type: NormalizedMessage['type'] = 'other';
    let content = '';
    let mediaUrl: string | undefined = undefined;

    const dtType = dtMessage.type?.toUpperCase() || 'UNKNOWN';

    if (dtType === 'TEXT') {
      type = 'text';
      content = dtMessage.text || '';
    } else if (dtType === 'IMAGE') {
      type = 'image';
      mediaUrl = dtMessage.url;
      content = dtMessage.caption || '';
    } else if (dtType === 'VIDEO') {
      type = 'video';
      mediaUrl = dtMessage.url;
      content = dtMessage.caption || '';
    } else if (dtType === 'AUDIO') {
      type = 'audio';
      mediaUrl = dtMessage.url;
    } else if (dtType === 'DOCUMENT') {
      type = 'document';
      mediaUrl = dtMessage.url;
      content = dtMessage.filename || dtMessage.caption || '';
    } else if (dtType === 'BUTTON') {
      type = 'text';
      content = dtMessage.payload || dtMessage.text || '';
    } else if (dtType === 'INTERACTIVE') {
      // if they send interactive list/button replies
      type = 'text';
      content = dtMessage.text || dtMessage.payload || '';
    }

    const receivedAt = payload.receivedAt
      ? new Date(payload.receivedAt)
      : new Date();

    const replyContextMessageIds = extractInboundReplyContextIds(payload);
    const parentMessageId = primaryInboundReplyContextId(payload);

    const normalized: NormalizedMessage = {
      id: messageId,
      providerInstanceId: providerInstanceId, // This might just be the waba number
      customerPhone,
      customerName: payload.contact?.name || '',
      type,
      content,
      mediaUrl,
      fileName: dtType === 'DOCUMENT' ? dtMessage.filename : undefined,
      mimeType: dtMessage.mimeType || dtMessage.mimetype,
      timestamp: receivedAt,
      fromMe: false, // incoming webhooks are from customer
      rawPayload: payload,
      channel: 'whatsapp',
      mediaSource: 'doubletick',
      parentMessageId,
      replyContextMessageIds,
      referral: this.referral(payload),
    };

    return [normalized];
  }

  /**
   * Click-to-WhatsApp ad referral from a DoubleTick inbound webhook.
   * DoubleTick (a Meta Business Solution Provider) forwards WhatsApp's standard
   * `referral` object on the first message of a CTWA-originated chat. We look in the
   * likely spots / casings and map it to the shape the Ad ROI funnel + CAPI already
   * read (identical output to the Meta Cloud normalizer). `raw` always carries the
   * snake_case `ctwa_clid` because meta-capi.service reads `raw_payload->>'ctwa_clid'`.
   */
  private referral(payload: any): MetaAdsReferralPayload | null {
    // DoubleTick also sends `referralObject`, or Meta's own webhook envelope (`entry[]`): stored prod
    // webhooks (M0, 2026-11-24) carry the click id there when `referral` is absent.
    const ref =
      payload?.referral ||
      payload?.message?.referral ||
      payload?.context?.referral ||
      payload?.adReferral ||
      payload?.referralObject ||
      payload?.entry?.[0]?.changes?.[0]?.value?.messages?.[0]?.referral ||
      null;
    if (!ref || typeof ref !== 'object') return null;

    const sourceType = ref.source_type ?? ref.sourceType ?? null;
    const sourceId = ref.source_id ?? ref.sourceId ?? null;
    const ctwaClid = ref.ctwa_clid ?? ref.ctwaClid ?? null;
    const mediaType = ref.media_type ?? ref.mediaType ?? null;
    const imageUrl = ref.image_url ?? ref.imageUrl ?? null;
    const videoUrl = ref.video_url ?? ref.videoUrl ?? null;
    const headline = ref.headline ?? ref.title ?? null;

    const mapped: MetaAdsReferralPayload = {
      adId: sourceType === 'ad' ? sourceId || null : null,
      adTitle: headline || null,
      source: sourceType || null,
      type: mediaType || null,
      ref: ctwaClid || null,
      postId: sourceType === 'post' ? sourceId || null : null,
      photoUrl: imageUrl || null,
      videoUrl: videoUrl || null,
      // Guarantee standard snake_case keys regardless of DoubleTick's casing, so
      // meta-capi.service (`raw_payload->>'ctwa_clid'`) and the Ad ROI funnel find them.
      raw: {
        ...ref,
        source_id: sourceId,
        source_type: sourceType,
        ctwa_clid: ctwaClid,
      },
    };

    // Nothing usable for attribution → treat as no referral (keeps the inbox clean).
    if (!mapped.adId && !mapped.ref && !mapped.postId) return null;
    return mapped;
  }
}
