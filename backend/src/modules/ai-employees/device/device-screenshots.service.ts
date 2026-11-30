import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  browserCommands,
  browserScreenshots,
} from '../../../core/database/schema/browser_hands.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { isOwnerAdminRole } from './device-access.service.js';
import { sha256hex } from './device-crypto.util.js';
import {
  SCREENSHOT_MAX_BYTES,
  SCREENSHOT_TTL_DAYS,
  SCREENSHOT_URL_TTL_S,
} from './device.constants.js';

/** browser/<org>/<yyyy>/<mm>/<dd>/<screenshotId>.jpg (UTC date). */
export function screenshotKey(organizationId: string, screenshotId: string, at = new Date()): string {
  const y = at.getUTCFullYear();
  const m = String(at.getUTCMonth() + 1).padStart(2, '0');
  const d = String(at.getUTCDate()).padStart(2, '0');
  return `browser/${organizationId}/${y}/${m}/${d}/${screenshotId}.jpg`;
}

/** JPEG starts with FF D8 FF. */
export const isJpeg = (buf: Buffer) => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

/** Checks an upload before it is stored: at most 600 KB, a JPEG, and the sha256 the extension sent. */
export function checkUpload(buf: unknown, claimedSha256: string): { ok: true; sha256: string } | { ok: false; error: string } {
  if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, error: 'empty' };
  if (buf.length > SCREENSHOT_MAX_BYTES) return { ok: false, error: 'too_large' };
  if (!isJpeg(buf)) return { ok: false, error: 'not_jpeg' };
  const sha = sha256hex(buf);
  if (!/^[0-9a-f]{64}$/.test(String(claimedSha256 || '').toLowerCase()) || sha !== claimedSha256.toLowerCase())
    return { ok: false, error: 'sha_mismatch' };
  return { ok: true, sha256: sha };
}

/** Who may see a screenshot: the person whose browser took it, or an org owner / admin. */
export function mayViewScreenshot(
  row: { organizationId: string; userId: string },
  viewer: { organizationId: string; userId: string; role: string },
): boolean {
  if (row.organizationId !== viewer.organizationId) return false;
  return row.userId === viewer.userId || isOwnerAdminRole(viewer.role);
}

/**
 * Step screenshots (WS8 plan W5): blurred by the extension before upload, kept 30 days in R2. The
 * journal keeps only the key and the hash (DeviceChannel.screenshotRef).
 */
@Injectable()
export class DeviceScreenshotsService {
  private readonly logger = new Logger(DeviceScreenshotsService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async upload(
    device: { id: string; organizationId: string; userId: string },
    body: unknown,
    meta: { idemKey?: string; sha256?: string; blurred?: string | number; width?: unknown; height?: unknown; origin?: unknown },
  ): Promise<{ screenshotId: string }> {
    if (!this.storage) throw new BadRequestException({ error: 'storage_unavailable' });
    const check = checkUpload(body, String(meta.sha256 ?? ''));
    if (!check.ok) throw new BadRequestException({ error: check.error });
    const buf = body as Buffer;
    const now = new Date();
    const [row] = await this.db
      .insert(browserScreenshots)
      .values({
        organizationId: device.organizationId,
        userId: device.userId,
        deviceId: device.id,
        commandIdemKey: meta.idemKey ? String(meta.idemKey).slice(0, 200) : null,
        r2Key: 'pending',
        sha256: check.sha256,
        bytes: buf.length,
        width: smallInt(meta.width),
        height: smallInt(meta.height),
        blurredFields: Math.max(0, Math.min(999, Number(meta.blurred) || 0)),
        origin: typeof meta.origin === 'string' ? meta.origin.slice(0, 300) : null,
        createdAt: now,
        expiresAt: new Date(now.getTime() + SCREENSHOT_TTL_DAYS * 86_400_000),
      })
      .returning({ id: browserScreenshots.id });
    const key = screenshotKey(device.organizationId, row.id, now);
    try {
      await this.storage.uploadBuffer(key, buf, 'image/jpeg');
    } catch (err) {
      await this.db.delete(browserScreenshots).where(eq(browserScreenshots.id, row.id));
      this.logger.warn(`screenshot upload failed: ${String(err)}`);
      throw new BadRequestException({ error: 'upload_failed' });
    }
    await this.db.update(browserScreenshots).set({ r2Key: key }).where(eq(browserScreenshots.id, row.id));
    return { screenshotId: row.id };
  }

  async get(screenshotId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(String(screenshotId || ''))) return null;
    const [row] = await this.db.select().from(browserScreenshots).where(eq(browserScreenshots.id, screenshotId)).limit(1);
    return row ?? null;
  }

