import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { AiVisibilityService } from './ai-visibility.service.js';
import { AiPresenceService } from './ai-presence.service.js';

export class AiQuestionDto {
  @IsString() @MaxLength(300) question!: string;
  @IsIn(['owner', 'inbox', 'search', 'suggested'])
  @IsOptional()
  source?: 'owner' | 'inbox' | 'search' | 'suggested';
}

export class SetListingDto {
  @IsString() @IsOptional() @MaxLength(500) url?: string | null;
  @IsIn(['todo', 'listed', 'skip']) @IsOptional() status?:
    'todo' | 'listed' | 'skip';
}

export class AddAiQuestionsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AiQuestionDto)
  questions!: AiQuestionDto[];
}

/** G12.4: the questions a business tracks in AI answers, and what the answers say. */
@Controller('sites/me/ai-answers')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class AiVisibilityController {
  constructor(
    private readonly visibility: AiVisibilityService,
    private readonly presence: AiPresenceService,
  ) {}

  @Get()
  overview(@CurrentUser('organizationId') orgId: string) {
    return this.visibility.overview(orgId);
  }

  @Get('suggestions')
  suggestions(@CurrentUser('organizationId') orgId: string) {
    return this.visibility.suggestions(orgId);
  }

  @Post('questions')
  add(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: AddAiQuestionsDto,
  ) {
    return this.visibility.add(orgId, dto.questions);
  }

  @Delete('questions/:id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.visibility.remove(orgId, id);
  }

  @Post('check')
  check(@CurrentUser('organizationId') orgId: string) {
    return this.visibility.checkNow(orgId);
  }

  /** G12.6: the business on the sites AI answers read, and whether the details match. */
  @Get('listings')
  listings(@CurrentUser('organizationId') orgId: string) {
    return this.presence.overview(orgId);
  }

  @Post('listings/check')
  checkListings(@CurrentUser('organizationId') orgId: string) {
    return this.presence.checkAll(orgId);
  }

  @Put('listings/:site')
  setListing(
    @CurrentUser('organizationId') orgId: string,
    @Param('site') site: string,
    @Body() dto: SetListingDto,
  ) {
    return this.presence.set(orgId, site, dto);
  }
}
