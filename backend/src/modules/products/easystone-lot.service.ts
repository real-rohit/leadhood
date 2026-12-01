import { ProductsService, type ProductActor } from './products.service.js';
import { MediaService, type ProductMediaLabels } from './media.service.js';
import { allowedMediaKinds, mediaKindKey } from './product-media-settings.util.js';
import { CreateProductDto } from './dto/product.dto.js';
import {
  ALL_BLOCK_BOT_FIELDS,
  BLOCK_BOT_REQUIRED_FIELDS,
} from '../block-bot/block-bot.types.js';
import {
  productUploadKind,
  productUploadError,
} from './product-media-upload.util.js';
/**
 * Change a synced EasyStone lot from the CRM (product page / MCP): edit its fields, mark it sold /
 * on hold / hidden / available, or delete it. Same EasyStone API the WhatsApp group bot uses; the
 * catalog sync then brings the change back into the CRM.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { products } from '../../core/database/schema/products.js';
import { EasyStoneBlockClient } from '../block-bot/easystone-block.client.js';
import { parseBlockBotConfig } from '../block-bot/block-bot.types.js';
import { CatalogSyncService } from './catalog-sync.service.js';

export type EasyStoneLotAction =
  'update' | 'sold' | 'hold' | 'hide' | 'available' | 'delete';

/** EasyStone block fields for each status (same as the group bot's "sold" / "hold" / "hide" / "show"). */
export const EASYSTONE_LOT_STATUS: Record<
  'sold' | 'hold' | 'hide' | 'available',
  Record<string, string | number>
> = {
  sold: { form_status: 'On Sold' },
  hold: { form_status: 'On Hold' },
  hide: { active: 0 },
  available: { active: 1, form_status: '' },
};

/** Fields EasyStone accepts on update (from its block form). */
const EDITABLE = new Set([
  'product_name',
  'block_name',
  'category_name',
  'slab_type_name',
  'slab_dimension',
  'slab_thickness',
  'total_slabs',
  'price',
  'color',
  'finish',
  'total_sq_ft',
  'location',
  'minimum_order_quantity',
  'show_price',
]);

@Injectable()
export class EasyStoneLotService {
  constructor(
    private readonly db: DatabaseService,
    private readonly easyStone: EasyStoneBlockClient,
    private readonly catalogSync: CatalogSyncService,
    private readonly productsService: ProductsService,
    private readonly mediaService: MediaService,
  ) {}

  private async uploadConfig(organizationId: string) {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = org?.settings as Record<string, any> | undefined;
    const config = parseBlockBotConfig(settings);
    const externalRequested = Boolean(
      settings?.externalIntegrations?.productApi?.enabled ||
      settings?.externalIntegrations?.blockBot?.enabled,
    );
    return { config, externalRequested };
  }

  async getUploadSettings(organizationId: string) {
    const { config, externalRequested } =
      await this.uploadConfig(organizationId);
    return {
      destination: externalRequested || config ? 'easystone' : 'crm',
      writeReady: !externalRequested || Boolean(config),
      requiredExternalFields:
        externalRequested || config ? [...BLOCK_BOT_REQUIRED_FIELDS] : [],
      allowedExternalFields:
        externalRequested || config ? [...ALL_BLOCK_BOT_FIELDS] : [],
      supportsPhotos: true,
      supportsVideos: true,
      existingExternalMediaUpload: false,
      ...(externalRequested && !config
        ? {
            message:
              'Product search API is read-only. Configure the EasyStone write connection in Settings → Integrations before uploading.',
          }
        : {}),
    };
  }

