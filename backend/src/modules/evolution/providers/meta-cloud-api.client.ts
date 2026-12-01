import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { toWhatsAppText } from '../../../shared/utils/chat-formatting.util.js';
import { assertOutboundAllowed } from '../../../shared/utils/outbound-guard.util.js';
import {
  isMetaCloudApiDisabled,
  metaAppId,
  metaAppSecret,
  metaGraphBaseUrl,
} from './meta-cloud-env.js';

/** What the outbound processor knows about one connected Cloud API number. */
export interface MetaCloudCredentials {
  phoneNumberId: string;
  accessToken: string;
}

/** Media to send: bytes we read from our own storage, or a public link. */
export type MetaCloudMedia =
  | { kind: 'bytes'; base64: string; mimeType: string; fileName?: string }
  | { kind: 'link'; url: string };

export interface MetaTemplateComponentInput {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';
  format?: 'TEXT';
  text?: string;
  example?: Record<string, unknown>;
  buttons?: Array<{
    type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
    text: string;
    url?: string;
    phone_number?: string;
  }>;
}

export interface MetaTemplateCreateInput {
  name: string;
  language: string;
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
  components: MetaTemplateComponentInput[];
}

/** WhatsApp media kind from a CRM mime/media type string. */
export function metaMediaKind(
  mediaType: string,
): 'image' | 'video' | 'audio' | 'document' {
  const normalized = (mediaType || '').toLowerCase();
  if (normalized.includes('image')) return 'image';
  if (normalized.includes('video')) return 'video';
  if (normalized.includes('audio')) return 'audio';
  return 'document';
}

/** Cloud API wants the number in international format, digits only. */
export function toMetaRecipient(to: string): string {
  return String(to ?? '')
    .split('@')[0]
    .replace(/\D/g, '');
}

/**
 * Thin client for the WhatsApp Cloud API (graph.facebook.com) used by the
 * `meta_cloud` provider. Every call takes the connected number's own token,
 * so one client serves every client business.
 */
@Injectable()
export class MetaCloudApiClient {
  private readonly logger = new Logger(MetaCloudApiClient.name);

