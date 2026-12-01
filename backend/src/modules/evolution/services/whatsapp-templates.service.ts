import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { productCategories, products } from '../../../core/database/schema/products.js';
import {
  whatsappTemplates,
  type WhatsappTemplateButton,
} from '../../../core/database/schema/whatsapp_templates.js';
import axios from 'axios';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import {
  MetaCloudApiClient,
  metaGraphErrorMessage,
} from '../providers/meta-cloud-api.client.js';
import { META_CLOUD_PROVIDER } from '../providers/meta-cloud-env.js';
import {
  buildMetaTemplatePayload,
  metaTemplateItemToLocal,
} from '../utils/meta-cloud-template.util.js';
import {
  DoubletickApiClient,
  type DoubletickCreateTemplatePayload,
} from '../providers/doubletick-api.client.js';
import {
  buildDoubletickCreatePayload,
  defaultVariableMap,
  doubletickItemToLocal,
  extractTemplateVariables,
  cleanProductFallback,
  normalizeTemplateName,
  resolveProductFallback,
  type ProductFallbackSource,
  sameWabaNumber,
  TEMPLATE_PRODUCT_FALLBACK_KEY,
  TEMPLATE_PRODUCT_FALLBACK_MAX,
  unsafeTemplateValuesReason,
  variableSourcesForOrg,
  WHATSAPP_TEMPLATE_PURPOSE_KEYS,
  WHATSAPP_TEMPLATE_VARIABLE_SOURCES,
  type CreateWhatsappTemplateInput,
} from '../utils/whatsapp-template.util.js';

export type WhatsappTemplateRow = typeof whatsappTemplates.$inferSelect;

export type WhatsappTemplateSettingsInput = {
  purpose?: string | null;
  variableMap?: Record<string, string>;
  autoFollowup?: boolean;
  headerMediaUrl?: string | null;
};

/** Templates older than this are re-synced before a follow-up picks one. */
const FOLLOWUP_SYNC_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/** A just-created template may take a moment to show up in DoubleTick's list. */
const MISSING_REMOTE_GRACE_MS = 15 * 60 * 1000;

/** DoubleTick's /media/upload limit. */
const MAX_SAMPLE_BYTES = 16 * 1024 * 1024;

function isDoubletickHosted(link: string): boolean {
  try {
    const host = new URL(link).hostname;
    return host === 'doubletick.io' || host.endsWith('.doubletick.io');
  } catch {
    return false;
  }
}

function mimeFromName(name: string): string {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'mp4') return 'video/mp4';
  if (ext === 'pdf') return 'application/pdf';
  return 'application/octet-stream';
}

function doubletickError(error: any): string {
  const data = error?.response?.data;
  const msg = data?.message || data?.error || error?.message || 'unknown error';
  return Array.isArray(msg) ? msg.join('; ') : String(msg);
}

type TemplateInstance = typeof whatsappInstances.$inferSelect;
type TemplateAccess =
  | { kind: 'doubletick'; instance: TemplateInstance; apiKey: string }
  | { kind: 'meta_cloud'; instance: TemplateInstance; accessToken: string; wabaId: string };

/** Template statuses the owner should hear about (the template stops sending). */
const TEMPLATE_PROBLEM_STATUSES = new Set(['REJECTED', 'PAUSED', 'DISABLED']);

export type TemplateStatusChange = {
  organizationId: string;
  whatsappInstanceId: string;
  name: string;
  language: string;
  status: string;
  reason: string | null;
};

/**
 * Official WhatsApp templates on DoubleTick and WhatsApp Cloud API numbers: create / edit /
 * delete through the provider's API, a local copy with approval status, and CRM-only settings
 * (follow-up purpose, variable mapping, auto follow-up).
 */
@Injectable()
export class WhatsappTemplatesService {
  private readonly logger = new Logger(WhatsappTemplatesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly doubletick: DoubletickApiClient,
    @Optional() private readonly metaCloud?: MetaCloudApiClient,
    @Optional() private readonly metaTokens?: MetaTokenService,
  ) {}

  static purposes() {
    return WHATSAPP_TEMPLATE_PURPOSE_KEYS;
  }

  static variableSources() {
    return WHATSAPP_TEMPLATE_VARIABLE_SOURCES;
  }