  async createProduct(
    organizationId: string,
    dto: CreateProductDto,
    externalFields?: unknown,
    filesInput?: unknown,
    actor?: ProductActor,
  ) {
    // Read every file first (decode base64 / download links) so a bad file never leaves a
    // half-made product. Only the stored files are kept — never the link or the base64 text.
    const files = await this.readProductFiles(organizationId, filesInput);
    const { config, externalRequested } =
      await this.uploadConfig(organizationId);
    if (externalRequested && !config)
      throw new BadRequestException(
        'Product search API is read-only. Configure the EasyStone write connection in Settings → Integrations; product was not created.',
      );
    if (!config) {
      const created = await this.productsService.create(organizationId, dto, actor);
      const uploadedMedia: unknown[] = [];
      const failed: string[] = [];
      for (const f of files) {
        try {
          uploadedMedia.push(
            await this.mediaService.uploadProductMediaBuffer(
              organizationId,
              created.id,
              f.fileName,
              f.mimeType,
              f.buffer,
              f.labels,
            ),
          );
        } catch (err: any) {
          failed.push(`${f.fileName}: ${err?.message || 'upload failed'}`);
        }
      }
      if (failed.length) {
        // Keep the saved id so the client can retry media, never create a second product.
        return {
          ...created,
          destination: 'crm',
          uploadedMedia,
          mediaUploadError: failed.join('; '),
          message:
            'Product was created. Retry the failed files on this productId using upload_product_media.',
          productId: created.id,
        };
      }
      return { ...created, destination: 'crm', uploadedMedia };
    }
    if (
      !externalFields ||
      typeof externalFields !== 'object' ||
      Array.isArray(externalFields)
    )
      throw new BadRequestException(
        'externalFields is required for EasyStone. Read get_product_upload_settings.',
      );
    const fields: Record<string, string> = {};
    for (const [key, value] of Object.entries(externalFields)) {
      if (
        !(ALL_BLOCK_BOT_FIELDS as readonly string[]).includes(key) ||
        typeof value !== 'string'
      )
        throw new BadRequestException(`Invalid EasyStone field: ${key}`);
      fields[key] = value.trim();
    }
    const missing = BLOCK_BOT_REQUIRED_FIELDS.filter((k) => !fields[k]);
    if (missing.length)
      throw new BadRequestException(
        `Missing EasyStone fields: ${missing.join(', ')}`,
      );
    const result = await this.easyStone.addBlockDetails(
      config,
      fields,
      files.map((f) => ({
        fileName: f.fileName,
        mimeType: f.mimeType,
        base64: f.buffer.toString('base64'),
      })),
    );
    if (!result.ok)
      return {
        ...result,
        destination: 'easystone',
        retrySafe: !result.maybeSaved,
        message: result.maybeSaved
          ? 'Upload may have saved. Check the external catalog before retrying to avoid duplicates.'
          : result.messages,
      };
    let syncQueued = true;
    try {
      await this.catalogSync.enqueueOrgSync(organizationId, true);
    } catch {
      syncQueued = false;
    }
    return {
      ...result,
      destination: 'easystone',
      externalId: result.data?.id ?? null,
      syncQueued,
    };
  }