  private auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  private async postMessage(
    creds: MetaCloudCredentials,
    to: string,
    body: Record<string, unknown>,
    label: string,
  ) {
    assertOutboundAllowed(to);
    if (isMetaCloudApiDisabled()) {
      this.logger.warn(`[DISABLE_META_CLOUD_API] Skipping ${label} to ${to}`);
      return { skipped: true, reason: 'DISABLE_META_CLOUD_API' };
    }
    try {
      const response = await axios.post(
        `${metaGraphBaseUrl()}/${creds.phoneNumberId}/messages`,
        {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toMetaRecipient(to),
          ...body,
        },
        {
          headers: {
            ...this.auth(creds.accessToken),
            'Content-Type': 'application/json',
          },
        },
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to send Meta Cloud ${label} to ${to}`,
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  async sendText(creds: MetaCloudCredentials, to: string, text: string) {
    return this.postMessage(
      creds,
      to,
      { type: 'text', text: { body: toWhatsAppText(text), preview_url: true } },
      'text',
    );
  }

  async sendMedia(
    creds: MetaCloudCredentials,
    to: string,
    media: MetaCloudMedia,
    mediaType: string,
    caption?: string,
    fileName?: string,
  ) {
    const kind = metaMediaKind(mediaType);
    let ref: Record<string, unknown>;
    if (media.kind === 'bytes') {
      if (isMetaCloudApiDisabled()) {
        this.logger.warn(
          `[DISABLE_META_CLOUD_API] Skipping media send to ${to}`,
        );
        return { skipped: true, reason: 'DISABLE_META_CLOUD_API' };
      }
      assertOutboundAllowed(to);
      const id = await this.uploadMedia(creds, media);
      ref = { id };
    } else {
      ref = { link: media.url };
    }
    if (caption && kind !== 'audio') ref.caption = toWhatsAppText(caption);
    if (kind === 'document' && fileName) ref.filename = fileName;
    return this.postMessage(creds, to, { type: kind, [kind]: ref }, 'media');
  }

  /**
   * Send an approved template. `components` (header media, named / numbered body values,
   * button values) comes from buildMetaTemplateSendComponents; a plain string list is still
   * taken as numbered body values.
   */
  async sendTemplate(
    creds: MetaCloudCredentials,
    to: string,
    templateName: string,
    language: string,
    componentsOrBodyValues: Array<Record<string, unknown>> | string[] = [],
  ) {
    const list = componentsOrBodyValues as unknown[];
    const components: Array<Record<string, unknown>> = list.length
      ? typeof list[0] === 'string'
        ? [
            {
              type: 'body',
              parameters: (list as string[]).map((text) => ({
                type: 'text',
                text,
              })),
            },
          ]
        : (list as Array<Record<string, unknown>>)
      : [];
    return this.postMessage(
      creds,
      to,
      {
        type: 'template',
        template: {
          name: templateName,
          language: { code: language || 'en' },
          ...(components.length ? { components } : {}),
        },
      },
      `template ${templateName}`,
    );
  }

  /**
   * Interactive message (single product, product list, catalog message…). Free-form, so it only
   * goes through while the customer's 24-hour window is open.
   */
  async sendInteractive(
    creds: MetaCloudCredentials,
    to: string,
    interactive: Record<string, unknown>,
  ) {
    return this.postMessage(
      creds,
      to,
      { type: 'interactive', interactive },
      `interactive ${typeof interactive?.type === 'string' ? interactive.type : ''}`,
    );
  }

  /** Upload bytes to the number's media store; returns the media id to send. */
  async uploadMedia(
    creds: MetaCloudCredentials,
    media: Extract<MetaCloudMedia, { kind: 'bytes' }>,
  ): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', media.mimeType);
    form.append(
      'file',
      new Blob([Buffer.from(media.base64, 'base64')], { type: media.mimeType }),
      media.fileName || 'file',
    );
    const response = await axios.post(
      `${metaGraphBaseUrl()}/${creds.phoneNumberId}/media`,
      form,
      { headers: this.auth(creds.accessToken) },
    );
    const id = response.data?.id;
    if (!id) throw new Error('Meta Cloud media upload returned no id');
    return String(id);
  }

  /** Inbound media: id → short-lived URL → bytes (URL needs the token too). */
  async downloadMedia(
    accessToken: string,
    mediaId: string,
  ): Promise<{ buffer: Buffer; mimeType?: string }> {
    const meta = await axios.get(`${metaGraphBaseUrl()}/${mediaId}`, {
      headers: this.auth(accessToken),
    });
    const url = meta.data?.url;
    if (!url) throw new Error(`Meta Cloud media ${mediaId} has no url`);
    const file = await axios.get(url, {
      headers: this.auth(accessToken),
      responseType: 'arraybuffer',
    });
    return {
      buffer: Buffer.from(file.data),
      mimeType: meta.data?.mime_type || file.headers?.['content-type'],
    };
  }

  // ── Templates (WABA level) ────────────────────────────────────────────

  async listTemplates(accessToken: string, wabaId: string) {
    const templates: any[] = [];
    let url: string | null =
      `${metaGraphBaseUrl()}/${wabaId}/message_templates?limit=100&fields=id,name,language,status,category,components,rejected_reason,quality_score,parameter_format`;
    while (url && templates.length < 1000) {
      const response: { data: any } = await axios.get(url, {
        headers: this.auth(accessToken),
      });
      templates.push(...(response.data?.data || []));
      url = response.data?.paging?.next || null;
    }
    return templates;
  }

  async createTemplate(
    accessToken: string,
    wabaId: string,
    input: MetaTemplateCreateInput | Record<string, unknown>,
  ) {
    const response = await axios.post(
      `${metaGraphBaseUrl()}/${wabaId}/message_templates`,
      input,
      {
        headers: {
          ...this.auth(accessToken),
          'Content-Type': 'application/json',
        },
      },
    );
    return response.data as { id: string; status: string; category: string };
  }

  /** Change an existing template's content (Meta reviews it again). */
  async editTemplate(
    accessToken: string,
    templateId: string,
    input: { category?: string; components: Array<Record<string, unknown>> },
  ) {
    const response = await axios.post(
      `${metaGraphBaseUrl()}/${templateId}`,
      input,
      {
        headers: {
          ...this.auth(accessToken),
          'Content-Type': 'application/json',
        },
      },
    );
    return response.data as { success?: boolean };
  }

  /**
   * Resumable Upload API: the sample file of a media header. Returns the handle that goes
   * into the template's `example.header_handle`.
   */
  async uploadTemplateSample(
    accessToken: string,
    file: { data: Buffer; fileName: string; mimeType: string },
  ): Promise<string> {
    const appId = metaAppId();
    if (!appId) throw new Error('META_APP_ID is not configured');
    const session = await axios.post(
      `${metaGraphBaseUrl()}/${appId}/uploads`,
      null,
      {
        headers: this.auth(accessToken),
        params: {
          file_name: file.fileName,
          file_length: file.data.length,
          file_type: file.mimeType,
        },
      },
    );
    const sessionId = session.data?.id;
    if (!sessionId) throw new Error('Meta did not open an upload session');
    const upload = await axios.post(
      `${metaGraphBaseUrl()}/${sessionId}`,
      file.data,
      {
        headers: {
          Authorization: `OAuth ${accessToken}`,
          file_offset: '0',
          'Content-Type': 'application/octet-stream',
        },
        maxBodyLength: Infinity,
      },
    );
    const handle = upload.data?.h;
    if (!handle) throw new Error('Meta did not return a file handle');
    return String(handle);
  }

  async deleteTemplate(accessToken: string, wabaId: string, name: string) {
    const response = await axios.delete(
      `${metaGraphBaseUrl()}/${wabaId}/message_templates`,
      { headers: this.auth(accessToken), params: { name } },
    );
    return response.data;
  }

  // ── Onboarding (Embedded Signup) ──────────────────────────────────────

  /** Exchange the Embedded Signup code for the client's business token. */
  async exchangeCode(code: string): Promise<string> {
    const clientId = metaAppId();
    const clientSecret = metaAppSecret();
    if (!clientId || !clientSecret) {
      throw new Error('META_APP_ID / META_APP_SECRET are not configured');
    }
    const response = await axios.get(
      `${metaGraphBaseUrl()}/oauth/access_token`,
      {
        params: { client_id: clientId, client_secret: clientSecret, code },
      },
    );
    const token = response.data?.access_token;
    if (!token) throw new Error('Meta did not return an access token');
    return String(token);
  }

  /**
   * The WhatsApp numbers an Embedded Signup token was granted for, read from the token itself
   * (debug_token → granted WhatsApp account ids → their numbers). Used when the popup returned
   * the code but its "session info" message with the ids never reached the page.
   */
  async listSignupNumbers(
    accessToken: string,
  ): Promise<
    Array<{ wabaId: string; phoneNumberId: string; displayPhoneNumber: string }>
  > {
    const debug = await axios.get(`${metaGraphBaseUrl()}/debug_token`, {
      params: { input_token: accessToken, access_token: this.appToken() },
    });
    const wabaIds = new Set<string>();
    const granular = debug.data?.data?.granular_scopes;
    for (const g of Array.isArray(granular) ? granular : []) {
      const scope = String(g?.scope ?? '');
      if (!scope.startsWith('whatsapp_business_')) continue;
      for (const id of Array.isArray(g?.target_ids) ? g.target_ids : []) {
        if (/^\d+$/.test(String(id))) wabaIds.add(String(id));
      }
    }
    const out: Array<{
      wabaId: string;
      phoneNumberId: string;
      displayPhoneNumber: string;
    }> = [];
    for (const wabaId of wabaIds) {
      const response = await axios.get(
        `${metaGraphBaseUrl()}/${wabaId}/phone_numbers`,
        {
          headers: this.auth(accessToken),
          params: { fields: 'id,display_phone_number', limit: 100 },
        },
      );
      for (const n of Array.isArray(response.data?.data)
        ? response.data.data
        : []) {
        if (!n?.id || out.some((o) => o.phoneNumberId === String(n.id)))
          continue;
        out.push({
          wabaId,
          phoneNumberId: String(n.id),
          displayPhoneNumber: String(n.display_phone_number ?? ''),
        });
      }
    }
    return out;
  }

  /** Point the WABA's webhooks (messages, statuses) at our app. */
  async subscribeApp(accessToken: string, wabaId: string) {
    const response = await axios.post(
      `${metaGraphBaseUrl()}/${wabaId}/subscribed_apps`,
      {},
      { headers: this.auth(accessToken) },
    );
    return response.data;
  }

  async unsubscribeApp(accessToken: string, wabaId: string) {
    const response = await axios.delete(
      `${metaGraphBaseUrl()}/${wabaId}/subscribed_apps`,
      { headers: this.auth(accessToken) },
    );
    return response.data;
  }

  /** Register the number for Cloud API use (needed once per new number). */
  async registerNumber(
    accessToken: string,
    phoneNumberId: string,
    pin: string,
  ) {
    const response = await axios.post(
      `${metaGraphBaseUrl()}/${phoneNumberId}/register`,
      { messaging_product: 'whatsapp', pin },
      { headers: this.auth(accessToken) },
    );
    return response.data;
  }

  async getPhoneNumber(accessToken: string, phoneNumberId: string) {
    const response = await axios.get(`${metaGraphBaseUrl()}/${phoneNumberId}`, {
      headers: this.auth(accessToken),
      params: {
        fields:
          'display_phone_number,verified_name,quality_rating,code_verification_status,status',
      },
    });
    return response.data as {
      id: string;
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      code_verification_status?: string;
      status?: string;
    };
  }

  /**
   * Health fields of one number: quality rating, messaging limit, display-name status.
   * Meta drops fields over time, so a "(#100) nonexisting field" answer falls back to the
   * basic set instead of failing the whole check.
   */
  async getPhoneNumberHealth(accessToken: string, phoneNumberId: string) {
    const full =
      'display_phone_number,verified_name,quality_rating,messaging_limit_tier,name_status,new_name_status,code_verification_status,status,throughput,account_mode,platform_type,is_official_business_account,health_status';
    const basic =
      'display_phone_number,verified_name,quality_rating,name_status,code_verification_status,status';
    const read = async (fields: string) =>
      (
        await axios.get(`${metaGraphBaseUrl()}/${phoneNumberId}`, {
          headers: this.auth(accessToken),
          params: { fields },
        })
      ).data as Record<string, any>;
    try {
      return await read(full);
    } catch (error: any) {
      if (Number(error?.response?.data?.error?.code) !== 100) throw error;
      return read(basic);
    }
  }

  /**
   * Billing view of a WhatsApp account. Meta has no prepaid wallet for a WhatsApp account; the
   * Graph API gives:
   *  - `currency` and `primary_funding_id` (the payment method that pays for messages; empty = no
   *    payment method, paid messages are blocked),
   *  - `pricing_analytics` metric COST/VOLUME between two UNIX times (cost is not returned for
   *    accounts on a Solution Partner's credit line),
   *  - when the funding is an extended credit line the token can read: `credit_available` /
   *    `balance` (spent) / `online_max_balance` (limit).
   */
  async getWabaBilling(
    accessToken: string,
    wabaId: string,
    start: number,
    end: number,
  ): Promise<{
    currency: string | null;
    fundingId: string | null;
    cost: number | null;
    volume: number;
    credit: {
      available: number | null;
      spent: number | null;
      limit: number | null;
      currency: string | null;
    } | null;
  }> {
    const pricing =
      `pricing_analytics.start(${Math.floor(start)}).end(${Math.floor(end)})` +
      '.granularity(MONTHLY).metric_types(COST,VOLUME)';
    const read = async (fields: string) =>
      (
        await axios.get(`${metaGraphBaseUrl()}/${wabaId}`, {
          headers: this.auth(accessToken),
          params: { fields },
          timeout: 15_000,
        })
      ).data as Record<string, any>;
    let data: Record<string, any>;
    try {
      data = await read(`currency,primary_funding_id,${pricing}`);
    } catch (error: any) {
      // Older apps / tokens without analytics access: still show currency and payment method.
      if (Number(error?.response?.data?.error?.code) !== 100) throw error;
      data = await read('currency,primary_funding_id');
    }
    let cost: number | null = null;
    let volume = 0;
    for (const group of data.pricing_analytics?.data || []) {
      for (const point of group?.data_points || []) {
        if (
          point?.cost !== undefined &&
          point?.cost !== null &&
          Number.isFinite(Number(point.cost))
        ) {
          cost = (cost ?? 0) + Number(point.cost);
        }
        volume += Number(point?.volume) || 0;
      }
    }
    const fundingId = data.primary_funding_id
      ? String(data.primary_funding_id)
      : null;
    let credit: {
      available: number | null;
      spent: number | null;
      limit: number | null;
      currency: string | null;
    } | null = null;
    if (fundingId) {
      // Only credit lines are readable; a card funding id returns an error, which is fine.
      try {
        const line = (
          await axios.get(`${metaGraphBaseUrl()}/${fundingId}`, {
            headers: this.auth(accessToken),
            params: { fields: 'credit_available,balance,online_max_balance' },
            timeout: 10_000,
          })
        ).data as Record<string, any>;
        const amount = (v: any): number | null => {
          const raw = v && typeof v === 'object' ? v.amount : v;
          const n =
            raw === undefined || raw === null || raw === '' ? NaN : Number(raw);
          return Number.isFinite(n) ? n : null;
        };
        const cur = (
          line.credit_available ||
          line.balance ||
          line.online_max_balance
        )?.currency;
        credit = {
          available: amount(line.credit_available),
          spent: amount(line.balance),
          limit: amount(line.online_max_balance),
          currency: cur ? String(cur) : null,
        };
        if (
          credit.available === null &&
          credit.spent === null &&
          credit.limit === null
        )
          credit = null;
      } catch {
        credit = null;
      }
    }
    return {
      currency: data.currency ? String(data.currency) : null,
      fundingId,
      cost,
      volume,
      credit,
    };
  }

  /** WhatsApp account state: review status, business verification, send ability. */
  async getWabaHealth(accessToken: string, wabaId: string) {
    const read = async (fields: string) =>
      (
        await axios.get(`${metaGraphBaseUrl()}/${wabaId}`, {
          headers: this.auth(accessToken),
          params: { fields },
        })
      ).data as Record<string, any>;
    try {
      return await read(
        'name,account_review_status,business_verification_status,health_status,whatsapp_business_manager_messaging_limit',
      );
    } catch (error: any) {
      if (Number(error?.response?.data?.error?.code) !== 100) throw error;
      return read('name,account_review_status,business_verification_status');
    }
  }

  // ── App webhook fields (one subscription for the whole Leadhood Meta app) ──

  private appToken(): string {
    const id = metaAppId();
    const secret = metaAppSecret();
    if (!id || !secret) {
      throw new Error('META_APP_ID / META_APP_SECRET are not configured');
    }
    return `${id}|${secret}`;
  }

  /** The app's `whatsapp_business_account` webhook subscription (callback + fields), or null. */
  async getWhatsappWebhookSubscription(): Promise<{
    callbackUrl: string | null;
    fields: string[];
    active: boolean;
  } | null> {
    const response = await axios.get(
      `${metaGraphBaseUrl()}/${metaAppId()}/subscriptions`,
      { params: { access_token: this.appToken() } },
    );
    const row = (response.data?.data || []).find(
      (r: any) => r?.object === 'whatsapp_business_account',
    );
    if (!row) return null;
    return {
      callbackUrl: row.callback_url || null,
      fields: (row.fields || [])
        .map((f: any) => String(f?.name || f))
        .filter(Boolean),
      active: row.active !== false,
    };
  }

  /** Set the app's WhatsApp webhook fields (Meta replaces the list, so pass every field). */
  async setWhatsappWebhookFields(
    callbackUrl: string,
    verifyToken: string,
    fields: string[],
  ) {
    const response = await axios.post(
      `${metaGraphBaseUrl()}/${metaAppId()}/subscriptions`,
      null,
      {
        params: {
          object: 'whatsapp_business_account',
          callback_url: callbackUrl,
          verify_token: verifyToken,
          fields: fields.join(','),
          access_token: this.appToken(),
        },
      },
    );
    return response.data;
  }
}

/** Graph error message for API responses / logs. */
export function metaGraphErrorMessage(error: any): string {
  const err = error?.response?.data?.error;
  if (err?.message) {
    return err.error_user_msg
      ? `${err.message} — ${err.error_user_msg}`
      : err.message;
  }
  return error?.message || String(error);
}
