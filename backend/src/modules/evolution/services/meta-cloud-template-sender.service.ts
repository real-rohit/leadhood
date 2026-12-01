import { Injectable, Logger, Optional } from '@nestjs/common';
import axios from 'axios';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { whatsappTemplates } from '../../../core/database/schema/whatsapp_templates.js';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import {
  MetaCloudApiClient,
  type MetaCloudCredentials,
} from '../providers/meta-cloud-api.client.js';
import { META_CLOUD_PROVIDER } from '../providers/meta-cloud-env.js';
import type { DoubletickTemplateHeader } from '../utils/doubletick-template-header.util.js';
import {
  buildMetaTemplateSendComponents,
  type MetaTemplateSendHeader,
} from '../utils/meta-cloud-template.util.js';

type TemplateShape = {
  bodyVariables: string[];
  parameterFormat: string | null;
  headerFormat: string | null;
  headerMediaUrl: string | null;
  buttons: Array<{ type: string; text?: string; url?: string; example?: string }>;
};

/** Meta keeps an uploaded media id for 30 days; we refresh well before that. */
const MEDIA_ID_TTL_MS = 24 * 60 * 60 * 1000;
const TEMPLATE_SHAPE_TTL_MS = 60 * 1000;
/** Cloud API media limits: image 5 MB, video 16 MB, document 100 MB. */
const MAX_HEADER_BYTES = 100 * 1024 * 1024;

function fileNameFromUrl(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() || '') || 'file';
  } catch {
    return 'file';
  }
}

function mimeFor(kind: string, fileName: string, contentType?: string): string {
  const fromHeader = String(contentType || '').split(';')[0].trim();
  if (fromHeader && fromHeader !== 'application/octet-stream') return fromHeader;
  const ext = fileName.toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'mp4') return 'video/mp4';
  if (ext === 'pdf') return 'application/pdf';
  if (kind === 'IMAGE') return 'image/jpeg';
  if (kind === 'VIDEO') return 'video/mp4';
  return 'application/pdf';
}

/**
 * One place that sends an approved template from a WhatsApp Cloud API number: broadcasts,
 * follow-ups, IndiaMART welcome, the inbox picker and the missed-task fallback all pass the
 * same values they pass for DoubleTick (template name, language, body values in order, an
 * optional header) and this turns them into Cloud API components: named or numbered body
 * values, a header file uploaded to the number's media store, button values.
 */
