import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type {
  StorageMultipartPart,
  StorageUploadResult,
  StoredObjectInfo,
} from './storage.types.js';

/** Files up to this size go up as one streamed PUT; bigger ones in parts (one part in RAM at a time). */
const SINGLE_PUT_MAX_BYTES = 32 * 1024 * 1024;
const FILE_PART_BYTES = 8 * 1024 * 1024;

/** Product media lives in its own (public) bucket when one is configured. */
export const PRODUCT_MEDIA_KEY_PREFIX = 'products/';

function isProductKey(key: string): boolean {
  return key.replace(/^\/+/, '').startsWith(PRODUCT_MEDIA_KEY_PREFIX);
}

@Injectable()
export class S3StorageService {
  private readonly logger = new Logger(S3StorageService.name);
  private readonly client: S3Client | null;
  private readonly bucket: string | null;
  private readonly publicBaseUrl: string | null;
  /** Falls back to the main bucket/base when S3_PRODUCTS_* are unset. */
  private readonly productsBucket: string | null;
  private readonly productsPublicBaseUrl: string | null;
  private readonly configured: boolean;

  constructor(private readonly configService: ConfigService) {
    const endpoint = this.configService.get<string>('S3_ENDPOINT');
    const accessKeyId = this.configService.get<string>('S3_ACCESS_KEY_ID');
    const secretAccessKey = this.configService.get<string>(
      'S3_SECRET_ACCESS_KEY',
    );
    const bucket = this.configService.get<string>('S3_BUCKET_NAME');
    const region = this.configService.get<string>('S3_REGION') || 'garage';
    const forcePathStyle =
      this.configService.get<string>('S3_FORCE_PATH_STYLE') !== 'false';

    this.bucket = bucket ?? null;
    this.publicBaseUrl = this.normalizePublicBaseUrl(
      this.configService.get<string>('S3_PUBLIC_BASE_URL'),
    );
    this.productsBucket =
      this.configService.get<string>('S3_PRODUCTS_BUCKET_NAME') || this.bucket;
    this.productsPublicBaseUrl =
      this.normalizePublicBaseUrl(
        this.configService.get<string>('S3_PRODUCTS_PUBLIC_BASE_URL'),
      ) || this.publicBaseUrl;

    const hasCredentials =
      !!endpoint && !!accessKeyId && !!secretAccessKey && !!bucket;

    if (!hasCredentials) {
      this.client = null;
      this.configured = false;
      return;
    }

    this.client = new S3Client({
      endpoint,
      region,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle,
      // Newer SDKs add CRC checksums by default; Garage/R2 only need them when the API requires it.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    this.configured = true;
    this.logger.log(
      this.productsBucket !== bucket
        ? `S3 storage enabled (bucket: ${bucket}, products: ${this.productsBucket})`
        : `S3 storage enabled (bucket: ${bucket})`,
    );
  }

  isConfigured(): boolean {
    return this.configured;
  }

  getPublicUrl(key: string): string {
    const base = isProductKey(key)
      ? this.productsPublicBaseUrl
      : this.publicBaseUrl;
    if (!base) {
      throw new Error('S3_PUBLIC_BASE_URL is not configured');
    }
    return `${base}/${key.replace(/^\/+/, '')}`;
  }

  /** Every public base we serve from, for recognising our own URLs. */
  getPublicBaseUrls(): string[] {
    return [
      ...new Set(
        [this.publicBaseUrl, this.productsPublicBaseUrl].filter(
          (base): base is string => !!base,
        ),
      ),
    ];
  }

  async uploadBuffer(
    key: string,
    buffer: Buffer,
    mimeType?: string,
  ): Promise<StorageUploadResult> {
    const client = this.requireClient();
    const normalizedKey = key.replace(/^\/+/, '');

    await client.send(
      new PutObjectCommand({
        Bucket: this.bucketFor(normalizedKey),
        Key: normalizedKey,
        Body: buffer,
        ContentType: mimeType || 'application/octet-stream',
      }),
    );

    return {
      key: normalizedKey,
      publicUrl: this.getPublicUrl(normalizedKey),
      provider: 's3',
      mimeType,
      sizeBytes: buffer.length,
    };
  }

  async delete(key: string): Promise<void> {
    const client = this.requireClient();
    await client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketFor(key),
        Key: key.replace(/^\/+/, ''),
      }),
    );
  }

  async readBuffer(key: string): Promise<Buffer | null> {
    const streamed = await this.readStream(key);
    if (!streamed) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of streamed.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async readStream(
    key: string,
    /** Inclusive byte range (HTTP Range), for seeking inside a video. */
    range?: { start: number; end?: number },
  ): Promise<{
    stream: import('node:stream').Readable;
    mimeType?: string;
    contentLength?: number;
    /** `bytes start-end/total` when a range was asked for. */
    contentRange?: string;
  } | null> {
    const client = this.requireClient();
    try {
      const response = await client.send(
        new GetObjectCommand({
          Bucket: this.bucketFor(key),
          Key: key.replace(/^\/+/, ''),
          ...(range
            ? { Range: `bytes=${range.start}-${range.end ?? ''}` }
            : {}),
        }),
      );
      if (!response.Body) return null;
      const body = response.Body as {
        pipe?: unknown;
        transformToWebStream?: () => ReadableStream;
        transformToByteArray?: () => Promise<Uint8Array>;
      };
      const { Readable } = await import('node:stream');
      let stream: import('node:stream').Readable;
      if (typeof body.pipe === 'function') {
        stream = body as import('node:stream').Readable;
      } else if (typeof body.transformToWebStream === 'function') {
        stream = Readable.fromWeb(body.transformToWebStream() as any);
      } else if (typeof body.transformToByteArray === 'function') {
        stream = Readable.from(Buffer.from(await body.transformToByteArray()));
      } else {
        return null;
      }
      return {
        stream,
        mimeType: response.ContentType,
        contentLength:
          typeof response.ContentLength === 'number'
            ? response.ContentLength
            : undefined,
        contentRange: response.ContentRange,
      };
    } catch {
      return null;
    }
  }

  // ---- Large files: multipart upload and disk streaming (never a whole video in RAM) ----

  /** Starts a multipart upload; parts go up with uploadPart and it ends with complete or abort. */
  async createMultipartUpload(key: string, mimeType?: string): Promise<string> {
    const client = this.requireClient();
    const normalizedKey = key.replace(/^\/+/, '');
    const response = await client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucketFor(normalizedKey),
        Key: normalizedKey,
        ContentType: mimeType || 'application/octet-stream',
      }),
    );
    if (!response.UploadId) {
      throw new Error('Storage did not return a multipart upload id');
    }
    return response.UploadId;
  }

  /** Uploads one part (1-based). Sending the same part number again replaces it. Returns the ETag. */
  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    buffer: Buffer,
  ): Promise<string> {
    const client = this.requireClient();
    const normalizedKey = key.replace(/^\/+/, '');
    const response = await client.send(
      new UploadPartCommand({
        Bucket: this.bucketFor(normalizedKey),
        Key: normalizedKey,
        UploadId: uploadId,
        PartNumber: partNumber,
        Body: buffer,
        ContentLength: buffer.length,
      }),
    );
    if (!response.ETag) {
      throw new Error(`Storage did not return an ETag for part ${partNumber}`);
    }
    return response.ETag;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: StorageMultipartPart[],
  ): Promise<void> {
    const client = this.requireClient();
    const normalizedKey = key.replace(/^\/+/, '');
    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucketFor(normalizedKey),
        Key: normalizedKey,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: [...parts]
            .sort((a, b) => a.partNumber - b.partNumber)
            .map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
        },
      }),
    );
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    const client = this.requireClient();
    const normalizedKey = key.replace(/^\/+/, '');
    await client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucketFor(normalizedKey),
        Key: normalizedKey,
        UploadId: uploadId,
      }),
    );
  }

  /** Streams an object to a file on disk. False when the object is missing. */
  async downloadToFile(key: string, filePath: string): Promise<boolean> {
    const streamed = await this.readStream(key);
    if (!streamed) return false;
    await fs.mkdir(dirname(filePath), { recursive: true });
    try {
      await pipeline(streamed.stream, createWriteStream(filePath));
    } catch (error) {
      await fs.rm(filePath, { force: true });
      throw error;
    }
    return true;
  }

  /** Uploads a file from disk without reading it whole: one streamed PUT, or 8 MB parts when big. */
  async uploadFile(
    key: string,
    filePath: string,
    mimeType?: string,
  ): Promise<StorageUploadResult> {
    const client = this.requireClient();
    const normalizedKey = key.replace(/^\/+/, '');
    const { size } = await fs.stat(filePath);

    if (size <= SINGLE_PUT_MAX_BYTES) {
      await client.send(
        new PutObjectCommand({
          Bucket: this.bucketFor(normalizedKey),
          Key: normalizedKey,
          Body: createReadStream(filePath),
          ContentLength: size,
          ContentType: mimeType || 'application/octet-stream',
        }),
      );
    } else {
      const uploadId = await this.createMultipartUpload(
        normalizedKey,
        mimeType,
      );
      const handle = await fs.open(filePath, 'r');
      try {
        const parts: StorageMultipartPart[] = [];
        let offset = 0;
        while (offset < size) {
          const length = Math.min(FILE_PART_BYTES, size - offset);
          const chunk = Buffer.allocUnsafe(length);
          let filled = 0;
          while (filled < length) {
            const { bytesRead } = await handle.read(
              chunk,
              filled,
              length - filled,
              offset + filled,
            );
            if (bytesRead === 0) {
              throw new Error(`File changed while uploading: ${filePath}`);
            }
            filled += bytesRead;
          }
          const partNumber = parts.length + 1;
          const etag = await this.uploadPart(
            normalizedKey,
            uploadId,
            partNumber,
            chunk,
          );
          parts.push({ partNumber, etag });
          offset += length;
        }
        await this.completeMultipartUpload(normalizedKey, uploadId, parts);
      } catch (error) {
        await this.abortMultipartUpload(normalizedKey, uploadId).catch(
          () => undefined,
        );
        throw error;
      } finally {
        await handle.close();
      }
    }

    return {
      key: normalizedKey,
      publicUrl: this.publicUrlOrEmpty(normalizedKey),
      provider: 's3',
      mimeType,
      sizeBytes: size,
    };
  }

  /**
   * A short-lived link that downloads straight from the bucket, saved under
   * `fileName`. The bucket sends Content-Length, so the browser shows size and
   * progress (our API proxy may gzip a stream and drop it).
   */
  async signedDownloadUrl(
    key: string,
    opts: {
      fileName: string;
      contentType: string;
      expiresInSeconds: number;
      /** Play in the page (a `<video>` source) instead of saving as a download. */
      inline?: boolean;
    },
  ): Promise<string | null> {
    if (!this.client) return null;
    const safeName = opts.fileName.replace(/[^\w.-]+/g, '_');
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucketFor(key),
        Key: key.replace(/^\/+/, ''),
        ResponseContentDisposition: `${opts.inline ? 'inline' : 'attachment'}; filename="${safeName}"`,
        ResponseContentType: opts.contentType,
      }),
      { expiresIn: opts.expiresInSeconds },
    );
  }

  /**
   * A short-lived link that takes the object as one raw PUT straight into the bucket (no API body
   * limit). The PUT must send exactly `contentType`.
   */
  async signedUploadUrl(
    key: string,
    opts: { contentType: string; expiresInSeconds: number },
  ): Promise<string | null> {
    if (!this.client) return null;
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucketFor(key),
        Key: key.replace(/^\/+/, ''),
        ContentType: opts.contentType,
      }),
      { expiresIn: opts.expiresInSeconds },
    );
  }

  /** Size and type of a stored object, or null when it is not there. */
  async statObject(
    key: string,
  ): Promise<{ sizeBytes: number; mimeType?: string } | null> {
    const client = this.requireClient();
    try {
      const head = await client.send(
        new HeadObjectCommand({
          Bucket: this.bucketFor(key),
          Key: key.replace(/^\/+/, ''),
        }),
      );
      return {
        sizeBytes: Number(head.ContentLength ?? 0),
        mimeType: head.ContentType,
      };
    } catch {
      return null;
    }
  }

  /** Without a prefix, lists every bucket we use. */
  async listAllObjects(prefix?: string): Promise<StoredObjectInfo[]> {
    const buckets = prefix
      ? [this.bucketFor(prefix)]
      : [...new Set([this.bucket!, this.productsBucket!])];
    const results: StoredObjectInfo[] = [];
    for (const bucket of buckets) {
      results.push(...(await this.listBucket(bucket, prefix)));
    }
    return results;
  }

  private async listBucket(
    bucket: string,
    prefix?: string,
  ): Promise<StoredObjectInfo[]> {
    const client = this.requireClient();
    const results: StoredObjectInfo[] = [];
    let continuationToken: string | undefined;

    do {
      const response = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );

      for (const object of response.Contents || []) {
        if (!object.Key || object.Size === undefined) continue;
        results.push({
          key: object.Key,
          sizeBytes: object.Size,
          lastModified: object.LastModified || new Date(0),
        });
      }

      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return results;
  }

  private bucketFor(key: string): string {
    this.requireClient();
    return isProductKey(key) ? this.productsBucket! : this.bucket!;
  }

  private requireClient(): S3Client {
    if (!this.client || !this.bucket) {
      throw new Error('S3 storage is not configured');
    }
    return this.client;
  }

  /** Private prefixes may have no public base configured; their link is then built by the caller. */
  private publicUrlOrEmpty(key: string): string {
    try {
      return this.getPublicUrl(key);
    } catch {
      return '';
    }
  }

  private normalizePublicBaseUrl(value?: string): string | null {
    if (!value) return null;
    return value.replace(/\/+$/, '');
  }
}
