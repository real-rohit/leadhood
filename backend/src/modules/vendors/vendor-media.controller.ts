import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { VENDORS_PAGE_GUARDS } from './vendor-access.util.js';
import { VendorMediaService } from './vendor-media.service.js';
import { VendorCatalogueService } from './vendor-catalogue.service.js';
import {
  AddVendorCatalogueDto,
  AddVendorMediaDto,
  UpdateVendorMediaDto,
  VendorCatalogueLinkDto,
  VendorCatalogueUploadQueryDto,
  VendorMediaQueryDto,
  VendorMediaUploadQueryDto,
  VendorPhotoSearchDto,
  VendorPhotoSearchQueryDto,
} from './dto/vendor-media.dto.js';

/**
 * Vendor photo library, catalogues and photo search (docs/vendors/contracts.md §3.2). Owner: be-media.
 * Registered BEFORE VendorsController in vendors.module.ts so "media" / "catalogues" /
 * "photo-search" are never read as a vendor :id.
 */
@Controller('vendors')
@UseGuards(...VENDORS_PAGE_GUARDS)
@RequirePermissions(Permission.MANAGE_LEADS)
export class VendorMediaController {
  constructor(
    private readonly media: VendorMediaService,
    private readonly catalogues: VendorCatalogueService,
  ) {}

  /**
   * Search vendors by photo. Body = raw image bytes (Content-Type: application/octet-stream,
   * ?mimeType&limit) or JSON VendorPhotoSearchDto (messageId | mediaId | fileData | fileUrl).
   */
  @Post('photo-search')
  async photoSearch(
    @CurrentUser('organizationId') orgId: string,
    @Query() query: VendorPhotoSearchQueryDto,
    @Body() body: unknown,
  ) {
    if (Buffer.isBuffer(body)) {
      if (!body.length) throw new BadRequestException('Send the photo as the request body.');
      return this.media.photoSearch(orgId, { buffer: body, mimeType: query.mimeType ?? null }, query.limit ?? 20);
    }
    const dto = await validBody(VendorPhotoSearchDto, body);
    return this.media.photoSearch(
      orgId,
      {
        messageId: dto.messageId ?? null,
        mediaId: dto.mediaId ?? null,
        fileData: dto.fileData ?? null,
        fileUrl: dto.fileUrl ?? null,
        mimeType: dto.mimeType ?? null,
      },
      dto.limit ?? query.limit ?? 20,
    );
  }

  @Patch('media/:mediaId')
  updateMedia(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
    @Body() dto: UpdateVendorMediaDto,
  ) {
    return this.media.update(orgId, mediaId, dto, userId);
  }

  @Delete('media/:mediaId')
  removeMedia(@CurrentUser('organizationId') orgId: string, @Param('mediaId', ParseUUIDPipe) mediaId: string) {
    return this.media.remove(orgId, mediaId);
  }

  @Post('media/:mediaId/re-embed')
  reEmbed(@CurrentUser('organizationId') orgId: string, @Param('mediaId', ParseUUIDPipe) mediaId: string) {
    return this.media.enqueueEmbed(orgId, mediaId, true);
  }

  @Get('catalogues/:catalogueId')
  getCatalogue(@CurrentUser('organizationId') orgId: string, @Param('catalogueId', ParseUUIDPipe) catalogueId: string) {
    return this.catalogues.get(orgId, catalogueId);
  }

  @Post('catalogues/:catalogueId/retry')
  retryCatalogue(@CurrentUser('organizationId') orgId: string, @Param('catalogueId', ParseUUIDPipe) catalogueId: string) {
    return this.catalogues.retry(orgId, catalogueId);
  }

  @Get(':id/media')
  listMedia(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) vendorId: string,
    @Query() query: VendorMediaQueryDto,
  ) {
    return this.media.list(orgId, vendorId, query);
  }

  /** Raw bytes (Content-Type: application/octet-stream), details in the query. */
  @Post(':id/media/upload')
  uploadMedia(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) vendorId: string,
    @Query() query: VendorMediaUploadQueryDto,
    @Body() body: unknown,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException('Send the photo as the request body (Content-Type: application/octet-stream)');
    }
    return this.media.uploadPhoto(orgId, vendorId, body, {
      fileName: query.fileName,
      mimeType: query.mimeType,
      offeringId: query.offeringId ?? null,
      productName: query.productName ?? null,
      caption: query.caption ?? null,
      userId,
    });
  }

  /** JSON (base64 / link) — also what MCP add_vendor_photos uses. */
  @Post(':id/media')
  addMedia(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) vendorId: string,
    @Body() dto: AddVendorMediaDto,
  ) {
    return this.media.addFiles(orgId, vendorId, dto.files, {
      offeringId: dto.offeringId ?? null,
      productName: dto.productName ?? null,
      userId,
    });
  }

  @Get(':id/catalogues')
  listCatalogues(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) vendorId: string) {
    return this.catalogues.list(orgId, vendorId);
  }

  /** Raw bytes: a PDF or one image. */
  @Post(':id/catalogues/upload')
  uploadCatalogue(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) vendorId: string,
    @Query() query: VendorCatalogueUploadQueryDto,
    @Body() body: unknown,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException('Send the file as the request body (Content-Type: application/octet-stream)');
    }
    return this.catalogues.createFromUpload(orgId, vendorId, body, {
      fileName: query.fileName,
      mimeType: query.mimeType,
      userId,
    });
  }

  @Post(':id/catalogues/link')
  addCatalogueLink(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) vendorId: string,
    @Body() dto: VendorCatalogueLinkDto,
  ) {
    return this.catalogues.createFromLink(orgId, vendorId, dto.url, { source: 'link', userId });
  }

  /** JSON form (MCP add_vendor_catalogue / small web uploads): url, or fileData + fileName + mimeType. */
  @Post(':id/catalogues')
  addCatalogue(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) vendorId: string,
    @Body() dto: AddVendorCatalogueDto,
  ) {
    return this.catalogues.createFromJson(orgId, vendorId, dto, userId);
  }
}

/** Validate a JSON body typed `unknown` (raw-bytes routes skip the global pipe's DTO step). */
async function validBody<T extends object>(cls: new () => T, body: unknown): Promise<T> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Send a photo (application/octet-stream) or a JSON body.');
  }
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) {
    throw new BadRequestException(
      errors
        .flatMap((e) => Object.values(e.constraints || {}))
        .slice(0, 10)
        .join('; '),
    );
  }
  return dto;
}
