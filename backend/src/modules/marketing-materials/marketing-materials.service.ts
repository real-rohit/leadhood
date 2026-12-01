import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { fetchRemoteMedia, fileNameFromUrl } from '../products/remote-media-fetch.util.js';
import { MAX_PRODUCT_VIDEO_BYTES } from '../products/product-media-upload.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import type { RequestScope } from '../../core/auth/rbac/scope.util.js';
import {
  productUploadError,
  productUploadKind,
} from '../products/product-media-upload.util.js';
import {
  CreateMarketingMaterialDto,
  UpdateMarketingMaterialDto,
} from './dto/marketing-material.dto.js';
import {
  excludeSentMaterials,
  marketingEmbeddingText,
  marketingUploadFileName,
  MarketingMaterialCandidate,
  MARKETING_PROMPT_MAX,
  marketingCaption,
  normalizeMarketingTags,
} from './marketing-materials.util.js';

const PUBLIC_COLUMNS = {
  id: marketingMaterials.id,
  name: marketingMaterials.name,
  description: marketingMaterials.description,
  mediaType: marketingMaterials.mediaType,
  url: marketingMaterials.url,
  storageKey: marketingMaterials.storageKey,
  fileName: marketingMaterials.fileName,
  mimeType: marketingMaterials.mimeType,
  fileSize: marketingMaterials.fileSize,
  tags: marketingMaterials.tags,
  isActive: marketingMaterials.isActive,
  sendCount: marketingMaterials.sendCount,
  lastSentAt: marketingMaterials.lastSentAt,
  createdAt: marketingMaterials.createdAt,
  updatedAt: marketingMaterials.updatedAt,
};

@Injectable()
export class MarketingMaterialsService {
  private readonly logger = new Logger(MarketingMaterialsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
  ) {}

  /**
   * An agent shares a library item in a chat (web/mobile inbox, MCP). Goes through the normal
   * inbox send, so conversation access (agents: own leads only) is enforced there.
   */
  async sendToConversation(
    organizationId: string,
    scope: RequestScope,
    id: string,
    dto: { conversationId: string; message?: string; providerInstanceId?: string },
    audit?: Record<string, unknown>,
  ) {
    const material = await this.getCandidate(organizationId, id);
    if (!material) throw new NotFoundException('Marketing material not found');
    const content = JSON.stringify({
      message: (dto.message || '').trim(),
      images: [
        {
          url: material.url,
          ...(material.storageKey ? { key: material.storageKey } : {}),
          caption: marketingCaption(material),
        },
      ],
    });
    const sent = await this.inbox.sendMessage(
      organizationId,
      scope.userId,
      dto.conversationId,
      content,
      { ...(audit || {}), marketingMaterial: { id: material.id, name: material.name } },
      dto.providerInstanceId,
      scope,
    );
    await this.recordSent(organizationId, [material.id]);
    return sent;
  }

