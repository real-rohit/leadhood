import { Injectable, Logger, Optional } from '@nestjs/common';
import { toWhatsAppText } from '../../../shared/utils/chat-formatting.util.js';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import {
  assertOutboundAllowed,
  OutboundBlockedError,
  outboundSendDisabled,
} from '../../../shared/utils/outbound-guard.util.js';
import { LatencySampler } from '../../../core/latency/latency-sampler.service.js';
import { StatusOnlyNumbersService } from '../services/status-only-numbers.service.js';

/**
 * File name for an Evolution media send. Evolution sets the WhatsApp mimetype from this name, so a
 * photo must never get a .pdf name. `media` is often base64, which can contain "/pdf" by chance —
 * that sent product photos as application/pdf and Meta-hosted numbers dropped them.
 */
export function evolutionMediaFileName(
  mediaType: string,
  fileName?: string,
): string | undefined {
  if (fileName) return fileName;
  if (mediaType === 'document') return `document_${Date.now()}.pdf`;
  return undefined;
}

@Injectable()
export class EvolutionApiClient {
  private readonly logger = new Logger(EvolutionApiClient.name);
  private readonly apiUrl: string;
  private readonly apiKey: string;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly latencySampler: LatencySampler,
    // Status-only numbers: only sendStatus / contact list are allowed (owner rule 2026-11-04).
    @Optional() private readonly statusOnly?: StatusOnlyNumbersService,
  ) {
    this.apiUrl = this.configService.get<string>('EVOLUTION_API_URL')!;
    this.apiKey = this.configService.get<string>('EVOLUTION_API_KEY')!;
    this.latencySampler.hookAxios(this.httpService.axiosRef, 'evolution');
  }

  /** False when this server has no WhatsApp Web (Evolution) service set up (no EVOLUTION_API_URL). */
  isConfigured(): boolean {
    return /^https?:\/\//i.test(String(this.apiUrl ?? '').trim());
  }

  private get headers() {
    return {
      apikey: this.apiKey,
      'Content-Type': 'application/json',
    };
  }

  async createInstance(instanceName: string) {
    const url = `${this.apiUrl}/instance/create`;
    const data = {
      instanceName,
      token: '',
      // false = stay `close` until /connect. qrcode:true immediately
      // goes `connecting`, and Evolution then ignores ?number= (no pairing code).
      qrcode: false,
      integration: 'WHATSAPP-BAILEYS',
    };
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(url, data, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to create instance ${instanceName}`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  async deleteInstance(instanceName: string) {
    const url = `${this.apiUrl}/instance/delete/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.delete(url, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to delete instance ${instanceName}`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  async restartInstance(instanceName: string) {
    const url = `${this.apiUrl}/instance/restart/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(url, {}, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to restart instance ${instanceName}`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  /**
   * Connect an existing instance. Re-establishes the WebSocket connection
   * using the stored session without requiring a new QR code (if not logged out).
   */
  async connectInstance(instanceName: string): Promise<any> {
    const url = `${this.apiUrl}/instance/connect/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.get(url, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to connect instance ${instanceName}`,
        error.response?.data || error.message,
      );
      return null;
    }
  }

  async logoutInstance(instanceName: string) {
    const url = `${this.apiUrl}/instance/logout/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.delete(url, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.warn(
        `Failed to logout instance ${instanceName}`,
        error.response?.data || error.message,
      );
      // Non-fatal — caller may still attempt connect
      return null;
    }
  }

  async getConnectionState(instanceName: string) {
    const url = `${this.apiUrl}/instance/connectionState/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.get(url, { headers: this.headers }),
      );
      return response.data?.instance?.state || 'DISCONNECTED';
    } catch (error: any) {
      this.logger.error(
        `Failed to get connection state ${instanceName}`,
        error.response?.data || error.message,
      );
      return 'ERROR';
    }
  }

  /**
   * Ask WhatsApp whether each number has an account (Evolution `chat/whatsappNumbers`).
   * Read-only presence lookup — no message is sent. Returns one row per number WhatsApp
   * answered for; a number missing from the answer is "unknown", never "not on WhatsApp".
   * Throws on HTTP / instance errors so the caller never mistakes a broken check for a "no".
   */
  async checkWhatsappNumbers(
    instanceName: string,
    numbers: string[],
  ): Promise<Array<{ number: string; exists: boolean; jid?: string }>> {
    if (!numbers.length) return [];
    const url = `${this.apiUrl}/chat/whatsappNumbers/${instanceName}`;
    const response: any = await firstValueFrom(
      this.httpService.post(url, { numbers }, { headers: this.headers }),
    );
    const rows = Array.isArray(response.data) ? response.data : [];
    return rows
      .filter(
        (r: any) => r && typeof r.exists === 'boolean' && (r.number || r.jid),
      )
      .map((r: any) => ({
        number: String(r.number || String(r.jid).split('@')[0]),
        exists: r.exists,
        jid: r.jid ? String(r.jid) : undefined,
      }));
  }

  async fetchInstances() {
    const url = `${this.apiUrl}/instance/fetchInstances`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.get(url, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to fetch instances`,
        error.response?.data || error.message,
      );
      return [];
    }
  }

  async getQrCode(instanceName: string, phoneNumber?: string) {
    const url = `${this.apiUrl}/instance/connect/${instanceName}`;
    const params = phoneNumber
      ? { number: phoneNumber.replace(/\D/g, '') }
      : undefined;
    try {
      const response: any = await firstValueFrom(
        this.httpService.get(url, { headers: this.headers, params }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to get QR code ${instanceName}`,
        error.response?.data || error.message,
      );
      return null;
    }
  }

  /** The webhook Evolution has for this instance now (null when none / not found). */
  async findWebhook(
    instanceName: string,
  ): Promise<{ url: string | null; enabled: boolean } | null> {
    try {
      const response: any = await firstValueFrom(
        this.httpService.get(`${this.apiUrl}/webhook/find/${instanceName}`, {
          headers: this.headers,
        }),
      );
      const data = response.data;
      if (!data) return null;
      return { url: data.url ?? null, enabled: data.enabled === true };
    } catch (error: any) {
      this.logger.warn(
        `Failed to read webhook for ${instanceName}: ${error.response?.status || error.message}`,
      );
      return null;
    }
  }

  async setWebhooks(instanceName: string, webhookUrl: string, opts: { statusOnly?: boolean } = {}) {
    const url = `${this.apiUrl}/webhook/set/${instanceName}`;
    const data = {
      webhook: {
        enabled: true,
        url: webhookUrl,
        webhookByEvents: false,
        webhookBase64: false,
        // A status-only number tells the CRM only whether it is connected: no messages, no calls.
        events: (opts.statusOnly ?? (await this.statusOnly?.isStatusOnly(instanceName)))
          ? ['CONNECTION_UPDATE', 'QRCODE_UPDATED']
          : ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'SEND_MESSAGE', 'CONNECTION_UPDATE', 'CALL'],
      },
    };
    try {
      await firstValueFrom(
        this.httpService.post(url, data, { headers: this.headers }),
      );
    } catch (error: any) {
      this.logger.error(
        `Failed to set webhooks for ${instanceName}`,
        JSON.stringify(error.response?.data) || error.message,
      );
      throw error;
    }
  }

  /**
   * Phone-side behaviour for a status-only number: never mark chats read, ignore groups,
   * no old-history sync, calls ring as usual, alwaysOnline keeps the WhatsApp WebSocket alive.
   */
  async applyStatusOnlySettings(instanceName: string) {
    const url = `${this.apiUrl}/settings/set/${instanceName}`;
    await firstValueFrom(
      this.httpService.post(
        url,
        {
          rejectCall: false,
          msgCall: '',
          groupsIgnore: true,
          alwaysOnline: true,
          readMessages: false,
          readStatus: false,
          syncFullHistory: false,
        },
        { headers: this.headers, timeout: 20_000 },
      ),
    );
  }

  /**
   * Default settings for long-lived WhatsApp connection:
   * alwaysOnline: true prevents idle WebSocket timeouts and WhatsApp server drops.
   * syncFullHistory: false avoids memory bloat and 515 restart loops on reconnect.
   */
  async applyDefaultSettings(
    instanceName: string,
    opts: { groupsIgnore?: boolean } = {},
  ) {
    const url = `${this.apiUrl}/settings/set/${instanceName}`;
    await firstValueFrom(
      this.httpService.post(
        url,
        {
          rejectCall: false,
          msgCall: '',
          groupsIgnore: opts.groupsIgnore ?? false,
          alwaysOnline: true,
          readMessages: false,
          readStatus: false,
          syncFullHistory: false,
        },
        { headers: this.headers, timeout: 20_000 },
      ),
    );
  }

  /**
   * Send a text. `quoted` makes it a WhatsApp reply to that message (shown as a quote above the text),
   * so people see which message it is about.
   */
  async sendText(
    instanceName: string,
    to: string,
    text: string,
    quoted?: {
      id: string;
      participant?: string;
      fromMe?: boolean;
      text?: string;
    },
  ) {
    await this.statusOnly?.assertFull(instanceName, 'send messages');
    assertOutboundAllowed(to);
    const url = `${this.apiUrl}/message/sendText/${instanceName}`;
    const formatted = toWhatsAppText(text);
    const data: Record<string, unknown> = {
      number: to,
      text: formatted,
    };
    // Show the link card (thumbnail + title) when the message has a link, e.g. a YouTube video the AI shares.
    if (/https?:\/\/\S+/i.test(formatted)) {
      data.linkPreview = true;
    }
    if (quoted?.id) {
      data.quoted = {
        key: {
          id: quoted.id,
          remoteJid: to,
          fromMe: !!quoted.fromMe,
          ...(quoted.participant ? { participant: quoted.participant } : {}),
        },
        message: { conversation: quoted.text || '' },
      };
    }
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(url, data, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to send text via ${instanceName}`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  /**
   * A WhatsApp poll (Evolution 2.3.7 `POST /message/sendPoll`, works for groups too). Votes come back
   * as `messages.upsert` with `pollUpdateMessage.vote.selectedOptions` (option texts), decrypted by
   * Evolution when it saves new messages (DATABASE_SAVE_DATA_NEW_MESSAGE, on in prod).
   */
  async sendPoll(
    instanceName: string,
    to: string,
    name: string,
    values: string[],
    selectableCount = 1,
  ) {
    await this.statusOnly?.assertFull(instanceName, 'send messages');
    assertOutboundAllowed(to);
    const url = `${this.apiUrl}/message/sendPoll/${instanceName}`;
    const response: any = await firstValueFrom(
      this.httpService.post(
        url,
        { number: to, name: name.slice(0, 255), selectableCount, values: values.slice(0, 12) },
        { headers: this.headers },
      ),
    );
    return response.data;
  }

  /**
   * Reply buttons (Evolution 2.3.7 `POST /message/sendButtons`). Experimental: WhatsApp does not show
   * buttons sent from WhatsApp Web numbers today (Evolution issues #2404, #2562); callers always send
   * a plain-text way to answer too.
   */
  async sendButtons(
    instanceName: string,
    to: string,
    title: string,
    description: string,
    buttons: Array<{ id: string; displayText: string }>,
  ) {
    await this.statusOnly?.assertFull(instanceName, 'send messages');
    assertOutboundAllowed(to);
    const url = `${this.apiUrl}/message/sendButtons/${instanceName}`;
    const response: any = await firstValueFrom(
      this.httpService.post(
        url,
        {
          number: to,
          title: title.slice(0, 60),
          description: description.slice(0, 1000),
          buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', displayText: b.displayText.slice(0, 20), id: b.id })),
        },
        { headers: this.headers },
      ),
    );
    return response.data;
  }

  /** Edit a text message we sent (WhatsApp allows this for ~15 minutes). */
  async editText(
    instanceName: string,
    remoteJid: string,
    messageId: string,
    text: string,
  ) {
    await this.statusOnly?.assertFull(instanceName, 'send messages');
    assertOutboundAllowed(remoteJid);
    const url = `${this.apiUrl}/chat/updateMessage/${instanceName}`;
    const response: any = await firstValueFrom(
      this.httpService.post(
        url,
        {
          number: remoteJid,
          key: { remoteJid, fromMe: true, id: messageId },
          text,
        },
        { headers: this.headers },
      ),
    );
    return response.data;
  }

  async sendMedia(
    instanceName: string,
    to: string,
    mediaUrl: string,
    mediaType: string,
    caption?: string,
    fileName?: string,
    mimeType?: string,
  ) {
    await this.statusOnly?.assertFull(instanceName, 'send messages');
    assertOutboundAllowed(to);
    const url = `${this.apiUrl}/message/sendMedia/${instanceName}`;
    const data: any = {
      number: to,
      mediatype: mediaType,
      mimetype: mimeType || '',
      media: mediaUrl,
      caption: caption ? toWhatsAppText(caption) : caption,
    };
    const name = evolutionMediaFileName(mediaType, fileName);
    if (name) data.fileName = name;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(url, data, { headers: this.headers }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to send media via ${instanceName}`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  /**
   * Posts a WhatsApp Status (story) from this number. `content` is the text, or the media as a
   * URL / base64. Status goes to every saved contact (allContacts) or to statusJidList only.
   * Blocked outright while WHATSAPP_SEND_DISABLED is on: a status reaches all contacts.
   */
  async sendStatus(
    instanceName: string,
    status: {
      type: 'text' | 'image' | 'video';
      content: string;
      caption?: string;
      backgroundColor?: string;
      font?: number;
      allContacts: boolean;
      statusJidList?: string[];
    },
  ) {
    if (outboundSendDisabled()) throw new OutboundBlockedError('status@broadcast');
    const url = `${this.apiUrl}/message/sendStatus/${instanceName}`;
    const data: Record<string, unknown> = {
      type: status.type,
      content: status.type === 'text' ? toWhatsAppText(status.content) : status.content,
      allContacts: status.allContacts,
    };
    if (status.caption) data.caption = toWhatsAppText(status.caption);
    if (status.type === 'text') {
      data.backgroundColor = status.backgroundColor || '#2d6a4f';
      data.font = status.font ?? 1;
    }
    if (!status.allContacts) data.statusJidList = status.statusJidList ?? [];
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(url, data, {
          headers: this.headers,
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          // Never hang the status scanner; videos and big contact lists get longer.
          // WhatsApp encrypts a status for every recipient device: big lists take minutes, and
          // a 50 MB video to 1,000 people ran past 5 minutes on prod (2026-11-24). Stays below
          // the 15 minutes after which the status scanner calls a send stuck.
          timeout: status.type === 'video' ? 600_000 : 300_000,
        }),
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(
        `Failed to post status via ${instanceName}`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  async getBase64FromMediaMessage(
    instanceName: string,
    rawMessage: any,
    convertToMp4 = false,
  ): Promise<{
    base64: string;
    mimetype?: string;
    fileName?: string;
    mediaType?: string;
  }> {
    const url = `${this.apiUrl}/chat/getBase64FromMediaMessage/${instanceName}`;
    // Video convert can be slower; still hard-cap so one hang cannot freeze workers.
    const timeoutMs = convertToMp4 ? 45_000 : 25_000;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(
          url,
          {
            message: rawMessage,
            convertToMp4,
          },
          { headers: this.headers, timeout: timeoutMs },
        ),
      );
      const data = response.data?.base64
        ? response.data
        : response.data?.response || response.data;
      if (!data?.base64) {
        throw new Error('Evolution API returned no base64 media payload');
      }
      return data;
    } catch (error: any) {
      this.logger.error(
        `Failed to download media via ${instanceName}`,
        error.response?.data || error.message,
      );
      throw error;
    }
  }

  /**
   * Every personal contact this number knows (phone-number JIDs only, sorted, no groups / lid /
   * channels): the audience of a "status to all contacts". Empty when Evolution can't answer.
   */
  async contactJids(instanceName: string): Promise<string[]> {
    const url = `${this.apiUrl}/chat/findContacts/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(url, { where: {} }, { headers: this.headers, timeout: 60_000, maxContentLength: Infinity }),
      );
      const list: any[] = Array.isArray(response.data) ? response.data : [];
      const jids = list
        .map((c) => String(c?.remoteJid || ''))
        .filter((j) => /^\d{6,15}@s\.whatsapp\.net$/.test(j));
      return [...new Set(jids)].sort();
    } catch (error: any) {
      this.logger.warn(`findContacts failed for ${instanceName}: ${error.response?.data?.message || error.message}`);
      return [];
    }
  }

  /**
   * Look up a contact in the Evolution/Baileys store by remote JID.
   * Returns pushName when the contact was previously seen on this instance.
   */
  async findContactByRemoteJid(
    instanceName: string,
    remoteJid: string,
  ): Promise<{ pushName?: string; remoteJid?: string } | null> {
    if (await this.statusOnly?.isStatusOnly(instanceName)) return null; // status-only: never read
    const url = `${this.apiUrl}/chat/findContacts/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(
          url,
          { where: { remoteJid } },
          { headers: this.headers, timeout: 8_000 },
        ),
      );
      const list = Array.isArray(response.data)
        ? response.data
        : Array.isArray(response.data?.contacts)
          ? response.data.contacts
          : [];
      return list[0] || null;
    } catch (error: any) {
      this.logger.warn(
        `findContacts failed for ${instanceName}/${remoteJid}: ${
          error.response?.data?.message || error.message
        }`,
      );
      return null;
    }
  }

  /**
   * Fetch WhatsApp profile for a phone number (business name / saved name when available).
   */
  async fetchProfile(
    instanceName: string,
    number: string,
  ): Promise<{ name?: string; wuid?: string; numberExists?: boolean } | null> {
    if (await this.statusOnly?.isStatusOnly(instanceName)) return null; // status-only: never read
    const url = `${this.apiUrl}/chat/fetchProfile/${instanceName}`;
    const digits = String(number || '').replace(/\D/g, '');
    if (!digits) return null;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(
          url,
          { number: digits },
          { headers: this.headers, timeout: 8_000 },
        ),
      );
      return response.data || null;
    } catch (error: any) {
      this.logger.warn(
        `fetchProfile failed for ${instanceName}/${digits}: ${
          error.response?.data?.message || error.message
        }`,
      );
      return null;
    }
  }

  /**
   * Mark a WhatsApp chat as read on the Evolution instance (phone unread badge).
   * Best-effort — never throw to the CRM caller.
   */
  async markChatAsRead(
    instanceName: string,
    remoteJid: string,
    messageIds: string[] = [],
  ) {
    if (await this.statusOnly?.isStatusOnly(instanceName)) return; // status-only: never read
    const jid = remoteJid.includes('@')
      ? remoteJid
      : `${String(remoteJid).replace(/\D/g, '')}@s.whatsapp.net`;
    const readMessages =
      messageIds.length > 0
        ? messageIds.slice(0, 20).map((id) => ({
            remoteJid: jid,
            fromMe: false,
            id,
          }))
        : [{ remoteJid: jid, fromMe: false, id: 'all' }];
    try {
      await firstValueFrom(
        this.httpService.post(
          `${this.apiUrl}/chat/markMessageAsRead/${instanceName}`,
          { readMessages },
          { headers: this.headers, timeout: 8_000 },
        ),
      );
    } catch (error: any) {
      try {
        await firstValueFrom(
          this.httpService.post(
            `${this.apiUrl}/chat/markAsRead/${instanceName}`,
            { read: true, remoteJid: jid },
            { headers: this.headers, timeout: 8_000 },
          ),
        );
      } catch (inner: any) {
        this.logger.warn(
          `markChatAsRead failed for ${instanceName}/${jid}: ${
            inner.response?.data?.message ||
            error.response?.data?.message ||
            inner.message ||
            error.message
          }`,
        );
      }
    }
  }

  async fetchAllGroups(
    instanceName: string,
    getParticipants = true,
  ): Promise<Record<string, unknown>[]> {
    if (await this.statusOnly?.isStatusOnly(instanceName)) return []; // status-only: never read
    const qs = getParticipants ? '?getParticipants=true' : '';
    const url = `${this.apiUrl}/group/fetchAllGroups/${instanceName}${qs}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.get(url, { headers: this.headers, timeout: 120_000 }),
      );
      return this.unwrapGroupList(response.data);
    } catch (error: any) {
      this.logger.warn(
        `fetchAllGroups GET failed for ${instanceName}: ${
          error.response?.data?.message || error.message
        }`,
      );
      try {
        const response: any = await firstValueFrom(
          this.httpService.post(
            `${this.apiUrl}/group/fetchAllGroups/${instanceName}`,
            { getParticipants },
            { headers: this.headers, timeout: 120_000 },
          ),
        );
        return this.unwrapGroupList(response.data);
      } catch (inner: any) {
        this.logger.warn(
          `fetchAllGroups failed for ${instanceName}: ${
            inner.response?.data?.message || inner.message
          }`,
        );
        return [];
      }
    }
  }

  async findMessages(
    instanceName: string,
    remoteJid: string,
    limit = 80,
  ): Promise<Record<string, unknown>[] | null> {
    if (await this.statusOnly?.isStatusOnly(instanceName)) return null; // status-only: never read
    const jid = String(remoteJid || '').trim();
    if (!jid) return [];
    const take = Math.min(Math.max(limit, 1), 100);
    const url = `${this.apiUrl}/chat/findMessages/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(
          url,
          {
            where: { key: { remoteJid: jid } },
            page: 1,
            offset: take,
          },
          { headers: this.headers, timeout: 30_000 },
        ),
      );
      const data = response.data;
      const records = data?.messages?.records;
      if (Array.isArray(records)) {
        return records.filter((m: unknown) => m && typeof m === 'object');
      }
      if (Array.isArray(data)) {
        return data.filter((m: unknown) => m && typeof m === 'object');
      }
      return [];
    } catch (error: any) {
      this.logger.warn(
        `findMessages failed for ${instanceName}/${jid}: ${
          error.response?.data?.message || error.message
        }`,
      );
      return null;
    }
  }

  /**
   * One page of an instance's stored messages (all chats) between two times, newest first.
   * Null when Evolution can't be read.
   */
  async findMessagesInWindow(
    instanceName: string,
    since: Date,
    until: Date,
    page = 1,
    pageSize = 100,
  ): Promise<{ records: Record<string, unknown>[]; pages: number } | null> {
    if (await this.statusOnly?.isStatusOnly(instanceName)) return null; // status-only: never read
    const url = `${this.apiUrl}/chat/findMessages/${instanceName}`;
    try {
      const response: any = await firstValueFrom(
        this.httpService.post(
          url,
          {
            where: {
              messageTimestamp: { gte: since.toISOString(), lte: until.toISOString() },
            },
            page,
            offset: Math.min(Math.max(pageSize, 1), 100),
          },
          { headers: this.headers, timeout: 30_000 },
        ),
      );
      const box = response.data?.messages;
      const records = Array.isArray(box?.records) ? box.records : [];
      return {
        records: records.filter((m: unknown) => m && typeof m === 'object'),
        pages: Number(box?.pages) || 1,
      };
    } catch (error: any) {
      this.logger.warn(
        `findMessagesInWindow failed for ${instanceName}: ${
          error.response?.data?.message || error.message
        }`,
      );
      return null;
    }
  }

  async findGroupInfos(
    instanceName: string,
    groupJid: string,
  ): Promise<Record<string, unknown> | null> {
    if (await this.statusOnly?.isStatusOnly(instanceName)) return null; // status-only: never read
    const jid = String(groupJid || '').trim();
    if (!jid) return null;
    try {
      const response: any = await firstValueFrom(
        this.httpService.get(
          `${this.apiUrl}/group/findGroupInfos/${instanceName}`,
          {
            headers: this.headers,
            timeout: 12_000,
            params: { groupJid: jid },
          },
        ),
      );
      const list = this.unwrapGroupList(response.data);
      return (
        list[0] ||
        (response.data && typeof response.data === 'object'
          ? (response.data as Record<string, unknown>)
          : null)
      );
    } catch (error: any) {
      this.logger.warn(
        `findGroupInfos failed for ${instanceName}/${jid}: ${
          error.response?.data?.message || error.message
        }`,
      );
      return null;
    }
  }

  private unwrapGroupList(data: unknown): Record<string, unknown>[] {
    if (Array.isArray(data)) {
      return data.filter((g) => g && typeof g === 'object') as Record<
        string,
        unknown
      >[];
    }
    if (data && typeof data === 'object') {
      const rec = data as Record<string, unknown>;
      for (const key of ['data', 'groups', 'result']) {
        if (Array.isArray(rec[key])) {
          return (rec[key] as unknown[]).filter(
            (g) => g && typeof g === 'object',
          ) as Record<string, unknown>[];
        }
      }
    }
    return [];
  }
}
