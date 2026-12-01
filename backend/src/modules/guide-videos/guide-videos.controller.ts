import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { GuideVideosService } from './guide-videos.service.js';

/** Public list: requests per IP per minute. */
const PUBLIC_PER_MINUTE = 60;

/** "How it works" videos for any signed-in member. */
@Controller('guide-videos')
@UseGuards(JwtAuthGuard)
export class GuideVideosController {
  constructor(private readonly guides: GuideVideosService) {}

  /** Feature keys that have videos on a platform: `?platform=web|app`. */
  @Get('available')
  available(@Query('platform') platform?: string) {
    return this.guides.availableFeatures(platform);
  }

  /** Videos for one feature: `?featureKey=video-studio&platform=web&language=hindi`. */
  @Get()
  list(
    @Query('featureKey') featureKey?: string,
    @Query('platform') platform?: string,
    @Query('language') language?: string,
  ) {
    return this.guides.listForFeature(featureKey, platform, language);
  }
}

/**
 * Public website (no sign-in, e.g. /features/trading-desk "Watch how it works"): titles, chapters
 * and play links only. `?featureKey=trading-today,trading-deal&platform=web&language=hindi`.
 */
@Controller('guide-videos/public')
export class GuideVideosPublicController {
  constructor(
    private readonly guides: GuideVideosService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private async tooMany(ip: string): Promise<boolean> {
    if (!this.redis || !ip) return false;
    try {
      const client = this.redis.getClient();
      const key = `guide-public:rl:${ip}`;
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, 60);
      return n > PUBLIC_PER_MINUTE;
    } catch {
      return false; // Redis down: never block the website
    }
  }

  @Get()
  async list(
    @Ip() ip: string,
    @Query('featureKey') featureKey?: string,
    @Query('platform') platform?: string,
    @Query('language') language?: string,
  ) {
    if (await this.tooMany(ip)) {
      throw new HttpException('Too many requests. Please try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    }
    return this.guides.listPublic(featureKey, platform, language);
  }
}

/** Super Admin: manage guide videos (same as the MCP guide-video tools). */
@Controller('admin/guide-videos')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class GuideVideosAdminController {
  constructor(private readonly guides: GuideVideosService) {}

  @Get()
  listAll(
    @Query('featureKey') featureKey?: string,
    @Query('platform') platform?: string,
    @Query('language') language?: string,
  ) {
    return this.guides.listAll({ featureKey, platform, language });
  }

  /** Body: { kind: video|poster, platform: web|app, contentType, sizeBytes? } → one-hour upload link. */
  @Post('upload-link')
  @HttpCode(200)
  uploadLink(@Req() req: { user: { id: string } }, @Body() body: unknown) {
    return this.guides.createUpload(req.user.id, body);
  }

  @Post()
  create(@Req() req: { user: { id: string } }, @Body() body: unknown) {
    return this.guides.create(req.user.id, body);
  }

  /** Body: { items: [{ id, sortOrder? }] } in the new order. */
  @Post('reorder')
  @HttpCode(200)
  reorder(@Body() body: unknown) {
    return this.guides.reorder(body);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.guides.get(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.guides.update(id, body);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.guides.remove(id);
  }
}

/**
 * Raw file upload through a one-time link from POST admin/guide-videos/upload-link or the MCP
 * tool create_guide_video_upload, used when the bucket link is not available. The signed token
 * is the auth (no JWT). Send Content-Type application/octet-stream.
 */
@Controller('guide-videos/upload')
export class GuideVideosUploadController {
  constructor(private readonly guides: GuideVideosService) {}

  @Put()
  upload(@Query('token') token: string, @Req() req: { body?: unknown }) {
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException(
        'Send the file as the raw body with Content-Type application/octet-stream',
      );
    }
    return this.guides.receiveUpload(token, body);
  }
}
