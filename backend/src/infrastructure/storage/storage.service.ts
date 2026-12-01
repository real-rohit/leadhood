import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join, resolve, sep } from 'node:path';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { S3StorageService } from './s3-storage.service.js';
import type {
  StorageMultipartPart,
  StorageUploadResult,
  StoredObjectInfo,
} from './storage.types.js';
import { hydrateMessageMediaForClient } from './media-url.util.js';
import { stripVendorMatches } from '../../modules/vendors/vendor-suite.types.js';
import { sentLogoLinksFor } from './sent-photo-link.util.js';
import {
  extractStorageKeyFromUrl,
  isLikelyStorageKey,
} from './media-url.util.js';
import {
  bufferLooksLikeHtml,
  isHtmlMediaMime,
} from '../../shared/utils/meta-attachment-media.util.js';

/** Key prefixes `buildObjectKey` accepts. `studio` = private Video Studio footage (takes, proxies, temp clips). */
export type StorageKeyPrefix =
  | 'inbound'
  | 'outbound'
  | 'products'
  | 'ops'
  | 'vastu'
  | 'assistant'
  | 'studio';

/** Local-disk stand-in for an S3 multipart upload id (dev without S3). */
const LOCAL_UPLOAD_ID_RE = /^local-[0-9a-f-]{36}$/;

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly uploadDir = resolve(process.cwd(), 'uploads');

  constructor(
    private readonly configService: ConfigService,
    private readonly s3Storage: S3StorageService,
  ) {
    fs.mkdir(this.uploadDir, { recursive: true }).catch((err) => {
      this.logger.warn(`Failed to ensure uploads directory: ${err}`);
    });
  }

  isRemoteStorageEnabled(): boolean {
    return this.s3Storage.isConfigured();
  }

  getPublicUrl(key: string): string {
    if (this.s3Storage.isConfigured()) {
      return this.s3Storage.getPublicUrl(key);
    }
    return this.localPublicUrl(key);
  }

  /**
   * Resolve media for provider APIs that must fetch bytes themselves.
   * Private Garage/S3 public URLs return 403 to Evolution — send base64 instead.
   */
  async resolveProviderMediaPayload(input: {
    mediaUrl?: string | null;
    storageKey?: string | null;
  }): Promise<{ media: string; mimeType?: string; fromStorage: boolean }> {
    const key =
      (input.storageKey && input.storageKey.replace(/^\/+/, '')) ||
      this.extractOwnedStorageKey(input.mediaUrl);

    if (key && isLikelyStorageKey(key)) {
      const obj = await this.readObject(key);
      if (obj?.buffer?.length) {
        return {
          media: obj.buffer.toString('base64'),
          mimeType: obj.mimeType,
          fromStorage: true,
        };
      }
      this.logger.warn(
        `Outbound media key ${key} not readable — falling back to URL`,
      );
    }

    if (!input.mediaUrl?.trim()) {
      throw new Error('mediaUrl or storageKey is required for media send');
    }
    return {
      media: input.mediaUrl.trim(),
      fromStorage: false,
    };
  }

  /** Our storage key for a media send (the given key, or one read from our own link); null for other links. */
  ownedStorageKey(
    storageKey?: string | null,
    mediaUrl?: string | null,
  ): string | null {
    const key =
      (storageKey && storageKey.replace(/^\/+/, '')) ||
      this.extractOwnedStorageKey(mediaUrl);
    return key && isLikelyStorageKey(key) ? key : null;
  }

  private extractOwnedStorageKey(mediaUrl?: string | null): string | null {
    if (!mediaUrl) return null;
    const fromProxyOrKey = extractStorageKeyFromUrl(mediaUrl);
    if (fromProxyOrKey && isLikelyStorageKey(fromProxyOrKey)) {
      return fromProxyOrKey;
    }
    if (!this.s3Storage.isConfigured()) return null;
    try {
      const trimmed = mediaUrl.trim();
      const publicBase = this.s3Storage
        .getPublicBaseUrls()
        .find((base) => trimmed.startsWith(`${base}/`));
      if (!publicBase) return null;
      const key = decodeURIComponent(
        trimmed.slice(publicBase.length + 1).split('?')[0] || '',
      ).replace(/^\/+/, '');
      return key && isLikelyStorageKey(key) ? key : null;
    } catch {
      return null;
    }
  }

  /**
   * Enrich a persisted message for API/socket clients: attach display URLs from keys.
   * Uses the authenticated API proxy — Garage/S3 is private (no anonymous access).
   * Does not write back to DB.
   */
  hydrateMessageForClient<
    T extends { content?: string | null; metadata?: unknown },
  >(message: T): T {
    // Vendor matches under a customer photo never leave the server in a client payload (socket,
    // lists, MCP); inbox getMessages adds them back for members with the Vendors page.
    return stripVendorMatches(
      hydrateMessageMediaForClient(
        message,
        (key) => this.resolveProxyMediaUrl(key),
        sentLogoLinksFor,
      ),
    );
  }

  async uploadBuffer(
    key: string,
    buffer: Buffer,
    mimeType?: string,
  ): Promise<StorageUploadResult> {
    if (this.s3Storage.isConfigured()) {
      return this.s3Storage.uploadBuffer(key, buffer, mimeType);
    }
    return this.uploadBufferLocally(key, buffer, mimeType);
  }

  async uploadFromUrl(
    sourceUrl: string,
    key: string,
    mimeType?: string,
    downloadOptions?: {
      headers?: Record<string, string>;
      params?: Record<string, string>;
      /** Strip Authorization on redirect — only needed for DoubleTick signed CDN hops */
      stripAuthOnRedirect?: boolean;
    },
  ): Promise<StorageUploadResult> {
    const response = await axios.get<ArrayBuffer>(sourceUrl, {
      responseType: 'arraybuffer',
      timeout: 20_000,
      maxContentLength: 100 * 1024 * 1024,
      maxBodyLength: 100 * 1024 * 1024,
      validateStatus: (status) => status >= 200 && status < 300,
      headers: downloadOptions?.headers,
      params: downloadOptions?.params,
      beforeRedirect: downloadOptions?.stripAuthOnRedirect
        ? (options) => {
            if (!options.headers) return;
            delete options.headers.Authorization;
            delete options.headers.authorization;
          }
        : undefined,
    });

    const buffer = Buffer.from(response.data);
    const resolvedMime =
      mimeType ||
      (typeof response.headers['content-type'] === 'string'
        ? response.headers['content-type'].split(';')[0].trim()
        : undefined);

    const mimeLower = (resolvedMime || '').split(';')[0].trim().toLowerCase();
    if (isHtmlMediaMime(mimeLower) || bufferLooksLikeHtml(buffer)) {
      throw new Error(
        `Refusing to store HTML as media (url=${sourceUrl}, mime=${resolvedMime || 'unknown'})`,
      );
    }

    return this.uploadBuffer(key, buffer, resolvedMime);
  }

  async delete(key: string): Promise<void> {
    if (this.s3Storage.isConfigured()) {
      await this.s3Storage.delete(key);
      return;
    }

    const filePath = this.localFilePath(key);
    try {
      await fs.unlink(filePath);
    } catch {
      this.logger.warn(`Local storage file not found for delete: ${filePath}`);
    }
  }

  // ---- Large files: multipart upload and disk streaming (never a whole video in RAM) ----

  /**
   * Starts a multipart upload and returns its id. Parts (1-based, every part but the last the same
   * size, 5 MB or more) go up with `uploadPart`; `completeMultipartUpload` writes the object.
   */
  async createMultipartUpload(key: string, mimeType?: string): Promise<string> {
    const normalizedKey = key.replace(/^\/+/, '');
    if (this.s3Storage.isConfigured()) {
      return this.s3Storage.createMultipartUpload(normalizedKey, mimeType);
    }
    const uploadId = `local-${randomUUID()}`;
    await fs.mkdir(this.localMultipartDir(uploadId), { recursive: true });
    return uploadId;
  }

  /** Stores one part and returns its ETag. Sending the same part number again replaces the part. */
  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    buffer: Buffer,
  ): Promise<string> {
    if (
      !Number.isInteger(partNumber) ||
      partNumber < 1 ||
      partNumber > 10_000
    ) {
      throw new Error(`Invalid part number: ${partNumber}`);
    }
    const normalizedKey = key.replace(/^\/+/, '');
    if (this.s3Storage.isConfigured()) {
      return this.s3Storage.uploadPart(
        normalizedKey,
        uploadId,
        partNumber,
        buffer,
      );
    }
    const dir = this.localMultipartDir(uploadId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, String(partNumber)), buffer);
    return `"${createHash('md5').update(buffer).digest('hex')}"`;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: StorageMultipartPart[],
  ): Promise<void> {
    if (!parts.length) throw new Error('No parts to complete the upload with');
    const normalizedKey = key.replace(/^\/+/, '');
    if (this.s3Storage.isConfigured()) {
      await this.s3Storage.completeMultipartUpload(
        normalizedKey,
        uploadId,
        parts,
      );
      return;
    }
    const dir = this.localMultipartDir(uploadId);
    const filePath = this.localFilePath(normalizedKey);
    await fs.mkdir(dirname(filePath), { recursive: true });
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    const out = createWriteStream(filePath);
    try {
      await new Promise<void>((resolve, reject) => {
        out.once('error', reject);
        const next = (index: number) => {
          if (index >= ordered.length) {
            out.end(() => resolve());
            return;
          }
          const source = createReadStream(
            join(dir, String(ordered[index].partNumber)),
          );
          source.once('error', reject);
          source.once('end', () => next(index + 1));
          // end:false keeps the target open for the next part.
          source.pipe(out, { end: false });
        };
        next(0);
      });
    } catch (error) {
      out.destroy();
      await fs.rm(filePath, { force: true });
      throw error;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    if (this.s3Storage.isConfigured()) {
      await this.s3Storage.abortMultipartUpload(
        key.replace(/^\/+/, ''),
        uploadId,
      );
      return;
    }
    await fs.rm(this.localMultipartDir(uploadId), {
      recursive: true,
      force: true,
    });
  }

  /** Streams a stored object to a file on disk (for ffmpeg). False when the object is missing. */
  async downloadToFile(key: string, filePath: string): Promise<boolean> {
    const normalizedKey = key.replace(/^\/+/, '');
    if (this.s3Storage.isConfigured()) {
      return this.s3Storage.downloadToFile(normalizedKey, filePath);
    }
    const source = this.localFilePath(normalizedKey);
    try {
      await fs.access(source);
    } catch {
      return false;
    }
    await fs.mkdir(dirname(filePath), { recursive: true });
    await fs.copyFile(source, filePath);
    return true;
  }

  /** Stores a file from disk without reading it into memory (renders, proxies, generated clips). */
  async uploadFile(
    key: string,
    filePath: string,
    mimeType?: string,
  ): Promise<StorageUploadResult> {
    const normalizedKey = key.replace(/^\/+/, '');
    const resolvedMime = mimeType || this.inferMimeType(normalizedKey);
    if (this.s3Storage.isConfigured()) {
      const result = await this.s3Storage.uploadFile(
        normalizedKey,
        filePath,
        resolvedMime,
      );
      // Private prefixes can have no public base: hand back the API proxy link instead.
      return {
        ...result,
        publicUrl: result.publicUrl || this.resolveProxyMediaUrl(normalizedKey),
      };
    }
    const target = this.localFilePath(normalizedKey);
    await fs.mkdir(dirname(target), { recursive: true });
    await fs.copyFile(filePath, target);
    const { size } = await fs.stat(target);
    return {
      key: normalizedKey,
      publicUrl: this.localPublicUrl(normalizedKey),
      provider: 'local',
      mimeType: resolvedMime,
      sizeBytes: size,
    };
  }

  /** Mime type for a key, from its file extension. */
  mimeTypeForKey(key: string): string {
    return this.inferMimeType(key);
  }

  /** Direct, short-lived bucket link (null on local disk storage). `inline` plays in a `<video>`. */
  async signedDownloadUrl(
    key: string,
    opts: {
      fileName: string;
      contentType: string;
      expiresInSeconds: number;
      inline?: boolean;
    },
  ): Promise<string | null> {
    if (!this.s3Storage.isConfigured()) return null;
    try {
      return await this.s3Storage.signedDownloadUrl(
        key.replace(/^\/+/, ''),
        opts,
      );
    } catch {
      return null;
    }
  }

  /** Direct one-PUT upload link into the bucket (null on local disk storage). */
  async signedUploadUrl(
    key: string,
    opts: { contentType: string; expiresInSeconds: number },
  ): Promise<string | null> {
    if (!this.s3Storage.isConfigured()) return null;
    try {
      return await this.s3Storage.signedUploadUrl(
        key.replace(/^\/+/, ''),
        opts,
      );
    } catch {
      return null;
    }
  }

  /** Size and type of a stored object; null when it is not there. */
  async statObject(
    key: string,
  ): Promise<{ sizeBytes: number; mimeType: string } | null> {
    const normalizedKey = key.replace(/^\/+/, '');
    if (this.s3Storage.isConfigured()) {
      const head = await this.s3Storage.statObject(normalizedKey);
      return head
        ? {
            sizeBytes: head.sizeBytes,
            mimeType: head.mimeType || this.inferMimeType(normalizedKey),
          }
        : null;
    }
    try {
      const { size } = await fs.stat(this.localFilePath(normalizedKey));
      return { sizeBytes: size, mimeType: this.inferMimeType(normalizedKey) };
    } catch {
      return null;
    }
  }

  async openObject(
    key: string,
    /** Inclusive byte range, for seeking in a video. On local disk the caller slices `path` itself. */
    range?: { start: number; end?: number },
  ): Promise<{
    stream?: import('node:stream').Readable;
    buffer?: Buffer;
    path?: string;
    mimeType: string;
    contentLength?: number;
    /** `bytes start-end/total`, set when a range was served from the bucket. */
    contentRange?: string;
  } | null> {
    const normalizedKey = key.replace(/^\/+/, '');

    if (this.s3Storage.isConfigured()) {
      const streamed = await this.s3Storage.readStream(normalizedKey, range);
      if (!streamed) return null;
      return {
        stream: streamed.stream,
        mimeType: streamed.mimeType || this.inferMimeType(normalizedKey),
        contentLength: streamed.contentLength,
        contentRange: streamed.contentRange,
      };
    }

    const filePath = this.localFilePath(normalizedKey);
    try {
      await fs.access(filePath);
      return {
        path: filePath,
        mimeType: this.inferMimeType(normalizedKey),
      };
    } catch {
      return null;
    }
  }

  async readObject(
    key: string,
  ): Promise<{ buffer?: Buffer; path?: string; mimeType: string } | null> {
    const normalizedKey = key.replace(/^\/+/, '');

    if (this.s3Storage.isConfigured()) {
      const buffer = await this.s3Storage.readBuffer(normalizedKey);
      if (!buffer) return null;
      return {
        buffer,
        mimeType: this.inferMimeType(normalizedKey),
      };
    }

    const filePath = this.localFilePath(normalizedKey);
    try {
      await fs.access(filePath);
      return {
        path: filePath,
        mimeType: this.inferMimeType(normalizedKey),
      };
    } catch {
      return null;
    }
  }

  resolveProxyMediaUrl(storageKey: string): string {
    const baseUrl =
      this.configService.get<string>('API_PUBLIC_URL') ||
      this.configService.get<string>('BACKEND_URL') ||
      'http://localhost:4000';
    return `${baseUrl.replace(/\/+$/, '')}/api/storage/media/${storageKey}`;
  }

  resolvePublicActionCardMediaUrl(
    storageKey: string,
    leadId: string,
    agentId: string,
  ): string {
    const baseUrl =
      this.configService.get<string>('API_PUBLIC_URL') ||
      this.configService.get<string>('BACKEND_URL') ||
      'http://localhost:4000';
    const params = new URLSearchParams({
      leadId,
      agentId,
      key: storageKey,
    });
    return `${baseUrl.replace(/\/+$/, '')}/api/public/action-card/media?${params.toString()}`;
  }

  buildObjectKey(
    prefix: StorageKeyPrefix,
    organizationId: string,
    ...segments: string[]
  ): string {
    const safeSegments = segments
      .filter(Boolean)
      .map((segment) => segment.replace(/[^a-zA-Z0-9._-]/g, '_'));
    return [prefix, organizationId, ...safeSegments].join('/');
  }

  buildUniqueFileName(originalName?: string, mimeType?: string): string {
    const extFromName = originalName?.includes('.')
      ? originalName.split('.').pop()
      : undefined;
    const extFromMime = mimeType?.split('/')[1];
    const ext = (extFromName || extFromMime || 'bin').replace(
      /[^a-z0-9]/gi,
      '',
    );
    return `${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;
  }

  async listStoredObjects(prefix?: string): Promise<StoredObjectInfo[]> {
    if (this.s3Storage.isConfigured()) {
      return this.s3Storage.listAllObjects(prefix);
    }
    const all = await this.listLocalObjects();
    return prefix ? all.filter((obj) => obj.key.startsWith(prefix)) : all;
  }

  private async listLocalObjects(): Promise<StoredObjectInfo[]> {
    const results: StoredObjectInfo[] = [];
    await this.walkLocalObjects(this.uploadDir, '', results);
    return results;
  }

  private async walkLocalObjects(
    baseDir: string,
    relativePrefix: string,
    results: StoredObjectInfo[],
  ): Promise<void> {
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fs.readdir(baseDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const relativePath = relativePrefix
        ? `${relativePrefix}/${entry.name}`
        : entry.name;
      const fullPath = join(baseDir, entry.name);

      if (entry.isDirectory()) {
        await this.walkLocalObjects(fullPath, relativePath, results);
        continue;
      }

      if (!entry.isFile()) continue;

      try {
        const stat = await fs.stat(fullPath);
        results.push({
          key: relativePath.replace(/\\/g, '/'),
          sizeBytes: stat.size,
          lastModified: stat.mtime,
        });
      } catch {
        // skip unreadable files
      }
    }
  }

  private async uploadBufferLocally(
    key: string,
    buffer: Buffer,
    mimeType?: string,
  ): Promise<StorageUploadResult> {
    const filePath = this.localFilePath(key);
    await fs.mkdir(join(filePath, '..'), { recursive: true });
    await fs.writeFile(filePath, buffer);

    return {
      key,
      publicUrl: this.localPublicUrl(key),
      provider: 'local',
      mimeType,
      sizeBytes: buffer.length,
    };
  }

  private localMultipartDir(uploadId: string): string {
    if (!LOCAL_UPLOAD_ID_RE.test(uploadId)) {
      throw new Error('Unknown upload id');
    }
    return join(this.uploadDir, '.multipart', uploadId);
  }

  private localFilePath(key: string): string {
    const file = resolve(this.uploadDir, key.replace(/^\/+/, ''));
    // Never outside the uploads folder (a `..` in a key).
    if (file !== this.uploadDir && !file.startsWith(this.uploadDir + sep)) {
      throw new Error('Invalid storage key');
    }
    return file;
  }

  private localPublicUrl(key: string): string {
    if (this.s3Storage.isConfigured()) {
      return this.resolveProxyMediaUrl(key);
    }
    const baseUrl =
      this.configService.get<string>('API_PUBLIC_URL') ||
      this.configService.get<string>('BACKEND_URL') ||
      'http://localhost:4000';
    const fileName = key.split('/').pop() || key;
    return `${baseUrl.replace(/\/+$/, '')}/api/media/file/${encodeURIComponent(fileName)}`;
  }

  private inferMimeType(key: string): string {
    const ext = key.split('.').pop()?.toLowerCase();
    const map: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      webp: 'image/webp',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      webm: 'video/webm',
      m4v: 'video/x-m4v',
      mkv: 'video/x-matroska',
      ogg: 'audio/ogg',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      m4a: 'audio/mp4',
      aac: 'audio/aac',
      amr: 'audio/amr',
      '3gp': 'audio/3gpp',
      '3gpp': 'audio/3gpp',
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
    return map[ext || ''] || 'application/octet-stream';
  }
}
