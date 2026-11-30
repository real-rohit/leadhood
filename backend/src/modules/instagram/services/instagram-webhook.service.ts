import { Injectable, Logger } from '@nestjs/common';
import { queueJobId } from '../../../shared/utils/job-id.util.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { eq, or } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { Queue } from 'bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  SOCIAL_COMMENT_RECEIVED,
  SOCIAL_MENTION_RECEIVED,
  parseInstagramCommentChange,
  parseInstagramMentionChange,
  type SocialCommentReceivedEvent,
  type SocialMentionReceivedEvent,
} from '../../social/comments/social-comment.events.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  collectMetaMessagingItems,
  isMetaOutboundMessagingItem,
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
export class InstagramWebhookService {
  private readonly logger = new Logger(InstagramWebhookService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    @InjectQueue('message-processing')
    private readonly messageProcessingQueue: Queue,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async processWebhook(payload: any) {
    if (payload.object !== 'instagram') {
      return;
    }

    for (const entry of payload.entry || []) {
      const pageId = entry.id;

      await this.databaseService.db.insert(schema.instagramWebhookLogs).values({
        pageId,
        eventType: 'webhook',
        payload,
      });

      // Find the corresponding instance by matching either pageId (legacy) or instagramAccountId (new API)
      // One account can sit in several orgs: the connected, newest-connected row gets the event.
      const { instance, others } = pickMetaWebhookInstance(
        await this.databaseService.db.query.instagramInstances.findMany({
          where: or(
            eq(schema.instagramInstances.pageId, pageId),
            eq(schema.instagramInstances.instagramAccountId, pageId),
          ),
        }),
      );
      if (instance && others.length) {
        this.logger.warn(
          `Instagram account ${pageId} is connected ${others.length + 1} times; delivered to ${instance.id} (org ${instance.organizationId}), skipped: ${describeSkippedInstances(others)}`,
        );
      }

      if (!instance) {
        this.logger.warn(`No Instagram instance found for page_id: ${pageId}`);
        continue;
      }

      for (const change of entry.changes || []) {
        const mention = parseInstagramMentionChange(change);
        if (mention) {
          const mentionEvent: SocialMentionReceivedEvent = {
            organizationId: instance.organizationId,
            instanceId: instance.id,
            ...mention,
          };
          this.eventEmitter.emit(SOCIAL_MENTION_RECEIVED, mentionEvent);
          continue;
        }
        const comment = parseInstagramCommentChange(change);
        if (!comment) continue;
        const event: SocialCommentReceivedEvent = {
          organizationId: instance.organizationId,
          channel: 'instagram',
          instanceId: instance.id,
          ownerExternalIds: [
            instance.pageId,
            instance.instagramAccountId,
            instance.metadata?.igUserId as string | undefined,
          ].filter((v): v is string => Boolean(v)),
          comment,
        };
        this.eventEmitter.emit(SOCIAL_COMMENT_RECEIVED, event);
      }

      for (const messagingItem of collectMetaMessagingItems(entry)) {
        if (messagingItem?.message) {
          await this.handleMessage(instance, messagingItem);
        } else if (messagingItem?.referral) {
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
    const messageId =
      messagingItem.message?.mid ||
      `referral:${messagingItem.timestamp}:${senderId}`;
    const text = messagingItem.message?.text;

    let messageType = 'text';
    let mediaUrl = undefined;
    let fileName: string | undefined;
    let mimeType: string | undefined;
    // Instagram story replies (reply_to.story) and story mentions, kept on the message.
    let storyKind: 'mention' | 'reply' | null = messagingItem.message?.reply_to?.story ? 'reply' : null;
    let storyUrl: string | undefined = messagingItem.message?.reply_to?.story?.url;

    if (
      messagingItem.message?.attachments &&
      messagingItem.message.attachments.length > 0
    ) {
      const attachment = messagingItem.message.attachments[0];
      messageType = attachment.type; // image, video, audio, file, ig_reel, story_mention
      if (messageType === 'story_mention') {
        // Someone tagged the business in their story: a photo/video message (Meta's link lasts ~24 h).
        storyKind = 'mention';
        storyUrl = attachment.payload?.url;
        messageType = /\.mp4|video/i.test(String(storyUrl || '')) ? 'video' : 'image';
      } else if (messageType === 'file') {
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
      instagramAccountId: instance.instagramAccountId,
    });
    const customerPhone = isFromMe ? recipientId : senderId;
    const referral = extractMetaAdsReferral(messagingItem);

    try {
      const normalizedMessage = {
        id: messageId,
        providerInstanceId: instance.id,
        customerPhone: customerPhone,
        customerName: `Instagram User ${customerPhone}`,
        type: messageType === 'file' ? 'document' : (messageType as any),
        content: text || (storyKind === 'mention' ? 'Mentioned you in their story' : ''),
        mediaUrl,
        mimeType,
        fileName,
        timestamp: new Date(messagingItem.timestamp),
        fromMe: isFromMe,
        rawPayload: messagingItem,
        channel: 'instagram',
        mediaSource: 'graph',
        referral,
        ...(storyKind
          ? { extraMetadata: { igStory: { kind: storyKind, url: storyUrl ?? null, id: messagingItem.message?.reply_to?.story?.id ?? null } } }
          : {}),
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
        `Error processing Instagram message: ${error.message}`,
        error.stack,
      );
    }
  }
}
