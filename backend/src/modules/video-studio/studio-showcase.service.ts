import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  productCategories,
  products,
} from '../../core/database/schema/products.js';
import {
  studioAssets,
  studioProjects,
} from '../../core/database/schema/video_studio.js';
import { resolveProductSharingSettings } from '../products/product-sharing-settings.util.js';
import { firstImage } from '../sites/site-products.util.js';
import {
  GSAP_FILE,
  HyperframesRendererService,
} from '../videos/hyperframes-renderer.service.js';
import { VideoRendererService } from '../videos/video-renderer.service.js';
import { VideosService } from '../videos/videos.service.js';
import { STUDIO_ASPECT_SIZE, type StudioAspect } from './studio.types.js';
import { assertVideoStudioEnabled } from './video-studio-flags.js';
import {
  buildShowcaseComposition,
  showcasePrice,
  showcasePriceAllowed,
  showcaseSeconds,
  showcaseSpecs,
} from './studio-showcase.util.js';

/** The photo is drawn at most 12% larger than the frame; more pixels only slow the render. */
const PHOTO_MAX_SIDE = 2400;

export interface StudioShowcaseResult {
  storageKey: string;
  durationSec: number;
}

/**
 * Renders a product showcase clip (a 3 to 5 second animated product card) for a `showcase`
 * B-roll asset with HyperFrames and saves it under the private `studio/` prefix. No paid call:
 * the photo, the name and the details come from the org's own product, the colours from its brand.
 *
 * Reads the asset row as the B-roll planner left it: `productId`, `sourceUrl` (the photo picked
 * for the slot), `durationSec` (clip length) and `meta.showPrice` / `meta.textPosition`.
 */
@Injectable()
export class StudioShowcaseService {
  private readonly logger = new Logger(StudioShowcaseService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly videos: VideosService,
    private readonly renderer: VideoRendererService,
    private readonly hyperframes: HyperframesRendererService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async render(orgId: string, assetId: string): Promise<StudioShowcaseResult> {
    const [row] = await this.db
      .select({ asset: studioAssets, aspect: studioProjects.aspect })
      .from(studioAssets)
      .innerJoin(studioProjects, eq(studioProjects.id, studioAssets.projectId))
      .where(
        and(
          eq(studioAssets.id, assetId),
          eq(studioAssets.organizationId, orgId),
          eq(studioProjects.organizationId, orgId),
          isNull(studioProjects.deletedAt),
        ),
      );
    if (!row) throw new NotFoundException('This B-roll clip was not found.');
    const { asset } = row;
    if (asset.kind !== 'showcase')
      throw new BadRequestException(
        'This B-roll clip is not a product showcase.',
      );

    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId));
    const orgSettings = (org?.settings ?? {}) as Record<string, unknown>;
    assertVideoStudioEnabled(orgSettings);