  /** A 10-minute link for the row's owner or an org owner / admin; null on local disk storage. */
  async signedUrl(
    screenshotId: string,
    viewer: { organizationId: string; userId: string; role: string },
  ): Promise<{ url: string | null; expiresInSeconds: number; blurredFields: number; origin: string | null }> {
    const row = await this.get(screenshotId);
    if (!row || row.deletedAt || row.r2Key === 'pending') throw new NotFoundException('That screenshot was not found.');
    if (!mayViewScreenshot(row, viewer)) throw new ForbiddenException('You cannot see this screenshot.');
    const url =
      (await this.storage?.signedDownloadUrl(row.r2Key, {
        fileName: `${row.id}.jpg`,
        contentType: 'image/jpeg',
        expiresInSeconds: SCREENSHOT_URL_TTL_S,
      })) ?? null;
    return { url, expiresInSeconds: SCREENSHOT_URL_TTL_S, blurredFields: row.blurredFields, origin: row.origin };
  }

  /** The image bytes (local storage fallback for the web page), same access rule. */
  async read(screenshotId: string, viewer: { organizationId: string; userId: string; role: string }) {
    const row = await this.get(screenshotId);
    if (!row || row.deletedAt || row.r2Key === 'pending') throw new NotFoundException('That screenshot was not found.');
    if (!mayViewScreenshot(row, viewer)) throw new ForbiddenException('You cannot see this screenshot.');
    return this.storage?.readObject(row.r2Key) ?? null;
  }

  /** Daily retention: rows past expires_at lose their file and get deleted_at. */
  async retention(now = new Date(), limit = 500): Promise<number> {
    const due = await this.db
      .select({ id: browserScreenshots.id, key: browserScreenshots.r2Key })
      .from(browserScreenshots)
      .where(and(isNull(browserScreenshots.deletedAt), lt(browserScreenshots.expiresAt, now)))
      .limit(limit);
    return this.deleteRows(due);
  }

  /**
   * Erasure (WS4 R9): every screenshot of an org (or of one member) is deleted, and the args / results
   * of their browser commands are nulled.
   */
  async eraseFor(input: { organizationId: string; userId?: string | null }): Promise<{ screenshots: number; commands: number }> {
    const rows = await this.db
      .select({ id: browserScreenshots.id, key: browserScreenshots.r2Key })
      .from(browserScreenshots)
      .where(
        and(
          eq(browserScreenshots.organizationId, input.organizationId),
          isNull(browserScreenshots.deletedAt),
          ...(input.userId ? [eq(browserScreenshots.userId, input.userId)] : []),
        ),
      )
      .limit(10_000);
    const screenshots = await this.deleteRows(rows);
    const cmds = await this.db
      .update(browserCommands)
      .set({ args: {}, result: null, message: null, target: sql`jsonb_build_object('origin', ${browserCommands.target}->>'origin')` as never })
      .where(
        and(
          eq(browserCommands.organizationId, input.organizationId),
          ...(input.userId ? [eq(browserCommands.userId, input.userId)] : []),
        ),
      )
      .returning({ id: browserCommands.id });
    return { screenshots, commands: cmds.length };
  }

  private async deleteRows(rows: Array<{ id: string; key: string }>): Promise<number> {
    const done: string[] = [];
    for (const r of rows) {
      try {
        if (r.key && r.key !== 'pending') await this.storage?.delete(r.key);
        done.push(r.id);
      } catch (err) {
        this.logger.warn(`screenshot delete failed (${r.id}): ${String(err)}`);
      }
    }
    if (done.length)
      await this.db.update(browserScreenshots).set({ deletedAt: new Date() }).where(inArray(browserScreenshots.id, done));
    return done.length;
  }
}

function smallInt(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < 32_000 ? Math.round(n) : null;
}
