import { Injectable, Logger } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { resolveProductMediaSettings } from '../../products/product-media-settings.util.js';
import { applyWatermark, type WatermarkSettings } from '../../products/watermark.util.js';
import { fetchRemoteMedia } from '../../products/remote-media-fetch.util.js';
import {
  buildSentPhotoLink,
  verifySentPhotoToken,
  type SentPhotoRef,
} from '../../../infrastructure/storage/sent-photo-link.util.js';

/** Where a photo comes from: a storage key of ours, or a link. */
type PhotoSource = { key?: string | null; url?: string | null };

const CACHE_MS = 5 * 60 * 1000;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

/**
 * Company logo on every photo sent to a customer (Product Photos → Company logo watermark →
 * "On every photo sent to customers"). Stamped at send time, nothing is saved: providers that take
 * bytes get the stamped bytes; providers that fetch a link (DoubleTick, Instagram, Messenger) get a
 * signed link that stamps the original photo when they open it.
 */
@Injectable()
export class SentPhotoLogoService {
  private readonly logger = new Logger(SentPhotoLogoService.name);
  private readonly uploadDir = join(process.cwd(), 'uploads');
  private readonly cache = new Map<
    string,
    { at: number; value: { watermark: WatermarkSettings; logo: Buffer } | null }
  >();

  private readonly served = new Map<string, { at: number; photo: { buffer: Buffer; mimeType: string } }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  /** The org's logo + settings when sent photos get the logo, else null. Cached a few minutes. */
  async settingsFor(organizationId?: string | null) {
    if (!organizationId) return null;
    const hit = this.cache.get(organizationId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    let value: { watermark: WatermarkSettings; logo: Buffer } | null = null;
    try {
      const [org] = await this.db.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const settings = (org?.settings || {}) as Record<string, any>;
      const watermark = resolveProductMediaSettings(settings.productMedia).watermark;
      const logoUrl = settings.businessProfile?.logoUrl;
      if (watermark.onSentPhotos && typeof logoUrl === 'string' && logoUrl.trim()) {
        value = { watermark, logo: await this.readLogo(logoUrl.trim()) };
      }
    } catch (err: any) {
      this.logger.warn(`Logo for sent photos unavailable (org ${organizationId}): ${err?.message || err}`);
    }
    this.cache.set(organizationId, { at: Date.now(), value });
    return value;
  }

  /** Stamped photo bytes for a bytes-based send; null = send the original. */
  async stampForSend(
    organizationId: string | null | undefined,
    source: PhotoSource,
  ): Promise<{ base64: string; mimeType: string } | null> {
    const cfg = await this.settingsFor(organizationId);
    if (!cfg) return null;
    try {
      const photo = await this.readPhoto(source);
      if (!photo) return null;
      const stamped = await this.stamp(photo, cfg);
      return stamped ? { base64: stamped.buffer.toString('base64'), mimeType: stamped.mimeType } : null;
    } catch (err: any) {
      this.logger.warn(`Could not put the logo on a sent photo: ${err?.message || err}`);
      return null;
    }
  }

  /** The photo to stamp as a link ref (our key, else an outside link); null for non-photos. */
  photoRef(source: PhotoSource): SentPhotoRef | null {
    const key = this.storage.ownedStorageKey(source.key, source.url);
    const url = !key && source.url && /^https?:\/\//i.test(source.url) ? source.url.trim() : undefined;
    if (!key && !url) return null;
    if (/\.(gif|svg|mp4|mov|webm|3gp|pdf)$/i.test((key || url || '').split('?')[0])) return null;
    return key ? { key } : { url };
  }

  /** Signed link that serves the photo with the logo, for providers that fetch a link; null = send the original. */
  async linkForSend(organizationId: string | null | undefined, source: PhotoSource): Promise<string | null> {
    if (!organizationId || !(await this.settingsFor(organizationId))) return null;
    const ref = this.photoRef(source);
    return ref ? buildSentPhotoLink(organizationId, ref) : null;
  }

  /** The photo behind a signed link, stamped (or the original if the logo was turned off since). */
  async servePhoto(token: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const payload = verifySentPhotoToken(token);
    if (!payload) return null;
    // Several people open the same chat: keep the last stamped photos for a few minutes.
    const cacheKey = `${payload.orgId}|${payload.key || payload.url}`;
    const hit = this.served.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.photo;
    const photo = await this.servePhotoUncached(payload);
    if (photo) {
      if (this.served.size >= 40) this.served.delete(this.served.keys().next().value!);
      this.served.set(cacheKey, { at: Date.now(), photo });
    }
    return photo;
  }

  private async servePhotoUncached(
    payload: NonNullable<ReturnType<typeof verifySentPhotoToken>>,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    if (payload.key && !payload.key.startsWith(`outbound/${payload.orgId}/`) && !payload.key.startsWith(`products/${payload.orgId}/`) && !payload.key.startsWith(`inbound/${payload.orgId}/`)) {
      return null;
    }
    const photo = await this.readPhoto({ key: payload.key, url: payload.url });
    if (!photo) return null;
    const cfg = await this.settingsFor(payload.orgId);
    if (!cfg) return photo;
    try {
      return (await this.stamp(photo, cfg)) || photo;
    } catch (err: any) {
      this.logger.warn(`Could not put the logo on a linked photo: ${err?.message || err}`);
      return photo;
    }
  }

  private async stamp(
    photo: { buffer: Buffer; mimeType: string },
    cfg: { watermark: WatermarkSettings; logo: Buffer },
  ) {
    // Still photos only — GIFs/stickers/SVGs go out as they are.
    if (!/^image\/(jpe?g|png|webp)$/i.test(photo.mimeType)) return null;
    const buffer = await applyWatermark(photo.buffer, cfg.logo, cfg.watermark);
    return { buffer, mimeType: photo.mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : photo.mimeType };
  }

  private async readPhoto(source: PhotoSource): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const key = this.storage.ownedStorageKey(source.key, source.url);
    if (key) {
      const obj = await this.storage.readObject(key);
      const buffer = obj?.buffer || (obj?.path ? await fs.readFile(obj.path) : null);
      if (buffer?.length) return { buffer, mimeType: obj!.mimeType };
    }
    if (source.url && /^https?:\/\//i.test(source.url)) {
      const remote = await fetchRemoteMedia(source.url, MAX_PHOTO_BYTES);
      return { buffer: remote.buffer, mimeType: remote.mimeType };
    }
    return null;
  }

  private async readLogo(url: string): Promise<Buffer> {
    const local = /^\/api\/media\/file\/([^/?#]+)/.exec(url);
    if (local) return fs.readFile(join(this.uploadDir, local[1]));
    const dataUrl = /^data:[^;]+;base64,(.*)$/s.exec(url);
    if (dataUrl) return Buffer.from(dataUrl[1], 'base64');
    const photo = await this.readPhoto({ url });
    if (!photo) throw new Error('company logo not readable');
    return photo.buffer;
  }
}