    try {
      const result = await this.renderAsset(
        orgId,
        asset,
        row.aspect as StudioAspect,
        orgSettings,
      );
      const meta = (asset.meta ?? {}) as Record<string, unknown>;
      await this.db
        .update(studioAssets)
        .set({
          status: 'ready',
          storageKey: result.storageKey,
          durationSec: String(result.durationSec),
          error: null,
          meta: {
            ...meta,
            showcase: {
              width: result.width,
              height: result.height,
              photo: result.photo,
              priceShown: result.priceShown,
              renderedAt: new Date().toISOString(),
            },
          },
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(studioAssets.id, asset.id),
            eq(studioAssets.organizationId, orgId),
          ),
        );
      return {
        storageKey: result.storageKey,
        durationSec: result.durationSec,
      };
    } catch (err) {
      const message =
        (err as Error).message || 'The showcase clip could not be made.';
      await this.db
        .update(studioAssets)
        .set({
          status: 'failed',
          error: message.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(studioAssets.id, asset.id),
            eq(studioAssets.organizationId, orgId),
          ),
        )
        .catch(() => undefined);
      throw err;
    }
  }

  private async renderAsset(
    orgId: string,
    asset: typeof studioAssets.$inferSelect,
    aspect: StudioAspect,
    orgSettings: Record<string, unknown>,
  ): Promise<
    StudioShowcaseResult & {
      width: number;
      height: number;
      photo: boolean;
      priceShown: boolean;
    }
  > {
    if (!asset.productId)
      throw new BadRequestException(
        'A product showcase needs a product. Pick a product for this B-roll slot.',
      );
    const [product] = await this.db
      .select({
        name: products.name,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        pricingType: products.pricingType,
        images: products.images,
        metadata: products.metadata,
        category: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(
        and(
          eq(products.id, asset.productId),
          eq(products.organizationId, orgId),
          isNull(products.deletedAt),
        ),
      );
    if (!product)
      throw new BadRequestException(
        'The product of this showcase clip was not found. Pick another product.',
      );

    const size = STUDIO_ASPECT_SIZE[aspect] ?? STUDIO_ASPECT_SIZE['9:16'];
    const seconds = showcaseSeconds(asset.durationSec);
    const meta = (asset.meta ?? {}) as Record<string, unknown>;
    const price = showcasePrice(
      product,
      showcasePriceAllowed(
        meta,
        resolveProductSharingSettings(orgSettings.productSharing),
      ),
    );
    const brand = await this.videos.brand(orgId);
    const photoUrl = asset.sourceUrl || firstImage(product.images);

    const dir = await this.renderer.workDir();
    try {
      const projectDir = join(dir, 'project');
      await mkdir(projectDir, { recursive: true });
      const image = photoUrl
        ? await this.localPhoto(this.mediaUrl(photoUrl), projectDir, size)
        : undefined;
      const html = buildShowcaseComposition({
        product: {
          name: product.name,
          category: product.category,
          image,
          specs: showcaseSpecs(product.metadata),
          price,
        },
        brand: { primary: brand.primary, accent: brand.accent },
        width: size.width,
        height: size.height,
        seconds,
        textPosition: meta.textPosition === 'bottom' ? 'bottom' : 'top',
        gsap: { src: GSAP_FILE },
      });
      await this.hyperframes.writeProject(projectDir, html);
      const out = join(dir, 'showcase.mp4');
      const rendered = await this.hyperframes.render(
        projectDir,
        out,
        undefined,
        'mp4',
      );
      // One key per asset: a remake replaces the file instead of leaving the old one behind.
      const storageKey = this.storage.buildObjectKey(
        'studio',
        orgId,
        asset.projectId,
        `showcase-${asset.id}.mp4`,
      );
      await this.storage.uploadFile(storageKey, rendered.file, 'video/mp4');
      this.logger.log(
        `Studio showcase for asset ${asset.id}: ${seconds}s, ${Math.round(rendered.bytes / 1024)} KB${image ? '' : ', no photo'}`,
      );
      return {
        storageKey,
        durationSec: seconds,
        width: size.width,
        height: size.height,
        photo: Boolean(image),
        priceShown: Boolean(price),
      };
    } finally {
      await this.renderer.cleanup(dir);
    }
  }

  /** Product photos are saved as keys or links; the page needs a link to fetch. */
  private mediaUrl(value: string): string {
    return /^(https?:|data:)/i.test(value)
      ? value
      : this.storage.getPublicUrl(value);
  }

  /**
   * The photo as a file next to index.html (the page never loads from the network), scaled down
   * when it is far larger than the frame. A photo that cannot be fetched gives a brand-colour
   * card instead of a failed clip.
   */
  private async localPhoto(
    url: string,
    projectDir: string,
    size: { width: number; height: number },
  ): Promise<string | undefined> {
    const file = await this.renderer.downloadImage(
      url,
      projectDir,
      'photo-src',
    );
    if (!file) return undefined;
    try {
      const info = await sharp(file).metadata();
      // The photo covers the frame, so its SHORT side must stay at least this large.
      const shortest = Math.min(info.width ?? 0, info.height ?? 0);
      const limit = Math.min(
        PHOTO_MAX_SIDE,
        Math.round(Math.max(size.width, size.height) * 1.25),
      );
      if (shortest > limit) {
        const small = join(projectDir, 'photo.jpg');
        await sharp(file)
          .rotate()
          .resize({
            width: limit,
            height: limit,
            fit: 'outside',
            withoutEnlargement: true,
          })
          .jpeg({ quality: 88 })
          .toFile(small);
        return basename(small);
      }
    } catch (err) {
      this.logger.warn(
        `Studio showcase photo kept at full size: ${(err as Error).message}`,
      );
    }
    return basename(file);
  }
}
