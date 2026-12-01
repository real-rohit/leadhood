import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  type MobileAppRelease,
  PlatformSettingsService,
} from '../../core/database/platform-settings.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { MobileAppUpdatePushService } from './mobile-app-update-push.service.js';

type ReleaseMeta = {
  buildNumber: number;
  versionName?: string;
  notes?: string;
};
type UploadTicket = ReleaseMeta & { uid: string; exp: number };
type ShareTicket = { uid: string; exp: number };
type Purpose = 'upload' | 'share';

const TICKET_TTL_MS = 30 * 60 * 1000;
/** A link someone can forward to a new member who has not installed the app. */
const SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Publishing the APK offered as the in-app update. Used by the Super Admin
 * page (base64 JSON) and by MCP (one-time upload link + raw PUT, because a
 * 78 MB APK cannot travel inside a tool call).
 */
@Injectable()
export class MobileAppReleaseService {
  constructor(
    private readonly platformSettings: PlatformSettingsService,
    private readonly storage: StorageService,
    private readonly updatePush: MobileAppUpdatePushService,
  ) {}

  async publish(
    buffer: Buffer,
    meta: ReleaseMeta,
    userId: string,
  ): Promise<MobileAppRelease> {
    // An APK is a zip: "PK\x03\x04".
    if (buffer.length < 1024 * 1024 || buffer.readUInt32LE(0) !== 0x04034b50) {
      throw new BadRequestException('This is not an APK file');
    }
    const buildNumber = Math.floor(Number(meta.buildNumber));
    if (!(buildNumber > 0))
      throw new BadRequestException('buildNumber is required');
    const current = await this.platformSettings.getMobileAppRelease();
    if (current && buildNumber < current.buildNumber) {
      throw new BadRequestException(
        `Build ${buildNumber} is older than the published build ${current.buildNumber}`,
      );
    }
    const key = `mobile-releases/ventaiq-${buildNumber}-${Date.now()}.apk`;
    await this.storage.uploadBuffer(
      key,
      buffer,
      'application/vnd.android.package-archive',
    );
    const release = await this.platformSettings.setMobileAppRelease(
      {
        buildNumber,
        versionName: (meta.versionName || '').trim().slice(0, 40),
        storageKey: key,
        sizeBytes: buffer.length,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        notes: (meta.notes || '').trim().slice(0, 1000),
        uploadedAt: new Date().toISOString(),
      },
      userId,
    );
    if (current && current.storageKey !== key) {
      await this.storage.delete(current.storageKey).catch(() => undefined);
    }
    // A newer build: tell every Android phone (in the background; publishing never waits on it).
    if (!current || buildNumber > current.buildNumber) {
      void this.updatePush.notifyPhones(buildNumber).catch(() => undefined);
    }
    return release;
  }

  /** Super admins only: a 30-minute link that accepts one raw APK PUT. */
  async createUploadLink(userId: string, meta: ReleaseMeta) {
    await this.platformSettings.requireSuperAdmin(userId);
    const buildNumber = Math.floor(Number(meta.buildNumber));
    if (!(buildNumber > 0))
      throw new BadRequestException('buildNumber is required');
    const current = await this.platformSettings.getMobileAppRelease();
    if (current && buildNumber < current.buildNumber) {
      throw new BadRequestException(
        `Build ${buildNumber} is older than the published build ${current.buildNumber}`,
      );
    }
    const ticket: UploadTicket = {
      uid: userId,
      buildNumber,
      versionName: meta.versionName,
      notes: meta.notes,
      exp: Date.now() + TICKET_TTL_MS,
    };
    const token = this.sign(ticket, 'upload');
    const uploadUrl = `${this.apiBase()}/mobile-app/release-upload?token=${encodeURIComponent(token)}`;
    return {
      uploadUrl,
      method: 'PUT',
      contentType: 'application/vnd.android.package-archive',
      expiresAt: new Date(ticket.exp).toISOString(),
      buildNumber,
      curl: `curl -fS -X PUT -H 'Content-Type: application/vnd.android.package-archive' --data-binary @Leadhood.apk '${uploadUrl}'`,
    };
  }

  /**
   * Any signed-in member: a 7-day link that downloads the newest APK without
   * signing in, to send to someone who does not have the app yet. It always
   * serves the build published at download time.
   */
  async createShareLink(userId: string) {
    const release = await this.platformSettings.getMobileAppRelease();
    if (!release) throw new BadRequestException('No app build published yet');
    const ticket: ShareTicket = { uid: userId, exp: Date.now() + SHARE_TTL_MS };
    const token = this.sign(ticket, 'share');
    return {
      url: `${this.apiBase()}/mobile-app/apk?token=${encodeURIComponent(token)}`,
      expiresAt: new Date(ticket.exp).toISOString(),
      buildNumber: release.buildNumber,
      versionName: release.versionName,
      sizeBytes: release.sizeBytes,
    };
  }

  /** Throws when the share link is forged or expired. */
  verifyShareLink(token: string): void {
    this.verify<ShareTicket>(token, 'share');
  }

  async publishFromLink(
    token: string,
    buffer: Buffer,
  ): Promise<MobileAppRelease> {
    const ticket = this.verify<UploadTicket>(token, 'upload');
    await this.platformSettings.requireSuperAdmin(ticket.uid);
    return this.publish(buffer, ticket, ticket.uid);
  }

  private apiBase(): string {
    const base = (
      process.env.API_PUBLIC_URL ||
      process.env.BACKEND_URL ||
      'http://localhost:4000'
    ).replace(/\/+$/, '');
    return base.endsWith('/api') ? base : `${base}/api`;
  }

  /** Upload and share links use different keys: one can never pass as the other. */
  private secret(purpose: Purpose): string {
    const s = process.env.JWT_SECRET;
    if (!s) throw new Error('JWT_SECRET is not set');
    return `apk-${purpose}:${s}`;
  }

  private sign(ticket: UploadTicket | ShareTicket, purpose: Purpose): string {
    const body = Buffer.from(JSON.stringify(ticket)).toString('base64url');
    const mac = createHmac('sha256', this.secret(purpose))
      .update(body)
      .digest('base64url');
    return `${body}.${mac}`;
  }

  private verify<T extends { exp: number }>(token: string, purpose: Purpose): T {
    const [body, mac] = (token || '').split('.');
    if (!body || !mac) throw new UnauthorizedException('Invalid link');
    // Compare the exact text: base64 tail bits mean two strings can decode alike.
    const expected = Buffer.from(
      createHmac('sha256', this.secret(purpose)).update(body).digest('base64url'),
    );
    const given = Buffer.from(mac);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UnauthorizedException('Invalid link');
    }
    let ticket: T;
    try {
      ticket = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      throw new UnauthorizedException('Invalid link');
    }
    if (!(ticket.exp > Date.now()))
      throw new UnauthorizedException('This link has expired — ask for a new one');
    return ticket;
  }
}
