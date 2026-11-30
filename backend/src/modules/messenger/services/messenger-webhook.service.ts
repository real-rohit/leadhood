import { Injectable, Logger } from '@nestjs/common';
import { queueJobId } from '../../../shared/utils/job-id.util.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { eq } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { Queue } from 'bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  SOCIAL_COMMENT_RECEIVED,
  parseFacebookCommentChange,
  type SocialCommentReceivedEvent,
} from '../../social/comments/social-comment.events.js';
import { InjectQueue } from '@nestjs/bullmq';
import { MessengerGraphService } from './messenger-graph.service.js';
import {
  collectMetaMessagingItems,
  isMetaOutboundMessagingItem,
  META_LEADGEN_RECEIVED,
  parseMetaLeadgenChange,
  type MetaLeadgenReceivedEvent,
} from '../../../shared/utils/meta-webhook-messaging.util.js';
import {
  describeSkippedInstances,
  pickMetaWebhookInstance,
} from '../../evolution/utils/meta-webhook-signature.util.js';
import { extractMetaAdsReferral } from '../../../shared/utils/meta-ads-referral.util.js';
import {
  isHtmlMediaMime,
  isMetaSharePermalink,
  pickMetaAttachmentMediaUrl,
} from '../../../shared/utils/meta-attachment-media.util.js';

@Injectable()
export class MessengerWebhookService {
  private readonly logger = new Logger(MessengerWebhookService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly messengerGraphService: MessengerGraphService,
    @InjectQueue('message-processing')
    private readonly messageProcessingQueue: Queue,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async processWebhook(payload: any) {
    if (payload.object !== 'page') {
      return;
    }

    for (const entry of payload.entry || []) {
      const pageId = entry.id;

      await this.databaseService.db.insert(schema.messengerWebhookLogs).values({
        pageId,
        eventType: 'webhook',
        payload,
      });

      // Lead-form submissions (Meta Lead Ads): routed by page id in the meta-leadgen module, so a
      // Page that is only on Meta Ads settings (no Messenger instance) still gets its leads.
      for (const change of entry.changes || []) {
        const leadgen = parseMetaLeadgenChange(change, pageId);
        if (!leadgen) continue;
        const event: MetaLeadgenReceivedEvent = {
          leadgenId: leadgen.leadgenId,
          source: 'webhook',
          pageId: leadgen.pageId,
          formId: leadgen.formId,
        };
        this.eventEmitter.emit(META_LEADGEN_RECEIVED, event);
      }

      // One page can sit in several orgs: the connected, newest-connected row gets the event.
      const { instance, others } = pickMetaWebhookInstance(
        await this.databaseService.db.query.messengerInstances.findMany({
          where: eq(schema.messengerInstances.pageId, pageId),
        }),
      );
      if (instance && others.length) {
        this.logger.warn(
          `Page ${pageId} is connected ${others.length + 1} times; delivered to ${instance.id} (org ${instance.organizationId}), skipped: ${describeSkippedInstances(others)}`,
        );
      }

      if (!instance) {
        this.logger.warn(`No Messenger instance found for page_id: ${pageId}`);
        continue;
      }

      for (const change of entry.changes || []) {
        const comment = parseFacebookCommentChange(change);
        if (!comment) continue;
        const event: SocialCommentReceivedEvent = {
          organizationId: instance.organizationId,
          channel: 'facebook',
          instanceId: instance.id,
          ownerExternalIds: [instance.pageId],
          comment,
        };
        this.eventEmitter.emit(SOCIAL_COMMENT_RECEIVED, event);
      }

      for (const messagingItem of collectMetaMessagingItems(entry)) {
        if (messagingItem?.message) {
          await this.handleMessage(instance, messagingItem);
        } else if (messagingItem?.referral) {
          // messaging_referrals without an accompanying message body
          await this.handleMessage(instance, {
            ...messagingItem,
            message: {
              mid: `referral:${messagingItem.timestamp || Date.now()}:${messagingItem.sender?.id || 'unknown'}`,
              text: '',
              referral: messagingItem.referral,
            },
          });
        }
      }
    }
  }

  private async handleMessage(instance: any, messagingItem: any) {
    const senderId = messagingItem.sender.id;
    const recipientId = messagingItem.recipient.id;
    const messageId = messagingItem.message?.mid || `referral:${messagingItem.timestamp}:${senderId}`;
    const text = messagingItem.message?.text;

    let messageType = 'text';
    let mediaUrl = undefined;
    let fileName: string | undefined;
    let mimeType: string | undefined;

    if (
      messagingItem.message?.attachments &&
      messagingItem.message.attachments.length > 0
    ) {
      const attachment = messagingItem.message.attachments[0];
      messageType = attachment.type; // image, video, audio, file, ig_reel
      if (messageType === 'file') {
        messageType = 'document';
      } else if (messageType === 'reel' || messageType === 'ig_reel') {
        messageType = 'video';
      }
      // Prefer CDN video_url/media_url — payload.url is often a share permalink (HTML).
      mediaUrl = pickMetaAttachmentMediaUrl(attachment);
      mimeType = attachment.payload?.mime_type;
      fileName = attachment.payload?.name;
      if (
        isMetaSharePermalink(mediaUrl) ||
        isHtmlMediaMime(mimeType)
      ) {
        mimeType =
          messageType === 'video' ? 'video/mp4' : undefined;
      }
    }

    const isFromMe = isMetaOutboundMessagingItem(messagingItem, {
      pageId: instance.pageId,
    });
    const customerPhone = isFromMe ? recipientId : senderId;

    let customerName = `Messenger User ${customerPhone}`;

    if (!isFromMe) {
      try {
        const profile = await this.messengerGraphService.getUserProfile(
          instance.id,
          customerPhone,
        );
        if (profile && (profile.firstName || profile.lastName)) {
          customerName = [profile.firstName, profile.lastName]
            .filter(Boolean)
            .join(' ');
        }
      } catch (err: any) {
        this.logger.warn(
          `Could not fetch Messenger user profile details: ${err.message}`,
        );
      }
    }

    const referral = extractMetaAdsReferral(messagingItem);

    try {
      const normalizedMessage = {
        id: messageId,
        providerInstanceId: instance.id,
        customerPhone: customerPhone,
        customerName,
        type: messageType === 'file' ? 'document' : (messageType as any),
        content: text || '',
        mediaUrl,
        mimeType,
        fileName,
        timestamp: new Date(messagingItem.timestamp),
        fromMe: isFromMe,
        rawPayload: messagingItem,
        channel: 'messenger',
        mediaSource: 'graph',
        referral,
      };

      await this.messageProcessingQueue.add(
        'process-message',
        {
          organizationId: instance.organizationId,
          normalizedMessage,
        },
        {
          jobId: queueJobId('msg', instance.organizationId, messageId),
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      );
    } catch (error: any) {
      this.logger.error(
        `Error processing Messenger message: ${error.message}`,
        error.stack,
      );
    }
  }
}
