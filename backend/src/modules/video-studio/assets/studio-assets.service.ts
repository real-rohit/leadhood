import { BadRequestException, Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { safeHttpsUrl } from '../providers/video-provider.util.js';
import { probeMedia } from '../render/ffmpeg-runner.js';
import { runFfmpegCapture } from '../references/studio-reference-stats.util.js';
import { imageMimeOf } from '../skills/studio-skill-zip.util.js';
import {
  STUDIO_OPS,
  studioAiDryRun,
  type StudioExtraAssetInfo,
  type StudioScript,
  type StudioScriptSource,
} from '../studio.types.js';
import {
  ASSET_PHOTO_MAX_BYTES,
  ASSET_PLACE_SCHEMA,
  ASSET_VIDEO_MAX_BYTES,
  applyPlacements,
  assetPlacePrompt,
  cleanPlacements,
  evenPlacements,
  type AssetPlacement,
  videoMimeOf,
} from './studio-assets.util.js';

const EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
/** Long side of the pictures Claude sees (enough to read an app screen). */
const PLACE_IMAGE_PX = 1280;

export interface PreparedAsset {
  mime: string;
  ext: string;
  info: StudioExtraAssetInfo;
}

/**
 * The person's own pictures and clips for a video (brief "extra assets"): checks a file, reads
 * its size / length, fetches one from a safe https link, and asks Claude (who sees the pictures)
 * which script line each one explains, which part to show large and where to click.
 * Storage of the source keys stays in VideoStudioService (it owns the project rows).
 */
@Injectable()
export class StudioAssetsService {
  private readonly logger = new Logger(StudioAssetsService.name);

  constructor(
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  /** Type, size limits and the file's size / length. Throws a readable error for anything else. */
  async prepare(buf: Buffer, fileName?: string | null): Promise<PreparedAsset> {
    if (!buf?.length) throw new BadRequestException('Send the picture or video file.');
    const mime = videoMimeOf(buf) ?? imageMimeOf(buf);
    if (!mime || !EXT[mime]) throw new BadRequestException('Add a PNG, JPG or WebP picture, or an MP4, MOV or WebM video.');
    const video = mime.startsWith('video/');
    if (!video && buf.length > ASSET_PHOTO_MAX_BYTES) throw new BadRequestException('The picture is larger than 15 MB.');
    if (video && buf.length > ASSET_VIDEO_MAX_BYTES) throw new BadRequestException('The video is larger than 140 MB.');
    const dir = await mkdtemp(join(tmpdir(), 'studio-asset-'));
    try {
      const file = join(dir, `in.${EXT[mime]}`);
      await writeFile(file, buf);
      const probe = await probeMedia(file).catch(() => null);
      if (video && !probe?.hasVideo) throw new BadRequestException('That video could not be read.');
      return {
        mime,
        ext: EXT[mime],
        info: {
          kind: video ? 'video' : 'image',
          fileName: String(fileName ?? '').replace(/[^\w .()-]/g, '').trim().slice(0, 120) || null,
          width: probe?.width || null,
          height: probe?.height || null,
          durationSec: video && probe?.durationMs ? Math.round(probe.durationMs / 100) / 10 : null,
        },
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** A picture or video from a public https link (no page links), at most 140 MB. */
  async download(link: string): Promise<{ buf: Buffer; fileName: string | null }> {
    let url = safeHttpsUrl(String(link ?? '').trim());
    if (!url) throw new BadRequestException('Give a public https link to the picture or video file.');
    if (/(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com)$/i.test(url.hostname))
      throw new BadRequestException('Page links (YouTube, Instagram, TikTok, Facebook) are not downloaded. Save the file and upload it.');
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(90_000) });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        const next = safeHttpsUrl(new URL(loc, url).toString());
        if (!next) throw new BadRequestException('The link redirects somewhere we do not download from.');
        url = next;
        continue;
      }
      break;
    }
    if (!res || !res.ok || !res.body) throw new BadRequestException('The file could not be downloaded from that link.');
    const type = String(res.headers.get('content-type') ?? '').toLowerCase();
    if (!/^(video\/|image\/(png|jpeg|webp)|application\/octet-stream|binary\/octet-stream)/.test(type))
      throw new BadRequestException('That link is not a picture or video file.');
    const max = ASSET_VIDEO_MAX_BYTES;
    if (Number(res.headers.get('content-length')) > max) throw new BadRequestException('The file is larger than 140 MB.');
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel().catch(() => undefined);
        throw new BadRequestException('The file is larger than 140 MB.');
      }
      chunks.push(Buffer.from(value));
    }
    const last = decodeURIComponent(url.pathname.split('/').pop() || '');
    return { buf: Buffer.concat(chunks), fileName: last || null };
  }

  async store(key: string, buf: Buffer, mime: string): Promise<void> {
    await this.storage.uploadBuffer(key, buf, mime);
  }

  async removeFile(key: string): Promise<void> {
    await this.storage.delete(key).catch(() => undefined);
  }

  /**
   * The script with the own files placed on its lines. Claude sees each picture (a clip as one
   * frame) and picks the line, the part to show and a click point; without it (dry run, no
   * Claude, an error) the files go over the body lines in order, shown whole.
   */
  async place(orgId: string, script: StudioScript, source: StudioScriptSource): Promise<StudioScript> {
    const keys = (source.extraAssetKeys ?? []).filter((k) => typeof k === 'string');
    const info = source.extraAssetInfo ?? {};
    if (!keys.length || !script?.lines?.length) return script;
    let placements: AssetPlacement[] | null = null;
    if (!studioAiDryRun()) {
      try {
        placements = await this.askAi(orgId, script, keys, info);
      } catch (err) {
        this.logger.warn(`Studio own files for org ${orgId}: AI placement failed, placing in order: ${(err as Error)?.message}`);
      }
    }
    if (!placements?.length) placements = evenPlacements(script, keys);
    return applyPlacements(script, placements, info);
  }

  private async askAi(
    orgId: string,
    script: StudioScript,
    keys: string[],
    info: Record<string, StudioExtraAssetInfo>,
  ): Promise<AssetPlacement[]> {
    const dir = await mkdtemp(join(tmpdir(), 'studio-place-'));
    try {
      const refs: Record<string, string> = {};
      const images: Array<{ mimeType: string; base64: string }> = [];
      const assets: Parameters<typeof assetPlacePrompt>[0]['assets'] = [];
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const ref = `A${i + 1}`;
        const meta = info[key] ?? { kind: /\.(mp4|mov|webm)$/i.test(key) ? 'video' : 'image' };
        refs[ref] = key;
        assets.push({ ref, kind: meta.kind, note: meta.note, width: meta.width, height: meta.height });
        const frame = await this.previewFrame(key, meta, join(dir, `a${i}`));
        // Claude reads the pictures in label order; a file that cannot be read is described only.
        if (frame) images.push(frame);
        else assets[assets.length - 1].note = `${meta.note ?? ''} (picture not available)`.trim();
      }
      const { system, prompt } = assetPlacePrompt({
        lines: script.lines.map((l) => ({ id: l.id, text: l.text, role: l.role })),
        assets,
        language: script.language,
      });
      const { data } = await this.ai.generateStructuredWithImages<unknown>(
        orgId,
        STUDIO_OPS.assetPlace,
        prompt,
        images,
        ASSET_PLACE_SCHEMA as unknown as Record<string, unknown>,
        system,
      );
      return cleanPlacements(data, script.lines.map((l) => l.id), refs);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** One JPEG (long side 1280 px) of a picture, or of a clip's frame at 1 s. */
  private async previewFrame(
    key: string,
    meta: Pick<StudioExtraAssetInfo, 'kind' | 'durationSec'>,
    base: string,
  ): Promise<{ mimeType: string; base64: string } | null> {
    try {
      const src = `${base}-src`;
      if (!(await this.storage.downloadToFile(key, src))) return null;
      const out = `${base}.jpg`;
      const at = meta.kind === 'video' ? Math.min(1, Math.max(0, (meta.durationSec ?? 2) / 2)) : 0;
      await runFfmpegCapture(
        [
          '-hide_banner',
          ...(meta.kind === 'video' ? ['-ss', String(at)] : []),
          '-i', src,
          '-frames:v', '1',
          '-vf', `scale='if(gt(iw,ih),min(${PLACE_IMAGE_PX},iw),-2)':'if(gt(iw,ih),-2,min(${PLACE_IMAGE_PX},ih))'`,
          '-q:v', '4',
          '-y', out,
        ],
        30_000,
      );
      return { mimeType: 'image/jpeg', base64: (await readFile(out)).toString('base64') };
    } catch {
      return null;
    }
  }

  newId(): string {
    return randomUUID();
  }
}