  async list(organizationId: string, opts: { activeOnly?: boolean } = {}) {
    return this.db.db
      .select(PUBLIC_COLUMNS)
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          opts.activeOnly ? eq(marketingMaterials.isActive, true) : undefined,
        ),
      )
      .orderBy(desc(marketingMaterials.createdAt));
  }

  async get(organizationId: string, id: string) {
    const [row] = await this.db.db
      .select(PUBLIC_COLUMNS)
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.id, id),
        ),
      );
    if (!row) throw new NotFoundException('Marketing material not found');
    return row;
  }

  async create(
    organizationId: string,
    userId: string | null,
    dto: CreateMarketingMaterialDto,
  ) {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Name is required');
    let buffer: Buffer;
    const fileUrl = String((dto as { fileUrl?: string }).fileUrl ?? '').trim();
    if (!dto.fileData && fileUrl) {
      // A public link (an AI cannot paste a large video as base64): the FILE is stored, not the link.
      let got: Awaited<ReturnType<typeof fetchRemoteMedia>>;
      try {
        got = await fetchRemoteMedia(fileUrl, MAX_PRODUCT_VIDEO_BYTES);
      } catch {
        throw new BadRequestException('The file could not be downloaded from that link.');
      }
      buffer = got.buffer;
      dto.mimeType = dto.mimeType || got.mimeType;
      dto.fileName = dto.fileName || fileNameFromUrl(got.finalUrl, 'file');
    } else {
      let cleanBase64 = dto.fileData || '';
      if (cleanBase64.includes(';base64,')) {
        cleanBase64 = cleanBase64.split(';base64,')[1];
      }
      if (
        !cleanBase64 ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(cleanBase64) ||
        cleanBase64.length % 4 !== 0
      ) {
        throw new BadRequestException('Invalid base64 fileData');
      }
      buffer = Buffer.from(cleanBase64, 'base64');
    }
    const kind = productUploadKind(dto.mimeType, dto.fileName);
    const uploadError = productUploadError(kind, buffer.length);
    if (uploadError || !kind) {
      throw new BadRequestException(uploadError || 'Unsupported file');
    }

    const fileName = marketingUploadFileName(dto.fileName, dto.mimeType, kind);
    // products/ prefix = public bucket (WABA/IG fetch by URL), kept forever,
    // and outside the per-product purge folders.
    const key = this.storage.buildObjectKey(
      'products',
      organizationId,
      'marketing',
      this.storage.buildUniqueFileName(fileName, dto.mimeType),
    );
    const uploaded = await this.storage.uploadBuffer(key, buffer, dto.mimeType);
    const url = uploaded.publicUrl || this.storage.getPublicUrl(key);

    const description = (dto.description || '').trim();
    const tags = normalizeMarketingTags(dto.tags);
    const embedding = await this.embed(organizationId, {
      name,
      description,
      tags,
      mediaType: kind,
    });

    const [row] = await this.db.db
      .insert(marketingMaterials)
      .values({
        organizationId,
        name,
        description,
        mediaType: kind,
        url,
        storageKey: uploaded.key || key,
        fileName: dto.fileName,
        mimeType: dto.mimeType,
        fileSize: buffer.length,
        tags,
        isActive: dto.isActive ?? true,
        embedding,
        createdBy: userId,
      })
      .returning(PUBLIC_COLUMNS);
    return row;
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateMarketingMaterialDto,
  ) {
    const current = await this.get(organizationId, id);
    const next = {
      name: dto.name !== undefined ? dto.name.trim() : current.name,
      description:
        dto.description !== undefined
          ? dto.description.trim()
          : current.description,
      tags:
        dto.tags !== undefined ? normalizeMarketingTags(dto.tags) : current.tags,
    };
    if (!next.name) throw new BadRequestException('Name is required');
    const textChanged =
      next.name !== current.name ||
      next.description !== current.description ||
      next.tags.join('|') !== (current.tags || []).join('|');
    const embedding = textChanged
      ? await this.embed(organizationId, {
          ...next,
          mediaType: current.mediaType,
        })
      : undefined;

    const [row] = await this.db.db
      .update(marketingMaterials)
      .set({
        ...next,
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(embedding !== undefined ? { embedding } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.id, id),
        ),
      )
      .returning(PUBLIC_COLUMNS);
    if (!row) throw new NotFoundException('Marketing material not found');
    return row;
  }

  async remove(organizationId: string, id: string) {
    const [row] = await this.db.db
      .delete(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.id, id),
        ),
      )
      .returning({ id: marketingMaterials.id, storageKey: marketingMaterials.storageKey });
    if (!row) throw new NotFoundException('Marketing material not found');
    if (row.storageKey) {
      await this.storage.delete(row.storageKey).catch((err: Error) => {
        this.logger.warn(
          `Could not delete file ${row.storageKey}: ${err.message}`,
        );
      });
    }
    return { success: true, id: row.id };
  }

  /**
   * Active items this chat has not received yet, best match first.
   * Only spends an embedding call when there are more items than fit in the prompt.
   */
  async findCandidates(
    organizationId: string,
    opts: {
      queryText?: string;
      sentMediaKeys?: Set<string>;
      limit?: number;
    } = {},
  ): Promise<MarketingMaterialCandidate[]> {
    const limit = opts.limit ?? MARKETING_PROMPT_MAX;
    const select = {
      id: marketingMaterials.id,
      name: marketingMaterials.name,
      description: marketingMaterials.description,
      mediaType: marketingMaterials.mediaType,
      url: marketingMaterials.url,
      storageKey: marketingMaterials.storageKey,
      tags: marketingMaterials.tags,
    };
    const active = and(
      eq(marketingMaterials.organizationId, organizationId),
      eq(marketingMaterials.isActive, true),
    );
    const all = await this.db.db
      .select(select)
      .from(marketingMaterials)
      .where(active)
      .orderBy(marketingMaterials.sendCount, desc(marketingMaterials.createdAt))
      .limit(200);
    const fresh = excludeSentMaterials(all, opts.sentMediaKeys || new Set());
    if (fresh.length <= limit || !opts.queryText?.trim()) {
      return fresh.slice(0, limit);
    }

    let queryEmbedding: number[] | null = null;
    try {
      queryEmbedding = await this.aiCore.generateEmbedding(
        organizationId,
        opts.queryText.slice(0, 2000),
      );
    } catch (err: any) {
      this.logger.warn(`Query embedding failed: ${err?.message}`);
    }
    if (!queryEmbedding?.length) return fresh.slice(0, limit);

    const freshIds = fresh.map((m) => m.id);
    const ranked = await this.db.db
      .select(select)
      .from(marketingMaterials)
      .where(
        and(
          active,
          isNotNull(marketingMaterials.embedding),
          inArray(marketingMaterials.id, freshIds),
        ),
      )
      .orderBy(
        sql`${marketingMaterials.embedding} <=> ${`[${queryEmbedding.join(',')}]`}::vector`,
      )
      .limit(limit);
    // Items without an embedding still get a chance after the ranked ones.
    const rankedIds = new Set(ranked.map((m) => m.id));
    return [...ranked, ...fresh.filter((m) => !rankedIds.has(m.id))].slice(
      0,
      limit,
    );
  }

  /** One item as the AI sees it (null when deleted). Inactive items still count: a person chose it. */
  async getCandidate(
    organizationId: string,
    id: string,
  ): Promise<MarketingMaterialCandidate | null> {
    const [row] = await this.db.db
      .select({
        id: marketingMaterials.id,
        name: marketingMaterials.name,
        description: marketingMaterials.description,
        mediaType: marketingMaterials.mediaType,
        url: marketingMaterials.url,
        storageKey: marketingMaterials.storageKey,
        tags: marketingMaterials.tags,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.id, id),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async recordSent(organizationId: string, ids: string[]) {
    if (!ids.length) return;
    await this.db.db
      .update(marketingMaterials)
      .set({
        sendCount: sql`${marketingMaterials.sendCount} + 1`,
        lastSentAt: new Date(),
      })
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          inArray(marketingMaterials.id, ids),
        ),
      );
  }

  private async embed(
    organizationId: string,
    m: { name: string; description: string; tags: string[]; mediaType: string },
  ): Promise<number[] | null> {
    try {
      return await this.aiCore.generateEmbedding(
        organizationId,
        marketingEmbeddingText(m),
      );
    } catch (err: any) {
      this.logger.warn(`Embedding failed: ${err?.message}`);
      return null;
    }
  }
}
