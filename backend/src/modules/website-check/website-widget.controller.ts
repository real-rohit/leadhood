import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { WebsiteWidgetService } from './website-widget.service.js';

export class WidgetSettingsDto {
  @IsString()
  @MaxLength(500)
  @IsOptional()
  siteUrl?: string | null;

  @IsBoolean()
  @IsOptional()
  buttonEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  formEnabled?: boolean;

  @IsIn(['right', 'left'])
  @IsOptional()
  position?: 'right' | 'left';

  @IsString()
  @MaxLength(40)
  @IsOptional()
  buttonText?: string | null;

  @IsIn(['english', 'hindi'])
  @IsOptional()
  language?: 'english' | 'hindi';

  @IsBoolean()
  @IsOptional()
  watchEnabled?: boolean;
}

export class WidgetEnquiryDto {
  @IsString() @MaxLength(120) name!: string;
  @IsString() @MaxLength(30) phone!: string;
  @IsString() @IsOptional() @MaxLength(2000) message?: string;
  @IsString() @IsOptional() @MaxLength(1000) page?: string;
  /** Honeypot — hidden in the form; bots fill it. */
  @IsString() @IsOptional() @MaxLength(200) website?: string;
  @IsNumber() @IsOptional() elapsedMs?: number;
  @IsBoolean() @IsOptional() preview?: boolean;
}

/** G7.5: the owner's settings for the script on their website and the weekly re-check. */
@Controller('website-widget')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class WebsiteWidgetController {
  constructor(private readonly widget: WebsiteWidgetService) {}

  @Get()
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.widget.settings(orgId);
  }

  @Put()
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  update(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: WidgetSettingsDto,
  ) {
    return this.widget.update(orgId, dto);
  }
}

/** Visitor IP behind the reverse proxy (first X-Forwarded-For hop), for rate limits only. */
function clientIp(req: FastifyRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.ip || 'unknown';
}

/**
 * Public: the script any website loads, and where its form posts. No login; the key in the
 * address says which business, and enquiries are only taken from that business's website.
 */
@Controller('embed')
export class WebsiteEmbedController {
  constructor(private readonly widget: WebsiteWidgetService) {}

  @Get(':file')
  async script(
    @Param('file') file: string,
    @Query('preview') preview: string | undefined,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const key = /^([A-Za-z0-9_-]{16,40})\.js$/.exec(file)?.[1];
    const referer =
      typeof req.headers.referer === 'string' ? req.headers.referer : null;
    const js = key
      ? await this.widget.script(key, referer, preview === '1')
      : null;
    if (!js) throw new NotFoundException();
    return res
      .header('content-type', 'application/javascript; charset=utf-8')
      .header('cache-control', 'public, max-age=300')
      .header('x-content-type-options', 'nosniff')
      .send(js);
  }

  @Post(':key/enquiry')
  @HttpCode(201)
  enquiry(
    @Param('key') key: string,
    @Body() dto: WidgetEnquiryDto,
    @Req() req: FastifyRequest,
  ) {
    const origin =
      typeof req.headers.origin === 'string' ? req.headers.origin : null;
    return this.widget.enquiry(key, dto, clientIp(req), origin);
  }
}
