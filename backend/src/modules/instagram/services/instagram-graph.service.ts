import { Injectable, Logger, Optional } from '@nestjs/common';
import { metaGraphVersion } from '../../evolution/providers/meta-cloud-env.js';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { toPlainChatText } from '../../../shared/utils/chat-formatting.util.js';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { DatabaseService } from '../../../core/database/database.service.js';
import * as schema from '../../../core/database/schema/index.js';
import { eq } from 'drizzle-orm';
import {
  META_PAGE_MESSAGING_SUBSCRIBED_FIELDS,
  META_PAGE_SUBSCRIBED_FIELDS_WITHOUT_LEADGEN,
} from '../../../shared/utils/meta-webhook-messaging.util.js';
import { isMetaSharePermalink } from '../../../shared/utils/meta-attachment-media.util.js';
import { assertOutboundAllowed } from '../../../shared/utils/outbound-guard.util.js';
import { metaDmTagFields } from '../../../shared/utils/meta-dm-window.util.js';
import {
  graphApiErrorMessage,
  instagramGraphBase,
  isInstagramLoginToken,
  isInstagramTokenInvalidError,
  mergeTokenMetadata,
} from '../utils/instagram-token.util.js';

@Injectable()
export class InstagramGraphService {
  private readonly logger = new Logger(InstagramGraphService.name);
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
      await this.databaseService.db.query.instagramInstances.findFirst({
        where: eq(schema.instagramInstances.id, instanceId),
      });
    if (!instance || !this.tokens || !instance.instagramAccountId) return instance;
    if (instance.pageAccessToken) return instance;
    const token = await this.tokens
      .tokenOr(instance.organizationId, { ig: instance.instagramAccountId }, instance.pageAccessToken)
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
      throw new Error('Invalid Instagram instance or missing access token');
    }

    const url = `${instagramGraphBase(instance.pageAccessToken, this.API_VERSION)}/me/messages`;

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
        `Failed to send text message via Instagram Graph API`,
        error.response?.data || error.message,
      );
      await this.flagInvalidToken(instanceId, graphApiErrorMessage(error));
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
      throw new Error('Invalid Instagram instance or missing access token');
    }

    const url = `${instagramGraphBase(instance.pageAccessToken, this.API_VERSION)}/me/messages`;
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
        `Failed to send media message via Instagram Graph API`,
        error.response?.data || error.message,
      );
      await this.flagInvalidToken(instanceId, graphApiErrorMessage(error));
      throw error;
    }
  }

  async validateUserToken(
    accessToken: string,
    igUserId?: string | null,
  ): Promise<{
    id: string;
    username: string | null;
    name: string | null;
  }> {
    // A Facebook Page token's "/me" is the Page, so ask for the linked Instagram account.
    const target =
      isInstagramLoginToken(accessToken) || !igUserId ? 'me' : igUserId;
    const url = `${instagramGraphBase(accessToken, this.API_VERSION)}/${target}`;
    const response = await lastValueFrom(
      this.httpService.get(url, {
        params: {
          fields: 'id,username,name',
          access_token: accessToken,
        },
      }),
    );
    const data = response.data || {};
    return {
      id: String(data.id || ''),
      username: data.username ? String(data.username) : null,
      name: data.name ? String(data.name) : null,
    };
  }

  async refreshLongLivedToken(accessToken: string): Promise<{
    accessToken: string;
    expiresIn: number;
  }> {
    const url = 'https://graph.instagram.com/refresh_access_token';
    const response = await lastValueFrom(
      this.httpService.get(url, {
        params: {
          grant_type: 'ig_refresh_token',
          access_token: accessToken,
        },
      }),
    );
    const data = response.data || {};
    const nextToken = String(data.access_token || '').trim();
    const expiresIn = Number(data.expires_in);
    if (!nextToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new Error('Instagram token refresh returned an invalid payload');
    }
    return { accessToken: nextToken, expiresIn };
  }

  private async flagInvalidToken(instanceId: string, message: string) {
    if (!isInstagramTokenInvalidError(message)) return;
    try {
      const instance =
        await this.databaseService.db.query.instagramInstances.findFirst({
          where: eq(schema.instagramInstances.id, instanceId),
        });
      if (!instance || instance.status === 'ERROR') return;
      await this.databaseService.db
        .update(schema.instagramInstances)
        .set({
          status: 'ERROR',
          metadata: mergeTokenMetadata(instance.metadata, {
            tokenRefreshError: message,
          }),
          updatedAt: new Date(),
        })
        .where(eq(schema.instagramInstances.id, instanceId));
      this.logger.warn(
        `Instagram instance ${instanceId} marked ERROR: ${message}`,
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to flag Instagram token error for ${instanceId}: ${err?.message || err}`,
      );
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

  /**
   * Resolve a downloadable CDN URL for Meta reel/post shares.
   * Webhooks often only send `instagram.com/reel/...` permalinks + reel_video_id.
   */
  async resolvePlayableMediaUrl(opts: {
    accessToken: string;
    mediaUrl?: string | null;
    reelVideoId?: string | null;
    messageId?: string | null;
  }): Promise<string | null> {
    const { accessToken, mediaUrl, reelVideoId, messageId } = opts;
    if (mediaUrl && !isMetaSharePermalink(mediaUrl)) {
      return mediaUrl;
    }

    const candidates: Array<() => Promise<string | null>> = [];
    // Instagram-login tokens (IGAA…) only work on graph.instagram.com; graph.facebook.com
    // just answers "Cannot parse access token".
    const facebookGraphOk = !accessToken.startsWith('IG');

    if (reelVideoId) {
      if (facebookGraphOk) {
        candidates.push(async () =>
          this.graphFieldUrl(
            `https://graph.facebook.com/${this.API_VERSION}/${reelVideoId}`,
            accessToken,
            ['source', 'media_url'],
          ),
        );
      }
      candidates.push(async () =>
        this.graphFieldUrl(
          `https://graph.instagram.com/${this.API_VERSION}/${reelVideoId}`,
          accessToken,
          ['media_url', 'source'],
        ),
      );
    }

    if (messageId) {
      if (facebookGraphOk) {
        candidates.push(async () =>
          this.graphMessageAttachmentUrl(
            `https://graph.facebook.com/${this.API_VERSION}/${messageId}`,
            accessToken,
          ),
        );
      }
      candidates.push(async () =>
        this.graphMessageAttachmentUrl(
          `https://graph.instagram.com/${this.API_VERSION}/${messageId}`,
          accessToken,
        ),
      );
    }

    for (const attempt of candidates) {
      try {
        const resolved = await attempt();
        if (resolved && !isMetaSharePermalink(resolved)) {
          return resolved;
        }
      } catch (error: any) {
        this.logger.debug(
          `Meta media resolve attempt failed: ${
            JSON.stringify(error?.response?.data) || error?.message || error
          }`,
        );
      }
    }

    return null;
  }

  private async graphFieldUrl(
    url: string,
    accessToken: string,
    fields: string[],
  ): Promise<string | null> {
    const response = await lastValueFrom(
      this.httpService.get(url, {
        params: {
          access_token: accessToken,
          fields: fields.join(','),
        },
      }),
    );
    const data = response.data || {};
    for (const field of fields) {
      const value = data[field];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
  }

  private async graphMessageAttachmentUrl(
    url: string,
    accessToken: string,
  ): Promise<string | null> {
    const response = await lastValueFrom(
      this.httpService.get(url, {
        params: {
          access_token: accessToken,
          fields:
            'attachments{mime_type,file_url,image_data,video_data,payload}',
        },
      }),
    );
    const attachments = response.data?.attachments?.data;
    if (!Array.isArray(attachments)) return null;
    for (const att of attachments) {
      const fileUrl = att?.file_url;
      if (typeof fileUrl === 'string' && fileUrl.trim()) return fileUrl.trim();
      const videoUrl = att?.video_data?.url;
      if (typeof videoUrl === 'string' && videoUrl.trim())
        return videoUrl.trim();
      const imageUrl = att?.image_data?.url;
      if (typeof imageUrl === 'string' && imageUrl.trim())
        return imageUrl.trim();
      const payloadUrl =
        att?.payload?.video_url || att?.payload?.media_url || att?.payload?.url;
      if (
        typeof payloadUrl === 'string' &&
        payloadUrl.trim() &&
        !isMetaSharePermalink(payloadUrl)
      ) {
        return payloadUrl.trim();
      }
    }
    return null;
  }

  /**
   * Subscribe the linked Facebook Page so IG Inbox / echo replies hit our webhook.
   * Uses graph.facebook.com (Page subscribed_apps), not graph.instagram.com.
   */
  async subscribePageMessagingFields(
    pageId: string,
    pageAccessToken: string,
  ): Promise<void> {
    if (!pageId || !pageAccessToken) return;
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
          `Subscribed Instagram-linked page ${pageId} to messaging fields (incl. message_echoes${i === 0 ? ', leadgen' : '; leadgen not allowed for this token'})`,
        );
        return;
      } catch (error: any) {
        this.logger.warn(
          `Failed to subscribe Instagram page ${pageId} messaging fields${i === 0 ? ' with leadgen' : ''}: ${
            JSON.stringify(error.response?.data) || error.message
          }`,
        );
      }
    }
  }
}