  /**
   * Files for create_product: each is a public link (fileUrl, downloaded) or base64 (fileData +
   * fileName + mimeType), optionally with a photo type (kind) and labels. Returns the bytes.
   */
  private async readProductFiles(
    organizationId: string,
    filesInput: unknown,
  ): Promise<
    Array<{ fileName: string; mimeType: string; buffer: Buffer; labels: ProductMediaLabels }>
  > {
    if (filesInput === undefined || filesInput === null) return [];
    if (!Array.isArray(filesInput) || filesInput.length > 30)
      throw new BadRequestException('files must contain at most 30 photos/videos');
    const out: Array<{ fileName: string; mimeType: string; buffer: Buffer; labels: ProductMediaLabels }> = [];
    for (const raw of filesInput) {
      const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const str = (k: string) => (typeof f[k] === 'string' ? (f[k] as string).trim() : '');
      const labels: ProductMediaLabels = {
        kind: str('kind') || undefined,
        tags: f.tags,
        caption: str('caption') || undefined,
        aiGenerated: f.aiGenerated === true,
      };
      if (str('fileUrl')) {
        out.push({
          ...(await this.mediaService.downloadForUpload(str('fileUrl'), {
            fileName: str('fileName') || undefined,
            mimeType: str('mimeType') || undefined,
          })),
          labels,
        });
        continue;
      }
      if (!str('fileName') || !str('mimeType') || typeof f.fileData !== 'string')
        throw new BadRequestException(
          'Each file needs fileUrl, or fileName + mimeType + base64 fileData',
        );
      const data = f.fileData as string;
      const b64 = data.includes(';base64,') ? data.split(';base64,')[1] : data;
      if (!b64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0)
        throw new BadRequestException('Invalid base64 fileData');
      const buffer = Buffer.from(b64, 'base64');
      const error = productUploadError(productUploadKind(str('mimeType'), str('fileName')), buffer.length);
      if (error) throw new BadRequestException(error);
      out.push({ fileName: str('fileName'), mimeType: str('mimeType'), buffer, labels });
    }
    // Photo types are checked up front too, so a wrong kind fails before anything is created.
    const kinds = out.map((f) => f.labels.kind).filter((k): k is string => !!k);
    if (kinds.length) {
      const allowed = allowedMediaKinds(await this.mediaService.getMediaSettings(organizationId));
      const bad = kinds.find((k) => !allowed.has(mediaKindKey(k)));
      if (bad)
        throw new BadRequestException(
          `Unknown photo type "${bad}". Allowed: ${[...allowed].join(', ')}`,
        );
    }
    return out;
  }

  async change(
    organizationId: string,
    productId: string,
    action: EasyStoneLotAction,
    changes: Record<string, unknown> = {},
  ): Promise<{ ok: true; message: string }> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const config = parseBlockBotConfig(org?.settings as Record<string, any>);
    if (!config)
      throw new BadRequestException(
        'EasyStone is not connected (Settings → Integrations)',
      );

    const [product] = await this.db.db
      .select({
        id: products.id,
        source: products.source,
        externalId: products.externalId,
      })
      .from(products)
      .where(
        and(
          eq(products.id, productId),
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
    if (!product) throw new NotFoundException('Product not found');
    if (product.source !== 'external_mirror' || !product.externalId) {
      throw new BadRequestException('This product is not an EasyStone lot');
    }

    let res: { ok: boolean; messages: string };
    if (action === 'delete') {
      res = await this.easyStone.deleteBlock(config, product.externalId);
    } else if (action === 'update') {
      const clean: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(changes || {})) {
        if (!EDITABLE.has(k)) continue;
        if (typeof v === 'number' || (typeof v === 'string' && v.trim()))
          clean[k] = typeof v === 'string' ? v.trim() : v;
      }
      if (!Object.keys(clean).length)
        throw new BadRequestException('Nothing to change');
      res = await this.easyStone.updateBlock(config, product.externalId, clean);
    } else if (EASYSTONE_LOT_STATUS[action]) {
      res = await this.easyStone.updateBlock(
        config,
        product.externalId,
        EASYSTONE_LOT_STATUS[action],
      );
    } else {
      throw new BadRequestException('Unknown action');
    }
    if (!res.ok) throw new BadRequestException(`EasyStone: ${res.messages}`);

    // Reflect it right away; the sync brings the full lot back from EasyStone.
    if (action === 'delete') {
      const now = new Date();
      await this.db.db
        .update(products)
        .set({
          isActive: false,
          deactivatedAt: now,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(products.id, product.id));
    } else if (
      action === 'sold' ||
      action === 'hide' ||
      action === 'available'
    ) {
      await this.db.db
        .update(products)
        .set({ isActive: action === 'available', updatedAt: new Date() })
        .where(eq(products.id, product.id));
    }
    await this.catalogSync
      .enqueueOrgSync(organizationId, true)
      .catch(() => undefined);
    return { ok: true, message: res.messages };
  }
}
