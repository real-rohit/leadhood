import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { createReadStream } from 'node:fs';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { MobileAppReleaseService } from './mobile-app-release.service.js';

/** Streams the newest published APK as a download. */
async function sendLatestApk(
  platformSettings: PlatformSettingsService,
  storage: StorageService,
  res: FastifyReply,
) {
  const r = await platformSettings.getMobileAppRelease();
  const file = r ? await storage.openObject(r.storageKey) : null;
  if (!r || !file) throw new NotFoundException('No app update published');
  res.header('Content-Type', 'application/vnd.android.package-archive');
  res.header(
    'Content-Disposition',
    `attachment; filename="Leadhood-${r.buildNumber}.apk"`,
  );
  res.header('Content-Length', String(file.contentLength ?? r.sizeBytes));
  res.header('Cache-Control', 'private, no-store');
  if (file.stream) return res.send(file.stream);
  if (file.path) return res.send(createReadStream(file.path));
  return res.send(file.buffer);
}

/** In-app update for the Android app: any signed-in user. */
@Controller('mobile-app')
@UseGuards(JwtAuthGuard)
export class MobileAppController {
  constructor(
    private readonly platformSettings: PlatformSettingsService,
    private readonly storage: StorageService,
    private readonly mobileRelease: MobileAppReleaseService,
  ) {}

  @Get('release')
  async release() {
    const r = await this.platformSettings.getMobileAppRelease();
    if (!r) return { release: null };
    return {
      release: {
        buildNumber: r.buildNumber,
        versionName: r.versionName,
        sizeBytes: r.sizeBytes,
        sha256: r.sha256,
        notes: r.notes,
        uploadedAt: r.uploadedAt,
        downloadPath: '/mobile-app/release/download',
      },
    };
  }

  @Get('release/download')
  async download(@Res() res: FastifyReply) {
    return sendLatestApk(this.platformSettings, this.storage, res);
  }

  /** Settings → Android app: a 7-day link to send to a new member. */
  @Get('release/share-link')
  shareLink(@Req() req: { user: { id: string } }) {
    return this.mobileRelease.createShareLink(req.user.id);
  }
}

/**
 * The share link itself: no sign-in (the person has no app yet). The signed
 * 7-day token is the auth; it always serves the newest build.
 */
@Controller('mobile-app/apk')
export class MobileAppShareController {
  constructor(
    private readonly platformSettings: PlatformSettingsService,
    private readonly storage: StorageService,
    private readonly mobileRelease: MobileAppReleaseService,
  ) {}

  @Get()
  async download(@Query('token') token: string, @Res() res: FastifyReply) {
    this.mobileRelease.verifyShareLink(token);
    // Straight from the bucket: the browser gets the file size and progress,
    // and the 80 MB never passes through the API. Streams if it cannot sign.
    const r = await this.platformSettings.getMobileAppRelease();
    const direct = r
      ? await this.storage.signedDownloadUrl(r.storageKey, {
          fileName: `Leadhood-${r.buildNumber}.apk`,
          contentType: 'application/vnd.android.package-archive',
          expiresInSeconds: 60 * 60,
        })
      : null;
    if (direct) {
      res.header('Cache-Control', 'private, no-store');
      return res.redirect(direct, 302);
    }
    return sendLatestApk(this.platformSettings, this.storage, res);
  }
}

/**
 * Raw APK upload through a one-time link from the MCP tool
 * create_mobile_app_release_upload. The signed token is the auth (no JWT).
 */
@Controller('mobile-app/release-upload')
export class MobileAppUploadController {
  constructor(private readonly mobileRelease: MobileAppReleaseService) {}

  @Put()
  async upload(@Query('token') token: string, @Req() req: { body?: unknown }) {
    const body = req.body;
    if (!Buffer.isBuffer(body)) {
      throw new BadRequestException(
        'Send the APK as the raw body with Content-Type application/vnd.android.package-archive',
      );
    }
    const release = await this.mobileRelease.publishFromLink(token, body);
    return {
      release: {
        buildNumber: release.buildNumber,
        versionName: release.versionName,
        sizeBytes: release.sizeBytes,
        sha256: release.sha256,
        notes: release.notes,
        uploadedAt: release.uploadedAt,
      },
    };
  }
}
