import { Injectable } from '@nestjs/common';
import { stripAiFooter } from '../utils/ai-footer.util.js';
import { createHash } from 'crypto';
import { isWhatsAppGroupJid } from '../utils/whatsapp-group-admin.util.js';
import { statusReplyContext } from '../utils/status-reply.util.js';
import { groupSenderJid } from '../../block-bot/extract-group-bot-messages.util.js';

export interface NormalizedMessage {
  id: string;
  providerInstanceId: string;
  customerPhone: string;
  customerName?: string;
  type: 'text' | 'image' | 'video' | 'audio' | 'document' | 'other';
  content: string;
  mediaUrl?: string;
  mimeType?: string;
  fileName?: string;
  timestamp: Date;
  fromMe: boolean;
  rawPayload: any;
  channel?: string;
  mediaSource?: 'evolution' | 'doubletick' | 'graph' | 'meta_cloud';
  parentMessageId?: string;
  /** All candidate parent message IDs for template reply linking (DoubleTick). */
  replyContextMessageIds?: string[];
  /** Meta Click-to-Messenger / IG ad referral (when present). */
  referral?: import('../../meta-ads/meta-ads.types.js').MetaAdsReferralPayload | null;
  /** Email channel: sender address (saved on the lead) + subject/headers/attachments for message metadata. */
  customerEmail?: string;
  extraMetadata?: Record<string, unknown>;
}

export interface NormalizedGroupMessage {
  id: string;
  providerInstanceId: string;
  groupJid: string;
  participantJid?: string;
  participantPhone?: string;
  participantName?: string;
  type: NormalizedMessage['type'];
  content: string;
  mediaUrl?: string;
  mimeType?: string;
  fileName?: string;
  timestamp: Date;
  fromMe: boolean;
  rawPayload: any;
}

