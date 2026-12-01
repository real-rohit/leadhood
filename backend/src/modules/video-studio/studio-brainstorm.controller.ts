import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import {
  STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS,
  STUDIO_BRAINSTORM_MAX_MESSAGES,
  STUDIO_BRAINSTORM_MAX_PRODUCTS,
} from './studio-brainstorm.util.js';
import { StudioBrainstormService } from './studio-brainstorm.service.js';
import { STUDIO_PROJECT_MODES } from './studio.types.js';
import {
  STUDIO_MAX_TARGET_SECONDS,
  STUDIO_MIN_TARGET_SECONDS,
} from './studio-script.util.js';

const LANGUAGE = /^[A-Za-z]{2,10}([-_][A-Za-z]{2,4})?$/;

class BrainstormMessageDto {
  @IsIn(['user', 'assistant']) role!: 'user' | 'assistant';
  @IsString()
  @MinLength(1)
  @MaxLength(STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS)
  text!: string;
}

class BrainstormDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(STUDIO_BRAINSTORM_MAX_MESSAGES)
  @ValidateNested({ each: true })
  @Type(() => BrainstormMessageDto)
  messages!: BrainstormMessageDto[];

  @IsArray()
  @ArrayMaxSize(STUDIO_BRAINSTORM_MAX_PRODUCTS)
  @IsUUID('all', { each: true })
  @IsOptional()
  productIds?: string[];

  @IsUUID() @IsOptional() offerId?: string;
  @IsIn(STUDIO_PROJECT_MODES) @IsOptional() mode?: string;

  @IsNumber()
  @Min(STUDIO_MIN_TARGET_SECONDS)
  @Max(STUDIO_MAX_TARGET_SECONDS)
  @IsOptional()
  targetSeconds?: number;

  @IsString() @Matches(LANGUAGE) @MaxLength(10) @IsOptional() language?: string;
}

/**
 * "Brainstorm with AI" (docs/video-studio/scripts-wave.md §2). Same guards and permission as
 * VideoStudioController; the service checks the Super Admin studio flag.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioBrainstormController {
  constructor(private readonly brainstorms: StudioBrainstormService) {}

  /** One chat turn: the client sends the whole conversation; nothing is stored. */
  @Post('brainstorm')
  @HttpCode(HttpStatus.OK)
  brainstorm(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: BrainstormDto,
  ) {
    return this.brainstorms.brainstorm(
      orgId,
      { userId: userId ?? null, role: role ?? null },
      dto,
    );
  }
}
