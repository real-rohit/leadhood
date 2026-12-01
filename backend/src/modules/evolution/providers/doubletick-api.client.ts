import { type DoubletickTemplateHeader, extractDoubletickTemplateHeader } from '../utils/doubletick-template-header.util.js';
import { Injectable, Logger } from '@nestjs/common';
import { toWhatsAppText } from '../../../shared/utils/chat-formatting.util.js';
import axios from 'axios';
import { isDoubletickApiDisabled } from './doubletick-env.js';
import { assertOutboundAllowed } from '../../../shared/utils/outbound-guard.util.js';
import { buildDoubletickOutboundMediaPayload } from '../utils/doubletick-payload.util.js';

export interface DoubletickTemplateMessage {
  to: string;
  from?: string;
  /** UUID v4 we choose; DoubleTick uses it as the message id. */
  messageId?: string;
  templateName: string;
  language: string;
  bodyPlaceholders?: string[];
  header?: DoubletickTemplateHeader;
}

@Injectable()
export class DoubletickApiClient {
  private readonly logger = new Logger(DoubletickApiClient.name);
  private readonly baseUrl = 'https://public.doubletick.io';

  private isDisabled(): boolean {
    return isDoubletickApiDisabled();
  }

  async sendText(apiKey: string, to: string, text: string, fromPhone?: string) {
    assertOutboundAllowed(to);
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping text send to ${to}`);
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    try {
      const response = await axios.post(
        `${this.baseUrl}/whatsapp/message/text`,
        {
          to: to,
          from: fromPhone || 'default', // Using default if no phone is specified, though best practice is to pass it.
          content: {
            text: toWhatsAppText(text),
          },
        },
        {
          headers: {
            Authorization: `${apiKey}`,
            'Content-Type': 'application/json',
          },
        },
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to send DoubleTick text to ${to}`,
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  async setWebhooks(
    apiKey: string,
    webhookUrl: string,
    wabaNumbers: string[] = [],
  ) {
    if (this.isDisabled()) {
      this.logger.warn(
        `[DISABLE_DOUBLETICK_API] Skipping webhook registration for ${webhookUrl}`,
      );
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    try {
      const response = await axios.post(
        `${this.baseUrl}/v2/webhook/register`,
        {
          method: 'POST',
          url: webhookUrl,
          bodyFormat: 'JSON',
          webhookEvents: [
            'MESSAGE_RECEIVED',
            'MESSAGE_STATUS_UPDATE',
            'RAW_CLOUD_API_WEBHOOK',
            // Template approval status changes (delivered as event TEMPLATE_STATUS_UPDATE).
            'TEMPLATE_UPDATE',
          ],
          retryOnTimeout: true,
          name: 'Leadhood Webhook',
          wabaNumbers: wabaNumbers, // If empty, might apply to all or fail depending on DT implementation
        },
        {
          headers: {
            Authorization: `${apiKey}`,
            'Content-Type': 'application/json',
          },
        },
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to register DoubleTick webhook:`,
        error?.response?.data || error.message,
      );
      throw new Error(
        `Failed to register webhook in DoubleTick: ${JSON.stringify(error?.response?.data || error.message)}`,
      );
    }
  }

  async sendMedia(
    apiKey: string,
    to: string,
    mediaUrl: string,
    mediaType: string,
    caption?: string,
    fileName?: string,
    fromPhone?: string,
  ) {
    assertOutboundAllowed(to);
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping media send to ${to}`);
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    try {
      const { endpoint, content } = buildDoubletickOutboundMediaPayload(
        mediaUrl,
        mediaType,
        caption ? toWhatsAppText(caption) : caption,
        fileName,
      );
      const response = await axios.post(
        `${this.baseUrl}/whatsapp/message/${endpoint}`,
        {
          to: to,
          from: fromPhone || 'default',
          content,
        },
        {
          headers: {
            Authorization: `${apiKey}`,
            'Content-Type': 'application/json',
          },
        },
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to send DoubleTick media to ${to}`,
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  async sendTemplate(
    apiKey: string,
    to: string,
    templateName: string,
    language: string,
    bodyPlaceholders: string[] = [],
    fromPhone?: string,
    header?: DoubletickTemplateHeader,
  ) {
    assertOutboundAllowed(to);
    if (this.isDisabled()) {
      this.logger.warn(
        `[DISABLE_DOUBLETICK_API] Skipping template send ${templateName} to ${to}`,
      );
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    try {
      return await this.postTemplateMessages(apiKey, [
        {
          to,
          from: fromPhone,
          templateName,
          language,
          bodyPlaceholders,
          header,
        },
      ]);
    } catch (error: any) {
      this.logger.error(
        `Failed to send DoubleTick template ${templateName} to ${to}`,
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  /**
   * Many template messages in one request — the endpoint takes a `messages`
   * array, so a broadcast batch costs one HTTP round trip instead of N.
   */
  async sendTemplateBatch(
    apiKey: string,
    batch: DoubletickTemplateMessage[],
  ) {
    if (this.isDisabled()) {
      this.logger.warn(
        `[DISABLE_DOUBLETICK_API] Skipping template batch of ${batch.length}`,
      );
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    try {
      return await this.postTemplateMessages(apiKey, batch);
    } catch (error: any) {
      this.logger.error(
        `Failed to send DoubleTick template batch of ${batch.length}`,
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  private async postTemplateMessages(
    apiKey: string,
    batch: DoubletickTemplateMessage[],
  ) {
    for (const message of batch) assertOutboundAllowed(message.to);
    const response = await axios.post(
      `${this.baseUrl}/whatsapp/message/template`,
      {
        messages: batch.map((message) => {
          const content: Record<string, any> = {
            templateName: message.templateName,
            language: message.language || 'en',
          };
          const placeholders = message.bodyPlaceholders || [];
          if (placeholders.length > 0) {
            content.templateData = { body: { placeholders } };
          }
          if (message.header) {
            content.templateData = {
              ...content.templateData,
              header: message.header,
            };
          }
          return {
            to: message.to,
            from: message.from || 'default',
            ...(message.messageId ? { messageId: message.messageId } : {}),
            content,
          };
        }),
      },
      {
        headers: {
          Authorization: `${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      },
    );
    return response.data;
  }

  async getTemplates(apiKey: string) {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping templates fetch`);
      return { templates: [] };
    }
    try {
      const response = await axios.get(
        `${this.baseUrl}/v2/templates?status=APPROVED&allWabaPhoneNumbers=true`,
        {
          headers: {
            Authorization: `${apiKey}`,
          },
        },
      );

      const list = response.data?.templates || response.data?.data || response.data?.messages || (Array.isArray(response.data) ? response.data : []);

      const templates = list.map((item: any) => {
        let buttons = [];
        if (item.buttons) {
          buttons = item.buttons;
        } else if (Array.isArray(item.components)) {
          const buttonsComp = item.components.find(
            (c: any) => String(c.type || '').toUpperCase() === 'BUTTONS',
          );
          if (buttonsComp && buttonsComp.buttons) {
            buttons = buttonsComp.buttons;
          }
        }
        return {
          name: item.name || item.templateName,
          language: item.language || item.lang,
          category: item.category,
          status: item.status,
          bodyText: extractDoubleTickTemplateBodyText(item),
          ...extractDoubletickTemplateHeader(item),
          headerText: extractDoubleTickTemplateHeaderText(item) || extractDoubletickTemplateHeader(item).headerText,
          buttons: buttons.map((b: any) => ({
            type: b.type,
            text: b.text || b.payload,
          })),
        };
      });

      return { templates };
    } catch (error: any) {
      this.logger.error(
        `Failed to fetch DoubleTick templates`,
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  /**
   * Every template on the account (all statuses), raw DoubleTick items:
   * { id, name, language, category, status, rejectedReason, wabaPhoneNumber, components[] }.
   */
  async listAllTemplates(apiKey: string): Promise<DoubletickTemplateListItem[]> {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping templates fetch (all statuses)`);
      return [];
    }
    const response = await axios.get(
      `${this.baseUrl}/v2/templates?status=ALL&allWabaPhoneNumbers=true`,
      { headers: { Authorization: `${apiKey}` } },
    );
    const data = response.data;
    return data?.templates || data?.data || (Array.isArray(data) ? data : []);
  }

  /**
   * POST /media/upload (multipart, max 16 MB) — DoubleTick-hosted copy of a file.
   * Template header samples must be DoubleTick-hosted: with an outside link DoubleTick
   * marks the template FAILED ("Unable to generate sample media").
   */
  async uploadMedia(
    apiKey: string,
    file: { data: Buffer; fileName: string; mimeType: string },
  ): Promise<{ mediaUrl: string; expiresIn?: number }> {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping media upload ${file.fileName}`);
      return { mediaUrl: '', expiresIn: 0 };
    }
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.data)], { type: file.mimeType }), file.fileName);
    const response = await axios.post(`${this.baseUrl}/media/upload`, form, {
      headers: { Authorization: `${apiKey}` },
      maxBodyLength: 20 * 1024 * 1024,
    });
    return response.data;
  }

  /** POST /template — submits a new template to Meta for review. */
  async createTemplate(apiKey: string, payload: DoubletickCreateTemplatePayload) {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping template create ${payload.name}`);
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    const response = await axios.post(`${this.baseUrl}/template`, payload, {
      headers: { Authorization: `${apiKey}`, 'Content-Type': 'application/json' },
    });
    return response.data;
  }

  /** PATCH /template/{templateId} — resubmits an edited template. */
  async editTemplate(
    apiKey: string,
    templateId: string,
    payload: DoubletickCreateTemplatePayload,
  ) {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping template edit ${payload.name}`);
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    const response = await axios.patch(
      `${this.baseUrl}/template/${encodeURIComponent(templateId)}`,
      payload,
      { headers: { Authorization: `${apiKey}`, 'Content-Type': 'application/json' } },
    );
    return response.data;
  }

  /** DELETE /template — body { name, wabaPhoneNumber? }. */
  async deleteTemplate(apiKey: string, name: string, wabaPhoneNumber?: string | null) {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping template delete ${name}`);
      return { skipped: true, reason: 'DISABLE_DOUBLETICK_API' };
    }
    const response = await axios.delete(`${this.baseUrl}/template`, {
      headers: { Authorization: `${apiKey}`, 'Content-Type': 'application/json' },
      data: { name, ...(wabaPhoneNumber ? { wabaPhoneNumber } : {}) },
    });
    return response.data;
  }

  /**
   * One cheap signed-in call (wallet balance read) to check a DoubleTick API key before a number
   * is saved as connected. 'invalid' = DoubleTick refused the key; 'unreachable' = no answer.
   */
  async verifyApiKey(apiKey: string): Promise<'ok' | 'invalid' | 'unreachable'> {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping API key check`);
      return 'ok';
    }
    try {
      await axios.get(`${this.baseUrl}/wallet/balance`, {
        headers: { Authorization: `${apiKey}` },
        timeout: 10_000,
      });
      return 'ok';
    } catch (err: any) {
      const status = Number(err?.response?.status);
      if (status === 401 || status === 403) return 'invalid';
      // Any other answer from DoubleTick (e.g. 404 for an account without a wallet) means the
      // key itself was accepted.
      if (status >= 400 && status < 500) return 'ok';
      return 'unreachable';
    }
  }

  /**
   * GET /wallet/balance — the DoubleTick account's wallet (one wallet per DoubleTick org, shared by
   * all its numbers). Both fields are null when the account has no wallet.
   * https://docs.doubletick.io/reference/get-wallet-balanace-for-org
   */
  async getWalletBalance(apiKey: string): Promise<{ balance: number | null; currencyCode: string | null }> {
    if (this.isDisabled()) {
      this.logger.warn(`[DISABLE_DOUBLETICK_API] Skipping wallet balance read`);
      return { balance: null, currencyCode: null };
    }
    const response = await axios.get(`${this.baseUrl}/wallet/balance`, {
      headers: { Authorization: `${apiKey}` },
      timeout: 10_000,
    });
    const data = (response.data || {}) as Record<string, unknown>;
    const raw = data.balance;
    const balance = raw === null || raw === undefined || raw === '' ? null : Number(raw);
    return {
      balance: balance !== null && Number.isFinite(balance) ? balance : null,
      currencyCode: data.currencyCode ? String(data.currencyCode) : null,
    };
  }
}

/** One item of GET /v2/templates (DoubleTick public API). */
export interface DoubletickTemplateListItem {
  id?: number | string;
  name: string;
  language: string;
  category: string;
  status: string;
  rejectedReason?: string;
  wabaPhoneNumber?: string;
  components?: Array<{
    type: string;
    format?: string;
    text?: string;
    variables?: Array<{ name?: string; mediaUrl?: string; fileName?: string }>;
    buttons?: Array<{ type: string; text?: string; url?: string; phoneNumber?: string }>;
  }>;
}

/** Body of POST /template and PATCH /template/{id}. */
export interface DoubletickCreateTemplatePayload {
  name: string;
  language: string;
  category: 'MARKETING' | 'UTILITY';
  allowCategoryUpdate?: boolean;
  wabaNumbers?: string[];
  components: {
    header?: {
      format: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT';
      text?: string;
      example?: Record<string, string>;
    };
    body: { text: string; example?: Record<string, string> };
    footer?: { text: string };
    buttons?: Array<{ type: string; text?: string; url?: string; phoneNumber?: string }>;
  };
}

/** BODY text from Meta/DoubleTick template library shapes. */
export function extractDoubleTickTemplateBodyText(item: any): string | null {
  if (!item || typeof item !== 'object') return null;

  if (typeof item.bodyText === 'string' && item.bodyText.trim()) {
    return item.bodyText.trim();
  }
  if (typeof item.body === 'string' && item.body.trim()) {
    return item.body.trim();
  }
  if (item.body && typeof item.body === 'object') {
    if (typeof item.body.text === 'string' && item.body.text.trim()) {
      return item.body.text.trim();
    }
  }

  const components = item.components || item.template?.components;
  if (typeof components?.body?.text === 'string') return components.body.text.trim() || null;
  if (Array.isArray(components)) {
    const bodyComp = components.find(
      (c: any) => String(c?.type || '').toUpperCase() === 'BODY',
    );
    if (bodyComp) {
      if (typeof bodyComp.text === 'string' && bodyComp.text.trim()) {
        return bodyComp.text.trim();
      }
      if (typeof bodyComp.body === 'string' && bodyComp.body.trim()) {
        return bodyComp.body.trim();
      }
    }
  }

  return null;
}

export function extractDoubleTickTemplateHeaderText(item: any): string | null {
  if (!item || typeof item !== 'object') return null;
  if (typeof item.headerText === 'string' && item.headerText.trim()) {
    return item.headerText.trim();
  }
  const components = item.components || item.template?.components;
  if (Array.isArray(components)) {
    const headerComp = components.find(
      (c: any) => String(c?.type || '').toUpperCase() === 'HEADER',
    );
    if (headerComp) {
      if (typeof headerComp.text === 'string' && headerComp.text.trim()) {
        return headerComp.text.trim();
      }
      if (typeof headerComp.caption === 'string' && headerComp.caption.trim()) {
        return headerComp.caption.trim();
      }
    }
  }
  return null;
}