@Injectable()
export class MessageNormalizer {
  /**
   * Wrapper envelopes that nest the real message under `.message`. WhatsApp uses
   * these for disappearing (ephemeral), view-once, edited and captioned-document
   * messages. If we don't unwrap, the real text/media is invisible and the
   * message lands as unreadable "[other]"/"[text]".
   */
  private static readonly WRAPPER_KEYS = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage',
  ];

  /**
   * Message kinds that carry no customer intent (reactions, protocol/system
   * housekeeping, poll votes, placeholders while WA fetches the real message).
   * These must NOT create a customer turn or trigger the AI — otherwise the AI
   * "wakes up" with nothing to read and re-asks the same question in a loop.
   */
  private static readonly NOISE_MESSAGE_KEYS = new Set([
    'reactionMessage',
    'protocolMessage',
    'senderKeyDistributionMessage',
    'pollUpdateMessage',
    'placeholderMessage',
    'pinInChatMessage',
    'keepInChatMessage',
  ]);

  /**
   * WhatsApp group (`@g.us`), broadcast lists (`@broadcast`), status updates
   * (`status@broadcast`) and channels/newsletters (`@newsletter`) are not
   * individual customer conversations. We block them at ingestion so they never
   * create conversations/leads and the AI never replies to them.
   */
  private isNonCustomerJid(remoteJid: string): boolean {
    if (!remoteJid) return true;
    const jid = remoteJid.toLowerCase();
    return (
      isWhatsAppGroupJid(jid) ||
      jid.endsWith('@broadcast') ||
      jid.endsWith('@newsletter') ||
      jid.includes('status@broadcast')
    );
  }

  /**
   * Recursively unwraps WhatsApp envelope messages (ephemeral/view-once/edited/
   * captioned-document) to reach the real inner message payload.
   */
  private unwrapMessageContent(msgContent: any): any {
    let current = msgContent;
    for (let depth = 0; depth < 5 && current; depth++) {
      const wrapperKey = MessageNormalizer.WRAPPER_KEYS.find(
        (k) => current[k]?.message,
      );
      if (!wrapperKey) break;
      current = current[wrapperKey].message;
    }
    return current;
  }

  /**
   * True when the payload only contains noise/system keys (or nothing but
   * `messageContextInfo`) — i.e. there is no actual customer message to act on.
   */
  private isNoiseOnly(msgContent: any): boolean {
    const keys = Object.keys(msgContent || {}).filter(
      (k) => k !== 'messageContextInfo',
    );
    if (keys.length === 0) return true;
    return keys.every((k) => MessageNormalizer.NOISE_MESSAGE_KEYS.has(k));
  }

  /**
   * Resolve the customer phone from a WhatsApp JID.
   * LID addressing (`…@lid`) must use `remoteJidAlt` (PN) — otherwise we would
   * create conversations under the opaque LID digits instead of the real number.
   */
  private resolveCustomerPhone(key: {
    remoteJid?: string;
    remoteJidAlt?: string;
  }): string | null {
    const primary = (key?.remoteJid || '').trim();
    const alt = (key?.remoteJidAlt || '').trim();
    // A LID with no phone number can't be matched to a customer: skip it rather than create a
    // chat under the LID digits. The inbound catch-up retries it once the number is known.
    if (primary.toLowerCase().endsWith('@lid') && !alt) return null;
    const candidate =
      primary.toLowerCase().endsWith('@lid') && alt ? alt : primary || alt;
    if (!candidate || this.isNonCustomerJid(candidate)) return null;
    const phone = candidate.split('@')[0];
    return phone || null;
  }

  normalize(payload: any): NormalizedMessage[] {
    // Evolution API sends messages in payload.data (single) or data.message (array)
    const eventType = payload.event;
    const instance = payload.instance;
    const data = payload.data;

    // messages.upsert = inbound + device sync. send.message = API / Evolution Manager
    // / linked-web outbound. Both must ingest — otherwise Manager-sent texts never
    // appear in CRM (only upserts from the phone do).
    const isUpsert =
      eventType === 'messages.upsert' || eventType === 'MESSAGES_UPSERT';
    const isSend =
      eventType === 'send.message' || eventType === 'SEND_MESSAGE';
    if (!isUpsert && !isSend) {
      return [];
    }

    const messages = Array.isArray(data?.message) ? data.message : [data];

    const normalized: NormalizedMessage[] = [];

    for (const msg of messages) {
      if (!msg || !msg.message) continue;

      const isFromMe = msg.key?.fromMe || false;
      // send.message is always an outbound from the connected account; some
      // payloads omit fromMe — treat them as fromMe so CRM stores them as agent.
      const fromMe = isSend ? true : isFromMe;

      const customerPhone = this.resolveCustomerPhone(msg.key || {});
      if (!customerPhone) continue;

      // Unwrap ephemeral/view-once/edited/captioned-document envelopes so the
      // real payload underneath is what we classify.
      const msgContent = this.unwrapMessageContent(msg.message);
      if (!msgContent) continue;

      // Drop pure noise (reactions, protocol/system, poll votes, placeholders).
      // These carry no customer message, so ingesting them would make the AI
      // re-run with empty input and repeat itself.
      if (this.isNoiseOnly(msgContent)) {
        continue;
      }

      let type: NormalizedMessage['type'] = 'other';
      let content = '';
      let mediaUrl: string | undefined;
      let mimeType: string | undefined;
      let fileName: string | undefined;

      if (msgContent.conversation) {
        type = 'text';
        content = msgContent.conversation;
      } else if (msgContent.extendedTextMessage) {
        type = 'text';
        content = msgContent.extendedTextMessage.text || '';
      } else if (msgContent.imageMessage) {
        type = 'image';
        content = msgContent.imageMessage.caption || '';
        mediaUrl = msgContent.imageMessage.url;
        mimeType = msgContent.imageMessage.mimetype;
        fileName = msgContent.imageMessage.fileName;
      } else if (msgContent.videoMessage) {
        type = 'video';
        content = msgContent.videoMessage.caption || '';
        mediaUrl = msgContent.videoMessage.url;
        mimeType = msgContent.videoMessage.mimetype;
        fileName = msgContent.videoMessage.fileName;
      } else if (msgContent.audioMessage) {
        type = 'audio';
        mediaUrl = msgContent.audioMessage.url;
        mimeType = msgContent.audioMessage.mimetype;
        fileName = msgContent.audioMessage.fileName;
      } else if (msgContent.documentMessage) {
        type = 'document';
        content =
          msgContent.documentMessage.caption ||
          msgContent.documentMessage.fileName ||
          '';
        mediaUrl = msgContent.documentMessage.url;
        mimeType = msgContent.documentMessage.mimetype;
        fileName = msgContent.documentMessage.fileName;
      } else if (msgContent.albumMessage) {
        // Album header only — no downloadable bytes. Real images/videos arrive
        // as separate messages. Keep as text so we never enqueue media ingest
        // (Evolution returns 400 "not of the media type" for album headers).
        type = 'text';
        content = msgContent.albumMessage.caption || '[Album]';
      } else if (msgContent.interactiveResponseMessage) {
        type = 'text';
        const interactive = msgContent.interactiveResponseMessage;
        if (interactive.nativeFlowResponseMessage) {
          try {
            content =
              JSON.parse(interactive.nativeFlowResponseMessage.paramsJson)
                ?.id ||
              interactive.body?.text ||
              '';
          } catch (e) {
            content = interactive.nativeFlowResponseMessage.paramsJson || '';
          }
        } else if (interactive.body?.text) {
          content = interactive.body.text;
        }
      } else if (msgContent.templateButtonReplyMessage) {
        type = 'text';
        content =
          msgContent.templateButtonReplyMessage.selectedDisplayText || '';
      } else if (msgContent.listResponseMessage) {
        type = 'text';
        content =
          msgContent.listResponseMessage.title ||
          msgContent.listResponseMessage.description ||
          '';
      } else if (msgContent.buttonsResponseMessage) {
        type = 'text';
        content = msgContent.buttonsResponseMessage.selectedDisplayText || '';
      } else if (msgContent.buttonsMessage) {
        type = 'text';
        content = msgContent.buttonsMessage.contentText || '';
      } else if (msgContent.templateMessage) {
        type = 'text';
        const tpl = msgContent.templateMessage;
        content =
          tpl.hydratedTemplate?.hydratedContentText ||
          tpl.hydratedFourRowTemplate?.hydratedContentText ||
          tpl.interactiveMessageTemplate?.body?.text ||
          '';
      } else if (msgContent.locationMessage) {
        type = 'text';
        const loc = msgContent.locationMessage;
        content =
          loc.name ||
          loc.address ||
          (loc.degreesLatitude != null && loc.degreesLongitude != null
            ? `[location: ${loc.degreesLatitude}, ${loc.degreesLongitude}]`
            : '');
      } else if (msgContent.contactMessage) {
        type = 'text';
        content = msgContent.contactMessage.displayName
          ? `[contact: ${msgContent.contactMessage.displayName}]`
          : '';
      }

      // Fallback extraction for any missing text content from ad replies or unknown types
      if (!content && type === 'other') {
        const firstKey = Object.keys(msgContent).find(
          (k) => k !== 'messageContextInfo',
        );
        if (firstKey && typeof msgContent[firstKey] === 'object') {
          content =
            msgContent[firstKey]?.text ||
            msgContent[firstKey]?.caption ||
            msgContent[firstKey]?.contentText ||
            msgContent[firstKey]?.body ||
            msgContent[firstKey]?.body?.text ||
            '';
          if (content) type = 'text';
        }
      }

      // A reply to our WhatsApp Status: keep which status it answered (Status planner).
      const statusReply = fromMe ? null : statusReplyContext(msg, msgContent);

      normalized.push({
        id:
          msg.key?.id ||
          this.stableFallbackMessageId(
            customerPhone,
            msg.messageTimestamp,
            content,
            mediaUrl,
          ),
        providerInstanceId: instance,
        customerPhone,
        customerName: msg.pushName || '',
        type,
        // Our own sent message coming back: drop the "powered by ventaiq.ai" line added at send time.
        content: fromMe ? stripAiFooter(content) : content,
        mediaUrl,
        mimeType,
        fileName,
        timestamp: new Date((msg.messageTimestamp || Date.now() / 1000) * 1000),
        fromMe,
        rawPayload: msg,
        ...(statusReply ? { extraMetadata: { statusReply } } : {}),
      });
    }

    return normalized;
  }

  /**
   * Group chats (`@g.us`) are excluded from the 1:1 inbox/AI path above.
   * This extractor is used only by WhatsApp Groups ingest (every group of the group number, no 1:1 AI).
   */
  normalizeGroups(payload: any): NormalizedGroupMessage[] {
    const eventType = payload.event;
    const instance = payload.instance;
    const data = payload.data;
    const isUpsert =
      eventType === 'messages.upsert' || eventType === 'MESSAGES_UPSERT';
    const isSend =
      eventType === 'send.message' || eventType === 'SEND_MESSAGE';
    if (!isUpsert && !isSend) return [];

    const messages = Array.isArray(data?.message) ? data.message : [data];
    const out: NormalizedGroupMessage[] = [];

    for (const msg of messages) {
      if (!msg || !msg.message) continue;
      const remoteJid = String(msg.key?.remoteJid || '').trim();
      if (!isWhatsAppGroupJid(remoteJid)) continue;

      const isFromMe = msg.key?.fromMe || false;
      const fromMe = isSend ? true : isFromMe;
      const msgContent = this.unwrapMessageContent(msg.message);
      if (!msgContent || this.isNoiseOnly(msgContent)) continue;

      const classified = this.classifyWhatsAppContent(msgContent);
      // Evolution sometimes sends the sender's id in pushName instead of key.participant.
      const sender = groupSenderJid({
        ...msg,
        key: { ...(msg.key || {}), participantAlt: undefined },
      });
      const participantJid = sender.jid;
      const participantAlt = String(
        msg.key?.participantAlt ||
          msg.key?.participantPn ||
          msg.participantAlt ||
          '',
      ).trim();
      const phoneSource =
        participantAlt ||
        (participantJid.toLowerCase().endsWith('@lid') ? '' : participantJid);
      const participantPhone = phoneSource
        ? phoneSource.split('@')[0].replace(/\D/g, '') || undefined
        : undefined;

      out.push({
        id:
          msg.key?.id ||
          this.stableFallbackMessageId(
            remoteJid,
            msg.messageTimestamp,
            classified.content,
            classified.mediaUrl,
          ),
        providerInstanceId: instance,
        groupJid: remoteJid,
        participantJid: participantJid || undefined,
        participantPhone,
        participantName: sender.fromPushName ? '' : msg.pushName || '',
        type: classified.type,
        content: classified.content,
        mediaUrl: classified.mediaUrl,
        mimeType: classified.mimeType,
        fileName: classified.fileName,
        timestamp: new Date((msg.messageTimestamp || Date.now() / 1000) * 1000),
        fromMe,
        rawPayload: msg,
      });
    }

    return out;
  }

  private classifyWhatsAppContent(msgContent: any): {
    type: NormalizedMessage['type'];
    content: string;
    mediaUrl?: string;
    mimeType?: string;
    fileName?: string;
  } {
    if (msgContent.conversation) {
      return { type: 'text', content: msgContent.conversation };
    }
    if (msgContent.extendedTextMessage) {
      return {
        type: 'text',
        content: msgContent.extendedTextMessage.text || '',
      };
    }
    if (msgContent.imageMessage) {
      return {
        type: 'image',
        content: msgContent.imageMessage.caption || '[image]',
        mediaUrl: msgContent.imageMessage.url,
        mimeType: msgContent.imageMessage.mimetype,
        fileName: msgContent.imageMessage.fileName,
      };
    }
    if (msgContent.videoMessage) {
      return {
        type: 'video',
        content: msgContent.videoMessage.caption || '[video]',
        mediaUrl: msgContent.videoMessage.url,
        mimeType: msgContent.videoMessage.mimetype,
        fileName: msgContent.videoMessage.fileName,
      };
    }
    if (msgContent.audioMessage) {
      return {
        type: 'audio',
        content: '[audio]',
        mediaUrl: msgContent.audioMessage.url,
        mimeType: msgContent.audioMessage.mimetype,
        fileName: msgContent.audioMessage.fileName,
      };
    }
    if (msgContent.documentMessage) {
      return {
        type: 'document',
        content:
          msgContent.documentMessage.caption ||
          msgContent.documentMessage.fileName ||
          '[document]',
        mediaUrl: msgContent.documentMessage.url,
        mimeType: msgContent.documentMessage.mimetype,
        fileName: msgContent.documentMessage.fileName,
      };
    }
    if (msgContent.locationMessage) {
      const loc = msgContent.locationMessage;
      return {
        type: 'text',
        content:
          loc.name ||
          loc.address ||
          (loc.degreesLatitude != null && loc.degreesLongitude != null
            ? `[location: ${loc.degreesLatitude}, ${loc.degreesLongitude}]`
            : '[location]'),
      };
    }
    return { type: 'other', content: '' };
  }

  /** Stable id when provider omits key.id — Date.now() caused toast/notify storms on retries. */
  private stableFallbackMessageId(
    customerPhone: string,
    messageTimestamp: number | undefined,
    content: string,
    mediaUrl?: string,
  ): string {
    const stamp = messageTimestamp || 0;
    const digest = createHash('sha1')
      .update(`${customerPhone}|${stamp}|${content || ''}|${mediaUrl || ''}`)
      .digest('hex')
      .slice(0, 16);
    return `fallback:${customerPhone}:${stamp}:${digest}`;
  }
}