  /**
   * The product written when a lead has none: the org's saved text, else its most common
   * product category, else none (see resolveProductFallback).
   */
  async getProductFallback(organizationId: string): Promise<{
    productFallback: string | null;
    custom: boolean;
    source: ProductFallbackSource;
  }> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = (org?.settings as Record<string, unknown>) || {};
    const custom = Boolean(String(settings[TEMPLATE_PRODUCT_FALLBACK_KEY] ?? '').trim());
    let topCategory: string | null = null;
    if (!cleanProductFallback(settings[TEMPLATE_PRODUCT_FALLBACK_KEY])) {
      const [top] = await this.db.db
        .select({ name: productCategories.name })
        .from(products)
        .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
            isNull(productCategories.deletedAt),
          ),
        )
        .groupBy(productCategories.id, productCategories.name)
        .orderBy(desc(sql`count(*)`), asc(productCategories.name))
        .limit(1);
      topCategory = top?.name ?? null;
    }
    return { ...resolveProductFallback(settings, topCategory), custom };
  }

  /** Variable sources with this org's product fallback. */
  async variableSourcesFor(organizationId: string) {
    return variableSourcesForOrg((await this.getProductFallback(organizationId)).productFallback);
  }

  /** Save the org's product fallback; empty / null goes back to the default. */
  async setProductFallback(organizationId: string, value: string | null | undefined) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (text.length > TEMPLATE_PRODUCT_FALLBACK_MAX) {
      throw new BadRequestException(`Product fallback is at most ${TEMPLATE_PRODUCT_FALLBACK_MAX} characters`);
    }
    const unsafe = text ? unsafeTemplateValuesReason([text]) : null;
    if (unsafe) throw new BadRequestException(`Product fallback cannot contain "${unsafe}"`);
    await this.db.db
      .update(organizations)
      .set({
        settings: text
          ? sql`coalesce(${organizations.settings}, '{}'::jsonb) || jsonb_build_object(${TEMPLATE_PRODUCT_FALLBACK_KEY}::text, ${text}::text)`
          : sql`coalesce(${organizations.settings}, '{}'::jsonb) - ${TEMPLATE_PRODUCT_FALLBACK_KEY}::text`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return this.getProductFallback(organizationId);
  }

  /** The number's provider access for template calls (DoubleTick key or Cloud API token). */
  private async getTemplateAccess(organizationId: string, instanceId: string): Promise<TemplateAccess> {
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, instanceId),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!instance) throw new NotFoundException('WhatsApp number not found');
    if (instance.provider === META_CLOUD_PROVIDER) {
      const meta = (instance.metadata || {}) as Record<string, any>;
      const wabaId = String(meta.wabaId || '').trim();
      const saved = meta.accessToken ? String(meta.accessToken) : null;
      // "Connect Meta" token first (fresh after a reconnect); the number's saved token as fallback.
      const accessToken =
        (wabaId
          ? (await this.metaTokens?.get(organizationId, { waba: wabaId }).catch(() => null))?.token
          : null) || saved;
      if (!wabaId || !accessToken) {
        throw new BadRequestException('This WhatsApp Cloud API number is missing its connection. Reconnect it.');
      }
      if (!this.metaCloud) throw new BadRequestException('WhatsApp Cloud API is not available');
      return { kind: 'meta_cloud', instance, accessToken, wabaId };
    }
    if (instance.provider !== 'doubletick') {
      throw new BadRequestException('Templates need a DoubleTick or WhatsApp Cloud API number');
    }
    const apiKey = String((instance.metadata as any)?.apiKey || '').trim();
    if (!apiKey) {
      throw new BadRequestException('DoubleTick API key is not configured for this number');
    }
    return { kind: 'doubletick', instance, apiKey };
  }

  /** Numbers that can hold official templates (DoubleTick and WhatsApp Cloud API). */
  async listTemplateInstances(organizationId: string) {
    return this.db.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        phoneNumber: whatsappInstances.phoneNumber,
        provider: whatsappInstances.provider,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          inArray(whatsappInstances.provider, ['doubletick', META_CLOUD_PROVIDER]),
        ),
      )
      .orderBy(asc(whatsappInstances.createdAt));
  }

  /** @deprecated use listTemplateInstances (kept for older callers). */
  async listDoubletickInstances(organizationId: string) {
    return this.listTemplateInstances(organizationId);
  }

  async list(
    organizationId: string,
    filter: { instanceId?: string; status?: string; purpose?: string } = {},
  ): Promise<WhatsappTemplateRow[]> {
    const conds = [eq(whatsappTemplates.organizationId, organizationId)];
    if (filter.instanceId) conds.push(eq(whatsappTemplates.whatsappInstanceId, filter.instanceId));
    if (filter.status) conds.push(eq(whatsappTemplates.status, filter.status.toUpperCase()));
    if (filter.purpose) conds.push(eq(whatsappTemplates.purpose, filter.purpose));
    return this.db.db
      .select()
      .from(whatsappTemplates)
      .where(and(...conds))
      .orderBy(asc(whatsappTemplates.name));
  }

  async get(organizationId: string, templateId: string): Promise<WhatsappTemplateRow> {
    const [row] = await this.db.db
      .select()
      .from(whatsappTemplates)
      .where(
        and(
          eq(whatsappTemplates.id, templateId),
          eq(whatsappTemplates.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Template not found');
    return row;
  }

  /**
   * Pull every template (all statuses) from DoubleTick for this number and upsert the local
   * copy. CRM settings (purpose, mapping, auto follow-up) are kept. Templates deleted in
   * DoubleTick are removed here too.
   */
  async sync(organizationId: string, instanceId: string) {
    const access = await this.getTemplateAccess(organizationId, instanceId);
    let locals: Array<Omit<ReturnType<typeof doubletickItemToLocal>, 'buttons'> & { buttons: WhatsappTemplateButton[]; qualityScore?: string | null; parameterFormat?: string | null }>;
    if (access.kind === 'meta_cloud') {
      let items: any[];
      try {
        items = await this.metaCloud!.listTemplates(access.accessToken, access.wabaId);
      } catch (error) {
        throw new BadRequestException(`Could not load templates from Meta: ${metaGraphErrorMessage(error)}`);
      }
      locals = items.filter((it) => it?.name).map((it) => metaTemplateItemToLocal(it));
    } else {
      const { instance, apiKey } = access;
      let items;
      try {
        items = await this.doubletick.listAllTemplates(apiKey);
      } catch (error) {
        throw new BadRequestException(`Could not load templates from DoubleTick: ${doubletickError(error)}`);
      }
      locals = items
        .filter(
          (it) => !it.wabaPhoneNumber || !instance.phoneNumber || sameWabaNumber(it.wabaPhoneNumber, instance.phoneNumber),
        )
        .filter((it) => it?.name)
        .map((it) => doubletickItemToLocal(it));
    }

    const now = new Date();
    const seen: string[] = [];
    for (const local of locals) {
      const [row] = await this.db.db
        .insert(whatsappTemplates)
        .values({
          organizationId,
          whatsappInstanceId: instanceId,
          ...local,
          variableMap: defaultVariableMap(local.bodyVariables, local.bodyText),
          lastSyncedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            whatsappTemplates.whatsappInstanceId,
            whatsappTemplates.name,
            whatsappTemplates.language,
          ],
          set: {
            providerTemplateId: local.providerTemplateId,
            category: local.category,
            status: local.status,
            rejectedReason: local.rejectedReason,
            headerFormat: local.headerFormat,
            headerText: local.headerText,
            // Keep a media link set in the CRM; DoubleTick's is only the review sample.
            headerMediaUrl: sql`COALESCE(${whatsappTemplates.headerMediaUrl}, ${local.headerMediaUrl})`,
            bodyText: local.bodyText,
            bodyVariables: local.bodyVariables,
            footerText: local.footerText,
            buttons: local.buttons,
            ...(local.qualityScore !== undefined ? { qualityScore: local.qualityScore } : {}),
            ...(local.parameterFormat !== undefined ? { parameterFormat: local.parameterFormat } : {}),
            lastSyncedAt: now,
            updatedAt: now,
          },
        })
        .returning({ id: whatsappTemplates.id });
      if (row) seen.push(row.id);
    }

    // An empty list (API off locally, or a provider hiccup) never wipes the local copy.
    const graceCutoff = new Date(now.getTime() - MISSING_REMOTE_GRACE_MS);
    const removed = !seen.length ? [] : await this.db.db
      .delete(whatsappTemplates)
      .where(
        and(
          eq(whatsappTemplates.organizationId, organizationId),
          eq(whatsappTemplates.whatsappInstanceId, instanceId),
          // lt(), not raw sql: a Date inside sql`` is sent as Date.toString() and Postgres rejects it.
          lt(whatsappTemplates.createdAt, graceCutoff),
          notInArray(whatsappTemplates.id, seen),
        ),
      )
      .returning({ id: whatsappTemplates.id });

    const templates = await this.list(organizationId, { instanceId });
    return { synced: seen.length, removed: removed.length, templates };
  }

  /** Media header sample → Meta file handle (Resumable Upload API). Null for text / no header. */
  private async metaHeaderHandle(
    accessToken: string,
    input: { headerFormat?: string | null; headerMediaUrl?: string | null },
  ): Promise<string | null> {
    const format = String(input.headerFormat || '').toUpperCase();
    if (!format || format === 'TEXT') return null;
    const link = String(input.headerMediaUrl || '').trim();
    if (!/^https?:\/\//.test(link)) {
      throw new BadRequestException('A media header needs a public sample link (https://…).');
    }
    const file = await this.downloadSample(link);
    try {
      return await this.metaCloud!.uploadTemplateSample(accessToken, file);
    } catch (error) {
      throw new BadRequestException(`Meta did not accept the header media: ${metaGraphErrorMessage(error)}`);
    }
  }

  private async downloadSample(link: string): Promise<{ data: Buffer; fileName: string; mimeType: string }> {
    try {
      const res = await axios.get<ArrayBuffer>(link, {
        responseType: 'arraybuffer',
        timeout: 30_000,
        maxContentLength: MAX_SAMPLE_BYTES,
      });
      const fileName = decodeURIComponent(new URL(link).pathname.split('/').pop() || 'sample') || 'sample';
      return {
        data: Buffer.from(res.data),
        fileName,
        mimeType: String(res.headers['content-type'] || '').split(';')[0] || mimeFromName(fileName),
      };
    } catch (error: any) {
      throw new BadRequestException(`Could not download the header media (${error?.message || error}). Use a public link under 16 MB.`);
    }
  }

  /** Submit a new template to Meta (through DoubleTick or the Cloud API). Saved locally as PENDING. */
  async create(
    organizationId: string,
    userId: string | null,
    instanceId: string,
    input: CreateWhatsappTemplateInput & WhatsappTemplateSettingsInput,
  ) {
    const access = await this.getTemplateAccess(organizationId, instanceId);
    let content: {
      name: string;
      language: string;
      category: string;
      headerFormat: string | null;
      headerText: string | null;
      bodyText: string;
      footerText: string | null;
      buttons: WhatsappTemplateButton[];
      parameterFormat?: string | null;
      providerTemplateId?: string | null;
      status?: string;
    };
    if (access.kind === 'meta_cloud') {
      let payload;
      try {
        // Validate before the upload so a bad form never costs an upload.
        buildMetaTemplatePayload(input, 'pending');
        const handle = await this.metaHeaderHandle(access.accessToken, input);
        payload = buildMetaTemplatePayload(input, handle);
      } catch (error: any) {
        if (error instanceof BadRequestException) throw error;
        throw new BadRequestException(error.message);
      }
      this.cleanSettings(input, extractTemplateVariables(String(input.bodyText || '')));
      let created;
      try {
        created = await this.metaCloud!.createTemplate(access.accessToken, access.wabaId, payload);
      } catch (error) {
        throw new BadRequestException(`Meta did not accept the template: ${metaGraphErrorMessage(error)}`);
      }
      const header = payload.components.find((c) => c.type === 'HEADER') as any;
      const body = payload.components.find((c) => c.type === 'BODY') as any;
      const footer = payload.components.find((c) => c.type === 'FOOTER') as any;
      content = {
        name: payload.name,
        language: payload.language,
        category: String(created?.category || payload.category).toUpperCase(),
        headerFormat: header?.format || null,
        headerText: header?.format === 'TEXT' ? header.text : null,
        bodyText: body.text,
        footerText: footer?.text || null,
        buttons: (input.buttons || []).filter((b) => b && b.type),
        parameterFormat: payload.parameter_format,
        providerTemplateId: created?.id ? String(created.id) : null,
        status: String(created?.status || 'PENDING').toUpperCase(),
      };
    } else {
      const { instance, apiKey } = access;
      let payload;
      try {
        payload = buildDoubletickCreatePayload(input, instance.phoneNumber);
      } catch (error: any) {
        throw new BadRequestException(error.message);
      }
      this.cleanSettings(input, extractTemplateVariables(payload.components.body.text));

      await this.hostHeaderSample(apiKey, payload);
      try {
        await this.doubletick.createTemplate(apiKey, payload);
      } catch (error) {
        throw new BadRequestException(`DoubleTick did not accept the template: ${doubletickError(error)}`);
      }
      content = {
        name: payload.name,
        language: payload.language,
        category: payload.category,
        headerFormat: payload.components.header?.format || null,
        headerText: payload.components.header?.text || null,
        bodyText: payload.components.body.text,
        footerText: payload.components.footer?.text || null,
        buttons: (payload.components.buttons || []) as WhatsappTemplateButton[],
      };
    }

    const bodyVariables = extractTemplateVariables(content.bodyText);
    const settings = this.cleanSettings(input, bodyVariables);
    const status = content.status || 'PENDING';
    const [row] = await this.db.db
      .insert(whatsappTemplates)
      .values({
        organizationId,
        whatsappInstanceId: instanceId,
        name: content.name,
        language: content.language,
        category: content.category,
        status,
        providerTemplateId: content.providerTemplateId ?? null,
        parameterFormat: content.parameterFormat ?? null,
        headerFormat: content.headerFormat,
        headerText: content.headerText,
        headerMediaUrl: input.headerMediaUrl || null,
        bodyText: content.bodyText,
        bodyVariables,
        footerText: content.footerText,
        buttons: content.buttons,
        purpose: settings.purpose ?? null,
        variableMap: settings.variableMap ?? defaultVariableMap(bodyVariables),
        autoFollowup: settings.autoFollowup ?? false,
        createdInCrm: true,
        createdByUserId: userId,
      })
      .onConflictDoUpdate({
        target: [
          whatsappTemplates.whatsappInstanceId,
          whatsappTemplates.name,
          whatsappTemplates.language,
        ],
        set: {
          status,
          rejectedReason: null,
          category: content.category,
          bodyText: content.bodyText,
          bodyVariables,
          ...(content.providerTemplateId ? { providerTemplateId: content.providerTemplateId } : {}),
          ...(content.parameterFormat ? { parameterFormat: content.parameterFormat } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    // Fetch the provider's id/status now so edit works right away; a failure here is fine.
    await this.sync(organizationId, instanceId).catch((e) =>
      this.logger.warn(`Template sync after create failed: ${e?.message || e}`),
    );
    return this.get(organizationId, row.id).catch(() => row);
  }

  /** Resubmit a changed template (e.g. after a rejection). Name and language stay. */
  async edit(
    organizationId: string,
    templateId: string,
    input: Omit<CreateWhatsappTemplateInput, 'name' | 'language'> & WhatsappTemplateSettingsInput,
  ) {
    const row = await this.get(organizationId, templateId);
    const access = await this.getTemplateAccess(organizationId, row.whatsappInstanceId);
    const providerLabel = access.kind === 'meta_cloud' ? 'Meta' : 'DoubleTick';
    if (!row.providerTemplateId) {
      await this.sync(organizationId, row.whatsappInstanceId);
      const fresh = await this.get(organizationId, templateId);
      if (!fresh.providerTemplateId) {
        throw new BadRequestException(`${providerLabel} has not listed this template yet. Try again in a minute.`);
      }
      row.providerTemplateId = fresh.providerTemplateId;
    }
    let content: {
      category: string;
      headerFormat: string | null;
      headerText: string | null;
      bodyText: string;
      footerText: string | null;
      buttons: WhatsappTemplateButton[];
      parameterFormat?: string | null;
    };
    if (access.kind === 'meta_cloud') {
      const full = { ...input, name: row.name, language: row.language };
      // The sample is only uploaded again when a new link is given; else Meta keeps the old one.
      const sampleLink = input.headerMediaUrl ?? row.headerMediaUrl;
      let payload;
      try {
        buildMetaTemplatePayload({ ...full, headerMediaUrl: sampleLink }, 'pending');
        const handle = await this.metaHeaderHandle(access.accessToken, {
          headerFormat: input.headerFormat,
          headerMediaUrl: sampleLink,
        });
        payload = buildMetaTemplatePayload({ ...full, headerMediaUrl: sampleLink }, handle);
      } catch (error: any) {
        if (error instanceof BadRequestException) throw error;
        throw new BadRequestException(error.message);
      }
      try {
        await this.metaCloud!.editTemplate(access.accessToken, row.providerTemplateId!, {
          // Meta does not let the category of an approved template change.
          ...(row.status !== 'APPROVED' ? { category: payload.category } : {}),
          components: payload.components,
        });
      } catch (error) {
        throw new BadRequestException(`Meta did not accept the change: ${metaGraphErrorMessage(error)}`);
      }
      const header = payload.components.find((c) => c.type === 'HEADER') as any;
      const body = payload.components.find((c) => c.type === 'BODY') as any;
      const footer = payload.components.find((c) => c.type === 'FOOTER') as any;
      content = {
        category: row.status !== 'APPROVED' ? payload.category : row.category,
        headerFormat: header?.format || null,
        headerText: header?.format === 'TEXT' ? header.text : null,
        bodyText: body.text,
        footerText: footer?.text || null,
        buttons: (input.buttons || []).filter((b) => b && b.type),
        parameterFormat: payload.parameter_format,
      };
    } else {
      const { instance, apiKey } = access;
      let payload;
      try {
        payload = buildDoubletickCreatePayload(
          { ...input, name: row.name, language: row.language },
          instance.phoneNumber,
        );
      } catch (error: any) {
        throw new BadRequestException(error.message);
      }
      await this.hostHeaderSample(apiKey, payload);
      try {
        await this.doubletick.editTemplate(apiKey, row.providerTemplateId!, payload);
      } catch (error) {
        throw new BadRequestException(`DoubleTick did not accept the change: ${doubletickError(error)}`);
      }
      content = {
        category: payload.category,
        headerFormat: payload.components.header?.format || null,
        headerText: payload.components.header?.text || null,
        bodyText: payload.components.body.text,
        footerText: payload.components.footer?.text || null,
        buttons: (payload.components.buttons || []) as WhatsappTemplateButton[],
      };
    }
    const bodyVariables = extractTemplateVariables(content.bodyText);
    const settings = this.cleanSettings(input, bodyVariables);
    await this.db.db
      .update(whatsappTemplates)
      .set({
        status: 'PENDING',
        rejectedReason: null,
        category: content.category,
        headerFormat: content.headerFormat,
        headerText: content.headerText,
        ...(input.headerMediaUrl !== undefined ? { headerMediaUrl: input.headerMediaUrl || null } : {}),
        bodyText: content.bodyText,
        bodyVariables,
        footerText: content.footerText,
        buttons: content.buttons,
        ...(content.parameterFormat ? { parameterFormat: content.parameterFormat } : {}),
        ...(settings.purpose !== undefined ? { purpose: settings.purpose } : {}),
        variableMap: settings.variableMap ?? this.keepMappedVariables(row.variableMap, bodyVariables),
        ...(settings.autoFollowup !== undefined ? { autoFollowup: settings.autoFollowup } : {}),
        updatedAt: new Date(),
      })
      .where(eq(whatsappTemplates.id, row.id));
    return this.get(organizationId, row.id);
  }

  /** CRM-only settings — no Meta review. */
  async updateSettings(organizationId: string, templateId: string, input: WhatsappTemplateSettingsInput) {
    const row = await this.get(organizationId, templateId);
    const settings = this.cleanSettings(input, row.bodyVariables);
    await this.db.db
      .update(whatsappTemplates)
      .set({
        ...(settings.purpose !== undefined ? { purpose: settings.purpose } : {}),
        ...(settings.variableMap !== undefined ? { variableMap: settings.variableMap } : {}),
        ...(settings.autoFollowup !== undefined ? { autoFollowup: settings.autoFollowup } : {}),
        ...(input.headerMediaUrl !== undefined ? { headerMediaUrl: input.headerMediaUrl || null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(whatsappTemplates.id, row.id));
    return this.get(organizationId, row.id);
  }

  async remove(organizationId: string, templateId: string) {
    const row = await this.get(organizationId, templateId);
    const access = await this.getTemplateAccess(organizationId, row.whatsappInstanceId);
    if (access.kind === 'meta_cloud') {
      try {
        await this.metaCloud!.deleteTemplate(access.accessToken, access.wabaId, row.name);
      } catch (error: any) {
        // Already gone on Meta (404, or "template not found" subcode) → just drop the local copy.
        const sub = Number(error?.response?.data?.error?.error_subcode);
        if (error?.response?.status !== 404 && sub !== 2593002) {
          throw new BadRequestException(`Meta could not delete the template: ${metaGraphErrorMessage(error)}`);
        }
      }
    } else {
      try {
        await this.doubletick.deleteTemplate(access.apiKey, row.name, access.instance.phoneNumber);
      } catch (error: any) {
        // Already gone in DoubleTick → just drop the local copy.
        if (error?.response?.status !== 404) {
          throw new BadRequestException(`DoubleTick could not delete the template: ${doubletickError(error)}`);
        }
      }
    }
    // Meta deletes every language of a name.
    await this.db.db
      .delete(whatsappTemplates)
      .where(
        and(
          eq(whatsappTemplates.whatsappInstanceId, row.whatsappInstanceId),
          eq(whatsappTemplates.name, row.name),
        ),
      );
    return { deleted: true, name: row.name };
  }

  /** DoubleTick TEMPLATE_STATUS_UPDATE webhook → local status. Returns true when a row changed. */
  async applyStatusWebhook(providerInstanceId: string, payload: any): Promise<boolean> {
    const name = String(payload?.templateName || '').trim();
    const status = String(payload?.newStatus || '').trim().toUpperCase();
    if (!name || !status) return false;
    const [instance] = await this.db.db
      .select({ id: whatsappInstances.id, organizationId: whatsappInstances.organizationId })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.providerInstanceId, providerInstanceId),
          eq(whatsappInstances.provider, 'doubletick'),
        ),
      )
      .limit(1);
    if (!instance) return false;

    const conds = [
      eq(whatsappTemplates.whatsappInstanceId, instance.id),
      eq(whatsappTemplates.name, name),
    ];
    if (payload?.templateLanguage) conds.push(eq(whatsappTemplates.language, String(payload.templateLanguage)));
    const updated = await this.db.db
      .update(whatsappTemplates)
      .set({
        status,
        rejectedReason: status === 'REJECTED' ? String(payload?.rejectedReason || '') || null : null,
        updatedAt: new Date(),
      })
      .where(and(...conds))
      .returning({ id: whatsappTemplates.id });

    if (!updated.length) {
      // Made in the DoubleTick dashboard — pull it in.
      await this.sync(instance.organizationId, instance.id).catch((e) =>
        this.logger.warn(`Template sync after status webhook failed: ${e?.message || e}`),
      );
    }
    this.logger.log(`Template ${name} on instance ${instance.id} → ${status}`);
    return true;
  }

  /**
   * WhatsApp Cloud API template webhooks for one WhatsApp account (WABA):
   * `message_template_status_update`, `message_template_quality_update`,
   * `template_category_update`. Every number of that account holds its own local copy, so
   * all of them are updated. Returns the rows that changed status (for owner alerts).
   */
  async applyMetaWebhook(wabaId: string, field: string, value: any): Promise<TemplateStatusChange[]> {
    const instances = await this.db.db
      .select({ id: whatsappInstances.id, organizationId: whatsappInstances.organizationId })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.provider, META_CLOUD_PROVIDER),
          sql`${whatsappInstances.metadata}->>'wabaId' = ${String(wabaId)}`,
        ),
      );
    if (!instances.length) return [];
    const templateId = String(value?.message_template_id || '').trim();
    const name = String(value?.message_template_name || '').trim();
    const language = String(value?.message_template_language || '').trim();
    if (!templateId && !name) return [];

    const set: Partial<typeof whatsappTemplates.$inferInsert> = { updatedAt: new Date() };
    let status: string | null = null;
    let reason: string | null = null;
    if (field === 'message_template_status_update') {
      const event = String(value?.event || '').trim().toUpperCase();
      if (!event) return [];
      // FLAGGED = still sending but about to be paused; REINSTATED = sending again.
      status = event === 'REINSTATED' || event === 'FLAGGED' ? 'APPROVED' : event;
      const raw = String(value?.reason || '').trim();
      reason =
        [raw && raw !== 'NONE' ? raw : '', value?.other_info?.title, value?.other_info?.description]
          .map((p) => String(p || '').trim())
          .filter(Boolean)
          .join(': ') || null;
      set.status = status;
      set.rejectedReason = status === 'APPROVED' && event !== 'FLAGGED' ? null : reason;
      if (event === 'FLAGGED') status = 'FLAGGED';
    } else if (field === 'message_template_quality_update') {
      const score = String(value?.new_quality_score || '').trim().toUpperCase();
      if (!score) return [];
      set.qualityScore = score;
    } else if (field === 'template_category_update') {
      const category = String(value?.new_category || '').trim().toUpperCase();
      if (!category) return [];
      set.category = category;
    } else {
      return [];
    }

    const changes: TemplateStatusChange[] = [];
    for (const instance of instances) {
      const conds = [eq(whatsappTemplates.whatsappInstanceId, instance.id)];
      if (name) {
        conds.push(eq(whatsappTemplates.name, name));
        if (language) conds.push(eq(whatsappTemplates.language, language));
      } else {
        conds.push(eq(whatsappTemplates.providerTemplateId, templateId));
      }
      const updated =
        status === 'DELETED'
          ? await this.db.db
              .delete(whatsappTemplates)
              .where(and(...conds))
              .returning({ name: whatsappTemplates.name, language: whatsappTemplates.language })
          : await this.db.db
              .update(whatsappTemplates)
              .set(set)
              .where(and(...conds))
              .returning({ name: whatsappTemplates.name, language: whatsappTemplates.language });
      if (!updated.length && status && status !== 'DELETED') {
        // Made in WhatsApp Manager: pull it in.
        await this.sync(instance.organizationId, instance.id).catch((e) =>
          this.logger.warn(`Template sync after Meta webhook failed: ${e?.message || e}`),
        );
      }
      if (status) {
        for (const row of updated.length ? updated : [{ name: name || templateId, language }]) {
          changes.push({
            organizationId: instance.organizationId,
            whatsappInstanceId: instance.id,
            name: row.name,
            language: row.language,
            status,
            reason,
          });
        }
      }
    }
    this.logger.log(`Meta ${field} for WhatsApp account ${wabaId}: ${name || templateId} → ${status || 'updated'}`);
    return changes;
  }

  /** Does this status stop the template from sending (owner should know)? */
  static isProblemStatus(status: string) {
    return TEMPLATE_PROBLEM_STATUSES.has(String(status || '').toUpperCase()) || status === 'FLAGGED';
  }

  /**
   * Approved, auto-follow-up templates on this number for the given purposes (best first).
   * Re-syncs first when the local copy is stale, so a paused/rejected template is not used.
   */
  async approvedForPurposes(
    organizationId: string,
    instanceId: string,
    purposes: string[],
  ): Promise<WhatsappTemplateRow[]> {
    const rows = await this.list(organizationId, { instanceId });
    const oldest = rows.reduce<number>(
      (min, r) => Math.min(min, r.lastSyncedAt ? r.lastSyncedAt.getTime() : 0),
      Number.MAX_SAFE_INTEGER,
    );
    let current = rows;
    if (rows.some((r) => r.autoFollowup) && Date.now() - oldest > FOLLOWUP_SYNC_MAX_AGE_MS) {
      current = await this.sync(organizationId, instanceId)
        .then((r) => r.templates)
        .catch((e) => {
          this.logger.warn(`Template sync before follow-up failed: ${e?.message || e}`);
          return rows;
        });
    }
    return current
      .filter((r) => r.status === 'APPROVED' && r.autoFollowup && r.purpose && purposes.includes(r.purpose))
      .sort((a, b) => purposes.indexOf(a.purpose!) - purposes.indexOf(b.purpose!));
  }

  async findByIds(organizationId: string, ids: string[]) {
    if (!ids.length) return [];
    return this.db.db
      .select()
      .from(whatsappTemplates)
      .where(and(eq(whatsappTemplates.organizationId, organizationId), inArray(whatsappTemplates.id, ids)));
  }

  /**
   * Media header sample → DoubleTick-hosted copy. With an outside link (e.g. our media.ventaiq.in)
   * DoubleTick marks the template FAILED: "Unable to generate sample media". The CRM keeps
   * sending our own link (headerMediaUrl); only the review sample is re-hosted.
   */
  private async hostHeaderSample(apiKey: string, payload: DoubletickCreateTemplatePayload) {
    const header = payload.components.header;
    const link = header?.example?.link;
    if (!header || header.format === 'TEXT' || !link || isDoubletickHosted(link)) return;
    const file = await this.downloadSample(link);
    let uploaded;
    try {
      uploaded = await this.doubletick.uploadMedia(apiKey, file);
    } catch (error) {
      throw new BadRequestException(`DoubleTick did not accept the header media: ${doubletickError(error)}`);
    }
    if (uploaded?.mediaUrl) header.example = { link: uploaded.mediaUrl };
  }

  private cleanSettings(input: WhatsappTemplateSettingsInput, bodyVariables: string[]) {
    const out: { purpose?: string | null; variableMap?: Record<string, string>; autoFollowup?: boolean } = {};
    if (input.purpose !== undefined) {
      const purpose = input.purpose ? String(input.purpose) : null;
      if (purpose && !WHATSAPP_TEMPLATE_PURPOSE_KEYS.includes(purpose)) {
        throw new BadRequestException(`Unknown purpose "${purpose}". Use one of: ${WHATSAPP_TEMPLATE_PURPOSE_KEYS.join(', ')}`);
      }
      out.purpose = purpose;
    }
    if (input.variableMap !== undefined) {
      const sources = WHATSAPP_TEMPLATE_VARIABLE_SOURCES.map((s) => s.key as string);
      const map: Record<string, string> = {};
      for (const [variable, source] of Object.entries(input.variableMap || {})) {
        if (!bodyVariables.includes(variable)) continue;
        const s = String(source || '').trim();
        if (!s) continue;
        if (!s.startsWith('static:') && !sources.includes(s)) {
          throw new BadRequestException(
            `Unknown value source "${s}" for {{${variable}}}. Use ${sources.join(', ')} or static:<text>`,
          );
        }
        map[variable] = s;
      }
      out.variableMap = map;
    }
    if (input.autoFollowup !== undefined) out.autoFollowup = !!input.autoFollowup;
    return out;
  }

  private keepMappedVariables(map: Record<string, string> | null, variables: string[]) {
    const out: Record<string, string> = { ...defaultVariableMap(variables) };
    for (const v of variables) if (map?.[v]) out[v] = map[v];
    return out;
  }

  /** Name normalisation exposed for callers that look templates up by name. */
  static normalizeName(name: string) {
    return normalizeTemplateName(name);
  }
}
