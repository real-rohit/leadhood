import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Query,
  Headers,
  Body,
  Param,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator';
import { Permission } from '../../core/auth/rbac/permissions';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator';
import { MediaService, type ProductMediaLabels } from './media.service';
import { ProductsService, productActor } from './products.service';
import {
  ProductMediaGenerationService,
  type GenerationRequest,
} from './product-media-generation.service.js';
import * as fastify from 'fastify';
import { createReadStream } from 'node:fs';

@Controller('media')
export class MediaController {
  constructor(
    private readonly mediaService: MediaService,
    private readonly generation: ProductMediaGenerationService,
    private readonly products: ProductsService,
  ) {}

  /** Product history line for a photo change. */
  private log(
    orgId: string,
    userId: string | undefined,
    client: string | undefined,
    productId: string | undefined,
    action: string,
    details: Record<string, unknown>,
  ) {
    if (!productId) return Promise.resolve();
    return this.products.recordChange(orgId, productId, productActor(userId, client), action, details);
  }

  /** Photo types + AI rules (saved through PATCH /organizations/settings { productMedia }). */
  @Get('settings')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  async settings(@CurrentUser('organizationId') orgId: string) {
    const [settings, companyLogoUrl] = await Promise.all([
      this.mediaService.getMediaSettings(orgId),
      this.mediaService.getCompanyLogoUrl(orgId),
    ]);
    // The logo is shown in the watermark preview.
    return { ...settings, companyLogoUrl };
  }

  /** Products with fewer than minCount photos of a type (e.g. no application photo yet). */
  @Get('missing')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  async missing(
    @CurrentUser('organizationId') orgId: string,
    @Query('kind') kind?: string,
    @Query('tag') tag?: string,
    @Query('categoryId') categoryId?: string,
    @Query('minCount') minCount?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.mediaService.listProductsMissingMedia(orgId, {
      kind,
      tag,
      categoryId: categoryId || undefined,
      minCount: minCount ? Number(minCount) : undefined,
      includeInactive: includeInactive === 'true',
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  /** All photos/videos of one product, grouped by photo type on the client. */
  @Get('product/:productId')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  async listForProduct(
    @CurrentUser('organizationId') orgId: string,
    @Param('productId') productId: string,
    @Query('kind') kind?: string,
  ) {
    return this.mediaService.listProductMedia(orgId, productId, kind);
  }

  @Post('upload')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.CREATED)
  async upload(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Body('productId') productId: string,
    @Body('fileName') fileName: string,
    @Body('mimeType') mimeType: string,
    @Body('fileData') fileData: string,
    @Body() body: ProductMediaLabels,
  ) {
    const media = await this.mediaService.uploadProductMedia(
      orgId,
      productId,
      fileName,
      mimeType,
      fileData,
      labelsOf(body),
    );
    await this.log(orgId, userId, client, productId, 'photo_added', { kind: media.kind, fileName });
    return media;
  }

  /**
   * Upload one file as raw bytes (Content-Type: application/octet-stream), details in the query.
   * ~25% smaller than base64 JSON, so big photos finish on slow connections.
   */
  @Post('upload-file')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.CREATED)
  async uploadFile(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Query('productId') productId: string,
    @Query('fileName') fileName: string,
    @Query('mimeType') mimeType: string,
    @Query('kind') kind: string | undefined,
    @Query('tags') tags: string | string[] | undefined,
    @Query('caption') caption: string | undefined,
    @Query('aiGenerated') aiGenerated: string | undefined,
    @Body() body: unknown,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException(
        'Send the file as the request body (Content-Type: application/octet-stream)',
      );
    }
    if (!productId || !fileName || !mimeType) {
      throw new BadRequestException(
        'productId, fileName and mimeType are required',
      );
    }
    const media = await this.mediaService.uploadProductMediaBuffer(
      orgId,
      productId,
      fileName,
      mimeType,
      body,
      {
        kind: kind || undefined,
        tags:
          tags === undefined ? undefined : Array.isArray(tags) ? tags : [tags],
        caption,
        aiGenerated: aiGenerated === 'true',
      },
    );
    await this.log(orgId, userId, client, productId, 'photo_added', {
      kind: media.kind,
      fileName,
    });
    return media;
  }

