import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  ForbiddenException,
  Query,
  Res,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { StorageService } from './storage.service.js';
import type { FastifyReply } from 'fastify';
import { createReadStream, promises as fs } from 'node:fs';
import {
  isPreviewablePhoto,
  photoPreview,
  previewWidth,
} from './photo-preview.util.js';
import { parseByteRange } from './byte-range.util.js';

@Controller('storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  /**
   * Preferred (web): GET /storage/media?key=outbound%2F{org}%2F...
   * Avoids Fastify wildcard quirks for nested keys.
   *
   * IMPORTANT: Do NOT use Nest named wildcards like `media/*path` with
   * @nestjs/platform-fastify — find-my-way throws
   * "Wildcard must be the last character in the route" and the process
   * fails to boot (seen on prod deploy of 5d8d7d6b).
   */
  @Get('media')
  @UseGuards(JwtAuthGuard)
  async serveMediaByQuery(
    @CurrentUser('organizationId') orgId: string,
    @Query('key') key: string | undefined,
    @Query('w') w: string | undefined,
    @Headers('range') range: string | undefined,
    @Res() res: FastifyReply,
  ) {
    return this.streamMedia(orgId, key, res, w, range);
  }

  /**
   * Path form used by mobile + older web clients:
   *   GET /storage/media/outbound%2F{orgId}%2F...
   * Also accepts nested slash paths via Fastify bare `*` wildcard.
   */
  @Get('media/*')
  @UseGuards(JwtAuthGuard)
  async serveMediaByPath(
    @CurrentUser('organizationId') orgId: string,
    @Param('*') pathParam: string,
    @Query('key') keyQuery: string | undefined,
    @Query('w') w: string | undefined,
    @Headers('range') range: string | undefined,
    @Res() res: FastifyReply,
  ) {
    return this.streamMedia(orgId, keyQuery || pathParam, res, w, range);
  }

  private async streamMedia(
    orgId: string | null | undefined,
    rawKey: string | undefined,
    res: FastifyReply,
    /** `?w=`: a small preview of a photo instead of the full file. */
    rawWidth?: string,
    /** HTTP Range header; honoured for Video Studio footage only (seeking in the editor). */
    rawRange?: string,
  ) {
    if (!rawKey?.trim()) {
      throw new BadRequestException('Storage key is required');
    }
    if (!orgId) {
      throw new ForbiddenException('Organization context is required');
    }

    let storageKey = rawKey.trim().replace(/^\/+/, '');
    try {
      // Clients may send encodeURIComponent(key); decode once safely.
      storageKey = decodeURIComponent(storageKey).replace(/^\/+/, '');
    } catch {
      // keep raw key if it wasn't encoded
    }

    const allowedPrefixes = [
      `inbound/${orgId}/`,
      `outbound/${orgId}/`,
      `action-card/${orgId}/`,
      `products/${orgId}/`,
      `ops/${orgId}/`,
      `vastu/${orgId}/`,
      // Vendor photo library / catalogues (links only handed out by the Vendors-page-gated API).
      `vendors/${orgId}/`,
      // Video Studio takes, proxies and generated clips (private footage, this org only).
      `studio/${orgId}/`,
    ];
    // A `..` hop or a backslash could step out of the org's prefix (on local disk storage).
    if (
      storageKey.split('/').includes('..') ||
      storageKey.includes('\\') ||
      !allowedPrefixes.some((prefix) => storageKey.startsWith(prefix))
    ) {
      throw new ForbiddenException('Access denied for this media object');
    }

    const width = previewWidth(rawWidth);
    if (width && !storageKey.startsWith(`inbound/${orgId}/email/`)) {
      const preview = await this.photoPreview(storageKey, width);
      if (preview) {
        res.header('Content-Type', 'image/jpeg');
        res.header('Cache-Control', 'private, max-age=86400');
        return res.send(preview);
      }
    }

    if (rawRange && storageKey.startsWith(`studio/${orgId}/`)) {
      const served = await this.streamRange(storageKey, rawRange, res);
      if (served) return served;
    }

    const file = await this.storage.openObject(storageKey);
    if (!file) {
      throw new NotFoundException('Media not found');
    }
    if (storageKey.startsWith(`studio/${orgId}/`)) {
      res.header('Accept-Ranges', 'bytes');
    }

    // Email attachments / bodies come from strangers: never render them on our origin.
    if (storageKey.startsWith(`inbound/${orgId}/email/`)) {
      const name = storageKey.split('/').pop() || 'file';
      res.header('X-Content-Type-Options', 'nosniff');
      res.header(
        'Content-Security-Policy',
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
      );
      const inlineOk =
        /^(image\/(png|jpe?g|gif|webp)|application\/pdf|audio\/|video\/)/i.test(
          file.mimeType,
        );
      res.header(
        'Content-Disposition',
        `${inlineOk ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      );
      if (!inlineOk) file.mimeType = 'application/octet-stream';
    }
    res.header('Content-Type', file.mimeType);
    res.header('Cache-Control', 'private, max-age=3600');
    if (typeof file.contentLength === 'number') {
      res.header('Content-Length', String(file.contentLength));
    }

    if (file.stream) {
      return res.send(file.stream);
    }
    if (file.path) {
      return res.send(createReadStream(file.path));
    }
    return res.send(file.buffer);
  }

  /**
   * Answers a byte-range request with 206 so a `<video>` can seek. Returns null when the range
   * cannot be served (bad header, missing file); the caller then sends the whole file.
   */
  private async streamRange(
    storageKey: string,
    rawRange: string,
    res: FastifyReply,
  ) {
    const local = this.storage.isRemoteStorageEnabled()
      ? null
      : await this.storage.openObject(storageKey);
    if (local?.path) {
      const { size } = await fs.stat(local.path);
      const range = parseByteRange(rawRange, size);
      if (!range) return null;
      res.status(206);
      res.header('Content-Type', local.mimeType);
      res.header('Accept-Ranges', 'bytes');
      res.header('Cache-Control', 'private, max-age=3600');
      res.header('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
      res.header('Content-Length', String(range.end - range.start + 1));
      return res.send(
        createReadStream(local.path, { start: range.start, end: range.end }),
      );
    }
    if (!this.storage.isRemoteStorageEnabled()) return null;

    // The bucket knows the size: pass the open range on and relay its Content-Range.
    const range = parseByteRange(rawRange);
    if (!range) return null;
    const file = await this.storage.openObject(storageKey, range);
    if (!file?.stream || !file.contentRange) {
      file?.stream?.destroy();
      return null;
    }
    res.status(206);
    res.header('Content-Type', file.mimeType);
    res.header('Accept-Ranges', 'bytes');
    res.header('Cache-Control', 'private, max-age=3600');
    res.header('Content-Range', file.contentRange);
    if (typeof file.contentLength === 'number') {
      res.header('Content-Length', String(file.contentLength));
    }
    return res.send(file.stream);
  }

  /** Preview of a stored photo; null when it is not a photo (then the file goes out as is). */
  private async photoPreview(storageKey: string, width: number) {
    const file = await this.storage.readObject(storageKey);
    if (!file || !isPreviewablePhoto(file.mimeType)) return null;
    const buffer =
      file.buffer || (file.path ? await fs.readFile(file.path) : null);
    if (!buffer?.length) return null;
    try {
      return await photoPreview(storageKey, buffer, width);
    } catch {
      return null;
    }
  }
}
