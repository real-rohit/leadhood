import { Injectable, Logger, Optional } from '@nestjs/common';
import { metaGraphVersion } from '../../evolution/providers/meta-cloud-env.js';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { toPlainChatText } from '../../../shared/utils/chat-formatting.util.js';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { DatabaseService } from '../../../core/database/database.service.js';
import * as schema from '../../../core/database/schema/index.js';
import { eq } from 'drizzle-orm';
import { assertOutboundAllowed } from '../../../shared/utils/outbound-guard.util.js';
import { metaDmTagFields } from '../../../shared/utils/meta-dm-window.util.js';
import {
  META_PAGE_MESSAGING_SUBSCRIBED_FIELDS,
  META_PAGE_SUBSCRIBED_FIELDS_WITHOUT_LEADGEN,
} from '../../../shared/utils/meta-webhook-messaging.util.js';

@Injectable()
export class MessengerGraphService {
  private readonly logger = new Logger(MessengerGraphService.name);
  /** One Graph version for every Meta call (META_GRAPH_VERSION). */
  private get API_VERSION(): string {
    return metaGraphVersion();
  }

  constructor(
    private readonly httpService: HttpService,
    private readonly databaseService: DatabaseService,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  /**
   * The instance with the token to send with: the token saved on the inbox first, the "Connect Meta"
   * Page token only when none is saved. A Connect Meta app without Advanced Access can only message
   * app testers, so it must not take over an inbox that already answers real customers.
   */
  private async loadInstance(instanceId: string) {
    const instance =
      await this.databaseService.db.query.messengerInstances.findFirst({
        where: eq(schema.messengerInstances.id, instanceId),
      });
    if (!instance || !this.tokens) return instance;
    if (instance.pageAccessToken) return instance;
    const token = await this.tokens
      .tokenOr(instance.organizationId, { page: instance.pageId }, instance.pageAccessToken)
      .catch(() => instance.pageAccessToken);
    return { ...instance, pageAccessToken: token };
  }

  async sendText(
    instanceId: string,
    recipientId: string,
    text: string,
    opts: { humanAgent?: boolean } = {},
  ) {
    assertOutboundAllowed(recipientId);
    const instance = await this.loadInstance(instanceId);

    if (!instance || !instance.pageAccessToken) {
      throw new Error('Invalid Messenger instance or missing access token');
    }

    const url = `https://graph.facebook.com/${this.API_VERSION}/me/messages`;

    const payload = {
      recipient: { id: recipientId },
      // 24 h – 7 days after the customer's last message a person may still reply (Human Agent tag).
      ...metaDmTagFields(opts.humanAgent),
      message: { text: toPlainChatText(text) },
    };

    try {
      const response = await lastValueFrom(
        this.httpService.post(url, payload, {
          params: { access_token: instance.pageAccessToken },
        }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to send text message via Facebook Messenger Graph API`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  async sendMedia(
    instanceId: string,
    recipientId: string,
    mediaUrl: string,
    mediaType: string,
    opts: { humanAgent?: boolean } = {},
  ) {
    assertOutboundAllowed(recipientId);
    const instance = await this.loadInstance(instanceId);

    if (!instance || !instance.pageAccessToken) {
      throw new Error('Invalid Messenger instance or missing access token');
    }

    const url = `https://graph.facebook.com/${this.API_VERSION}/me/messages`;
    const fbMediaType = this.resolveGraphAttachmentType(mediaType, mediaUrl);

    const payload = {
      recipient: { id: recipientId },
      // 24 h – 7 days after the customer's last message a person may still reply (Human Agent tag).
      ...metaDmTagFields(opts.humanAgent),
      message: {
        attachment: {
          type: fbMediaType,
          payload: { url: mediaUrl },
        },
      },
    };

    try {
      const response = await lastValueFrom(
        this.httpService.post(url, payload, {
          params: { access_token: instance.pageAccessToken },
        }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to send media message via Facebook Messenger Graph API`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  private resolveGraphAttachmentType(
    mediaType: string,
    mediaUrl: string,
  ): 'image' | 'video' | 'audio' | 'file' {
    if (mediaType === 'document' || mediaType === 'file') return 'file';
    if (mediaType === 'video' || /\.(mp4|mov|webm)$/i.test(mediaUrl)) {
      return 'video';
    }
    if (mediaType === 'audio' || /\.(mp3|ogg|wav|m4a)$/i.test(mediaUrl)) {
      return 'audio';
    }
    return 'image';
  }

  async getUserProfile(instanceId: string, psid: string) {
    const instance = await this.loadInstance(instanceId);

    if (!instance || !instance.pageAccessToken) {
      throw new Error('Invalid Messenger instance or missing access token');
    }

    const url = `https://graph.facebook.com/${this.API_VERSION}/${psid}`;

    try {
      const response = await lastValueFrom(
        this.httpService.get(url, {
          params: {
            fields: 'first_name,last_name,profile_pic',
            access_token: instance.pageAccessToken,
          },
        }),
      );
      return {
        firstName: response.data.first_name,
        lastName: response.data.last_name,
        profilePic: response.data.profile_pic,
      };
    } catch (error: any) {
      this.logger.error(
        `Failed to fetch Messenger user profile for PSID ${psid}`,
        error.response?.data || error.message,
      );
      return null;
    }
  }

  /**
   * Ensure Page Inbox / Business Suite agent replies (message_echoes) and
   * handover standby events reach our webhook — same role as DoubleTick status
   * webhooks for agent UI sends.
   */
  async subscribePageMessagingFields(
    pageId: string,
    pageAccessToken: string,
  ): Promise<void> {
    const url = `https://graph.facebook.com/${this.API_VERSION}/${pageId}/subscribed_apps`;
    // With `leadgen` first; a Page token without lead access makes Meta reject the whole call,
    // so the second try keeps messaging subscribed.
    const attempts = [META_PAGE_MESSAGING_SUBSCRIBED_FIELDS, META_PAGE_SUBSCRIBED_FIELDS_WITHOUT_LEADGEN];
    for (const [i, fields] of attempts.entries()) {
      try {
        await lastValueFrom(
          this.httpService.post(url, null, {
            params: {
              access_token: pageAccessToken,
              subscribed_fields: fields.join(','),
            },
          }),
        );
        this.logger.log(
          `Subscribed page ${pageId} to messaging fields (incl. message_echoes${i === 0 ? ', leadgen' : '; leadgen not allowed for this token'})`,
        );
        return;
      } catch (error: any) {
        this.logger.warn(
          `Failed to subscribe page ${pageId} messaging fields${i === 0 ? ' with leadgen' : ''}: ${
            JSON.stringify(error.response?.data) || error.message
          }`,
        );
      }
    }
  }
}