@Injectable()
export class MetaCloudTemplateSenderService {
  private readonly logger = new Logger(MetaCloudTemplateSenderService.name);
  private readonly mediaIds = new Map<string, { id: string; at: number }>();
  private readonly shapes = new Map<string, { shape: TemplateShape | null; at: number }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly api: MetaCloudApiClient,
    @Optional() private readonly metaTokens?: MetaTokenService,
  ) {}

  /** Token for a Cloud API number: the org's "Connect Meta" token first, the number's own as fallback. */
  async credentialsFor(instance: {
    organizationId?: string | null;
    provider?: string | null;
    providerInstanceId: string;
    metadata?: unknown;
  }): Promise<MetaCloudCredentials | null> {
    if (instance.provider && instance.provider !== META_CLOUD_PROVIDER) return null;
    const meta = (instance.metadata || {}) as Record<string, any>;
    const saved = meta.accessToken ? String(meta.accessToken) : undefined;
    const accessToken =
      (meta.wabaId && instance.organizationId
        ? (
            await this.metaTokens
              ?.get(instance.organizationId, { waba: String(meta.wabaId) })
              .catch(() => null)
          )?.token
        : null) || saved;
    if (!accessToken) return null;
    return { phoneNumberId: instance.providerInstanceId, accessToken };
  }

  /** The saved template (variables, header, buttons) for this number, name and language. */
  private async shapeFor(
    phoneNumberId: string,
    templateName: string,
    language: string,
  ): Promise<TemplateShape | null> {
    const key = `${phoneNumberId}|${templateName}|${language}`;
    const hit = this.shapes.get(key);
    if (hit && Date.now() - hit.at < TEMPLATE_SHAPE_TTL_MS) return hit.shape;
    let shape: TemplateShape | null = null;
    try {
      const rows = await this.db.db
        .select({
          language: whatsappTemplates.language,
          bodyVariables: whatsappTemplates.bodyVariables,
          parameterFormat: whatsappTemplates.parameterFormat,
          headerFormat: whatsappTemplates.headerFormat,
          headerMediaUrl: whatsappTemplates.headerMediaUrl,
          buttons: whatsappTemplates.buttons,
        })
        .from(whatsappTemplates)
        .innerJoin(
          whatsappInstances,
          eq(whatsappInstances.id, whatsappTemplates.whatsappInstanceId),
        )
        .where(
          and(
            eq(whatsappInstances.providerInstanceId, phoneNumberId),
            eq(whatsappTemplates.name, templateName),
          ),
        );
      const row = rows.find((r) => r.language === language) || (rows.length === 1 ? rows[0] : null);
      if (row) {
        shape = {
          bodyVariables: row.bodyVariables || [],
          parameterFormat: row.parameterFormat,
          headerFormat: row.headerFormat,
          headerMediaUrl: row.headerMediaUrl,
          buttons: (row.buttons || []) as TemplateShape['buttons'],
        };
      }
    } catch (error: any) {
      this.logger.warn(`Template lookup for ${templateName} failed: ${error?.message || error}`);
    }
    this.shapes.set(key, { shape, at: Date.now() });
    return shape;
  }

  /** Header file → media id on the number (uploaded once, reused for a day). Falls back to the link. */
  private async headerMedia(
    creds: MetaCloudCredentials,
    type: 'IMAGE' | 'VIDEO' | 'DOCUMENT',
    url: string,
    filename?: string,
  ): Promise<MetaTemplateSendHeader> {
    const key = `${creds.phoneNumberId}|${url}`;
    const hit = this.mediaIds.get(key);
    const name = filename || fileNameFromUrl(url);
    if (hit && Date.now() - hit.at < MEDIA_ID_TTL_MS) {
      return { type, mediaId: hit.id, filename: name };
    }
    try {
      const res = await axios.get<ArrayBuffer>(url, {
        responseType: 'arraybuffer',
        timeout: 60_000,
        maxContentLength: MAX_HEADER_BYTES,
      });
      const id = await this.api.uploadMedia(creds, {
        kind: 'bytes',
        base64: Buffer.from(res.data).toString('base64'),
        mimeType: mimeFor(type, name, String(res.headers?.['content-type'] || '')),
        fileName: name,
      });
      this.mediaIds.set(key, { id, at: Date.now() });
      return { type, mediaId: id, filename: name };
    } catch (error: any) {
      // Meta can still fetch a public link itself.
      this.logger.warn(
        `Header media upload for ${creds.phoneNumberId} failed, sending the link: ${error?.message || error}`,
      );
      return { type, link: url, filename: name };
    }
  }

  /** Cloud API `components` for one send (also used by tests and dry runs). */
  async buildComponents(input: {
    creds: MetaCloudCredentials;
    templateName: string;
    language: string;
    bodyValues: string[];
    header?: DoubletickTemplateHeader | null;
    buttonValues?: Record<number, string>;
  }): Promise<Array<Record<string, unknown>>> {
    const shape = await this.shapeFor(
      input.creds.phoneNumberId,
      input.templateName,
      input.language,
    );
    let header: MetaTemplateSendHeader | null = null;
    const type = (input.header?.type || shape?.headerFormat || '').toUpperCase();
    if (type === 'TEXT') {
      if (input.header?.placeholder) header = { type: 'TEXT', text: input.header.placeholder };
    } else if (type === 'IMAGE' || type === 'VIDEO' || type === 'DOCUMENT') {
      const url = input.header?.mediaUrl || shape?.headerMediaUrl;
      if (!url) {
        throw new Error(
          `Template "${input.templateName}" has a ${type.toLowerCase()} header: set its media link first`,
        );
      }
      header = await this.headerMedia(input.creds, type, url, input.header?.filename);
    }
    return buildMetaTemplateSendComponents({
      bodyValues: input.bodyValues,
      bodyVariables: shape?.bodyVariables,
      parameterFormat: shape?.parameterFormat,
      header,
      buttons: shape?.buttons,
      buttonValues: input.buttonValues,
    });
  }

  async send(input: {
    creds: MetaCloudCredentials;
    to: string;
    templateName: string;
    language: string;
    bodyValues: string[];
    header?: DoubletickTemplateHeader | null;
    buttonValues?: Record<number, string>;
  }) {
    const components = await this.buildComponents(input);
    return this.api.sendTemplate(
      input.creds,
      input.to,
      input.templateName,
      input.language || 'en',
      components,
    );
  }
}