  @Post('upload-many')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.CREATED)
  async uploadMany(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Body('productId') productId: string,
    @Body('files')
    files: Array<{ fileName: string; mimeType: string; fileData: string }>,
    @Body() body: ProductMediaLabels,
  ) {
    const media = await this.mediaService.uploadMany(
      orgId,
      productId,
      files || [],
      labelsOf(body),
    );
    await this.log(orgId, userId, client, productId, 'photo_added', {
      kind: media[0]?.kind,
      count: media.length,
    });
    return media;
  }

  /** Upload from a public link (server downloads it). */
  @Post('upload-url')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.CREATED)
  async uploadFromUrl(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Body('productId') productId: string,
    @Body('fileUrl') fileUrl: string,
    @Body() body: ProductMediaLabels & { fileName?: string },
  ) {
    const media = await this.mediaService.uploadProductMediaFromUrl(
      orgId,
      productId,
      fileUrl,
      {
        ...labelsOf(body),
        fileName:
          typeof body?.fileName === 'string' ? body.fileName : undefined,
      },
    );
    await this.log(orgId, userId, client, productId, 'photo_added', { kind: media.kind, fileName: media.fileName });
    return media;
  }

  /**
   * Make photos with AI: products (given, or those missing photos) × photo types × scenes, in the
   * background. dryRun=true only returns the count and cost. Owner / admin only (costs money).
   */
  @Post('generate')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS, Permission.MANAGE_SETTINGS)
  @HttpCode(HttpStatus.CREATED)
  async generate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: GenerationRequest & { dryRun?: boolean; source?: string },
  ) {
    return this.generation.start(
      orgId,
      { userId, source: body?.source === 'mobile' ? 'mobile' : 'web' },
      {
        productIds: Array.isArray(body?.productIds) ? body.productIds : undefined,
        onlyMissing: body?.onlyMissing === true,
        categoryId: body?.categoryId || undefined,
        categoryIds: Array.isArray(body?.categoryIds) ? body.categoryIds.filter((c) => typeof c === 'string') : undefined,
        limit: body?.limit,
        plan: Array.isArray(body?.plan) ? body.plan : [],
        instructions: typeof body?.instructions === 'string' ? body.instructions : undefined,
        watermark:
          body?.watermark === true || (body?.watermark && typeof body.watermark === 'object') ? body.watermark : undefined,
      },
      body?.dryRun === true,
    );
  }

  /** Recent AI photo runs with progress. */
  @Get('generation-runs')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async generationRuns(
    @CurrentUser('organizationId') orgId: string,
    @Query('limit') limit?: string,
    @Query('productId') productId?: string,
  ) {
    return this.generation.listRuns(orgId, limit ? Number(limit) : 20, productId || undefined);
  }

  /** One run with every photo it makes (status, photo or error). */
  @Get('generation-runs/:id')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async generationRun(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.generation.getRun(orgId, id);
  }

  @Post('generation-runs/:id/cancel')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS, Permission.MANAGE_SETTINGS)
  @HttpCode(HttpStatus.OK)
  async cancelGeneration(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.generation.cancel(orgId, id);
  }

  @Post('generation-runs/:id/retry-failed')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS, Permission.MANAGE_SETTINGS)
  @HttpCode(HttpStatus.CREATED)
  async retryGeneration(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.generation.retryFailed(orgId, { userId, source: 'web' }, id);
  }

  /** Change a photo's type, scenes/tags, caption, AI-made flag or order. */
  @Patch(':id')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Param('id') id: string,
    @Body() body: ProductMediaLabels & { position?: number },
  ) {
    const media = await this.mediaService.updateProductMedia(orgId, id, {
      ...(body?.kind !== undefined ? { kind: body.kind } : {}),
      ...(body?.tags !== undefined ? { tags: body.tags } : {}),
      ...(body?.caption !== undefined ? { caption: body.caption } : {}),
      ...(typeof body?.aiGenerated === 'boolean'
        ? { aiGenerated: body.aiGenerated }
        : {}),
      ...(typeof body?.position === 'number'
        ? { position: body.position }
        : {}),
    });
    await this.log(orgId, userId, client, media?.productId, 'photo_changed', {
      kind: media?.kind,
      ...(body?.tags !== undefined ? { tags: media?.tags } : {}),
      ...(body?.caption !== undefined ? { caption: media?.caption } : {}),
    });
    return media;
  }

  /** Remove one photo/video (by its URL) from a CRM-managed product. */
  @Post('remove')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.OK)
  async removeByUrl(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Body('productId') productId: string,
    @Body('url') url: string,
  ) {
    const res = await this.mediaService.removeProductMediaByUrl(orgId, productId, url);
    await this.log(orgId, userId, client, productId, 'photo_removed', { url });
    return res;
  }

  /** Make a photo the product's cover (first image). */
  @Post('cover')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.OK)
  async setCover(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Body('productId') productId: string,
    @Body('url') url: string,
  ) {
    const res = await this.mediaService.setCoverImage(orgId, productId, url);
    await this.log(orgId, userId, client, productId, 'cover_changed', { url });
    return res;
  }

  @Get('file/:filename')
  async serveFile(
    @Param('filename') filename: string,
    @Res() res: fastify.FastifyReply,
  ) {
    const { path, mimeType } = await this.mediaService.getFilePath(filename);
    res.header('Content-Type', mimeType);
    res.header('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year
    const stream = createReadStream(path);
    return res.send(stream);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Param('id') id: string,
  ) {
    const res = await this.mediaService.removeMedia(orgId, id);
    await this.log(orgId, userId, client, res.productId, 'photo_removed', { url: res.url });
    return { success: res.success };
  }
}

function labelsOf(body: ProductMediaLabels | undefined): ProductMediaLabels {
  return {
    kind: typeof body?.kind === 'string' ? body.kind : undefined,
    tags: body?.tags,
    caption: typeof body?.caption === 'string' ? body.caption : undefined,
    aiGenerated: body?.aiGenerated === true,
  };
}
