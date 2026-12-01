import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import sharp from 'sharp';
import type { SocialPostMedia } from '../../core/database/schema/social.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { isJpegMedia } from './social.util.js';
import { SocialPublishError } from './social-publisher.service.js';

/** Biggest photo we download to convert (Instagram's own limit is 8 MB for the JPEG). */
const MAX_SOURCE_BYTES = 30 * 1024 * 1024;
/** Instagram feed photos are at most 1440 px wide; larger ones are shrunk to keep under 8 MB. */
const MAX_SIDE = 2160;
const CACHE_MAX = 200;

/**
 * Instagram's API takes only JPEG photos. A PNG / WebP from the library is converted to JPEG on
 * publish (white behind transparency), uploaded next to the marketing media (public bucket, IG
 * fetches by URL) and that link goes to Instagram. Facebook and the post itself keep the original.
 */
@Injectable()
export class SocialInstagramJpegService {
  private readonly logger = new Logger(SocialInstagramJpegService.name);
  /** Source URL → converted URL, so publish retries do not upload again. */
  private readonly converted = new Map<string, string>();

  constructor(private readonly storage: StorageService) {}

  async forInstagram(
    organizationId: string,
    media: SocialPostMedia[],
  ): Promise<SocialPostMedia[]> {
    const out: SocialPostMedia[] = [];
    for (const item of media) {
      if (item.mediaType !== 'image' || isJpegMedia(item)) {
        out.push(item);
        continue;
      }
      out.push({
        ...item,
        url: await this.convert(organizationId, item.url),
        mimeType: 'image/jpeg',
      });
    }
    return out;
  }

  /** JPEG bytes of any photo sharp can read (PNG, WebP, GIF first frame, HEIC when built in). */
  static async toJpeg(input: Buffer): Promise<Buffer> {
    return sharp(input, { animated: false })
      .rotate()
      .resize({
        width: MAX_SIDE,
        height: MAX_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer();
  }

  private async convert(organizationId: string, url: string): Promise<string> {
    const cached = this.converted.get(url);
    if (cached) return cached;
    let jpeg: Buffer;
    try {
      const res = await axios.get<ArrayBuffer>(url, {
        responseType: 'arraybuffer',
        timeout: 30_000,
        maxContentLength: MAX_SOURCE_BYTES,
      });
      jpeg = await SocialInstagramJpegService.toJpeg(Buffer.from(res.data));
    } catch (err) {
      this.logger.warn(
        `Could not convert ${url} to JPEG for Instagram: ${(err as Error).message}`,
      );
      throw new SocialPublishError(
        'Instagram only accepts JPEG photos and this photo could not be converted. Re-upload it as JPEG.',
        false,
      );
    }
    const key = this.storage.buildObjectKey(
      'products',
      organizationId,
      'marketing',
      'instagram-jpeg',
      this.storage.buildUniqueFileName('photo.jpg', 'image/jpeg'),
    );
    const uploaded = await this.storage.uploadBuffer(key, jpeg, 'image/jpeg');
    const link = uploaded.publicUrl || this.storage.getPublicUrl(key);
    if (this.converted.size >= CACHE_MAX)
      this.converted.delete(this.converted.keys().next().value as string);
    this.converted.set(url, link);
    return link;
  }
}
