import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  Req,
  Res,
  Headers,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { DatabaseService } from '../../../core/database/database.service.js';
import { eq, inArray, or } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { InstagramWebhookService } from '../services/instagram-webhook.service.js';
import {
  metaAppSecret,
  metaWebhookVerifyToken,
} from '../../evolution/providers/meta-cloud-env.js';
import {
  checkMetaWebhookSignature,
  metaWebhookEntryIds,
  metaWebhookSignatureMode,
} from '../../evolution/utils/meta-webhook-signature.util.js';

@Controller('webhooks/instagram')
export class InstagramWebhooksController {
  private readonly logger = new Logger(InstagramWebhooksController.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly webhookService: InstagramWebhookService,
  ) {}

  @Get()
  async verifyWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    if (mode === 'subscribe' && token) {
      // One token for the whole Leadhood Meta app (set once in the app's webhook settings).
      const shared = metaWebhookVerifyToken();
      if (shared && token === shared) {
        res.status(200).send(challenge);
        return;
      }
      // Find an instance with this verify token
      const instance =
        await this.databaseService.db.query.instagramInstances.findFirst({
          where: eq(schema.instagramInstances.verifyToken, token),
        });

      if (instance) {
        this.logger.log(
          `Webhook verified for Instagram Instance: ${instance.name}`,
        );
        res.status(200).send(challenge);
      } else {
        this.logger.warn(
          `Failed webhook verification. Invalid token: ${token}`,
        );
        res.status(403).send();
      }
    } else {
      res.status(400).send();
    }
  }

  @Post()
  async handleIncomingWebhook(
    @Body() payload: any,
    @Res() res: Response,
    @Req() req?: { rawBody?: Buffer },
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    if (!(await this.signatureAllows(payload, req?.rawBody, signature))) {
      res.status(401).send();
      return;
    }

    // Return a '200 OK' response to all events within 20 seconds, otherwise Meta retries
    res.status(200).send('EVENT_RECEIVED');

    try {
      await this.webhookService.processWebhook(payload);
    } catch (error) {
      this.logger.error('Error processing Instagram webhook', error);
    }
  }

  /**
   * Meta signs each POST with the app secret. The Leadhood app secret is tried first, then
   * the own app secret of the accounts named in the payload (accounts on a client's app).
   * META_WEBHOOK_SIGNATURE_MODE=log (default) records a mismatch and still processes it;
   * `enforce` rejects it with 401.
   */
  private async signatureAllows(
    payload: any,
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): Promise<boolean> {
    const appSecret = metaAppSecret();
    let result = checkMetaWebhookSignature({ rawBody, signature, appSecret });
    const entryIds = metaWebhookEntryIds(payload);
    if (!result.valid && signature && rawBody && entryIds.length) {
      const legacySecrets = await this.legacyAppSecrets(entryIds);
      if (legacySecrets.length) {
        result = checkMetaWebhookSignature({
          rawBody,
          signature,
          appSecret,
          legacySecrets,
        });
      }
    }
    if (result.valid) return true;

    const mode = metaWebhookSignatureMode();
    const rejected = mode === 'enforce';
    this.logger.warn(
      `Instagram webhook signature check failed (${result.reason}) for ${entryIds.join(', ') || 'unknown'}: ${rejected ? 'rejected' : 'processed anyway (log mode)'}`,
    );
    try {
      // Only a summary is stored: the body is not trusted.
      await this.databaseService.db.insert(schema.instagramWebhookLogs).values({
        pageId: entryIds[0] || 'unknown',
        eventType: 'signature_rejected',
        payload: {
          reason: result.reason,
          mode,
          object: typeof payload?.object === 'string' ? payload.object.slice(0, 50) : null,
          entryIds,
          hasSignature: Boolean(signature),
          bytes: rawBody?.length ?? null,
        },
        processingStatus: rejected ? 'rejected' : 'signature_mismatch',
        error: `Signature check failed: ${result.reason}`,
      });
    } catch (error: any) {
      this.logger.error(
        `Could not store rejected Instagram webhook: ${error?.message}`,
      );
    }
    return !rejected;
  }

  private async legacyAppSecrets(entryIds: string[]): Promise<string[]> {
    try {
      const rows = await this.databaseService.db
        .select({ appSecret: schema.instagramInstances.appSecret })
        .from(schema.instagramInstances)
        .where(
          or(
            inArray(schema.instagramInstances.pageId, entryIds),
            inArray(schema.instagramInstances.instagramAccountId, entryIds),
          ),
        );
      return rows
        .map((r) => r.appSecret)
        .filter((s): s is string => Boolean(s));
    } catch (error: any) {
      this.logger.error(
        `Could not load Instagram app secrets for the signature check: ${error?.message}`,
      );
      return [];
    }
  }
}
