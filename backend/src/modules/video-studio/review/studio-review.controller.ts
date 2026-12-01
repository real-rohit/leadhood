import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import type { StudioActor } from '../video-studio.service.js';
import { MAX_REVISION_OPS } from './studio-revision.util.js';
import { StudioReviewService } from './studio-review.service.js';

class CommentDto {
  @IsString() @MinLength(1) @MaxLength(4000) body!: string;
  @Type(() => Number) @IsNumber() @Min(0) @Max(24 * 3600 * 1000) @IsOptional() startMs?: number;
  @Type(() => Number) @IsNumber() @Min(0) @Max(24 * 3600 * 1000) @IsOptional() endMs?: number;
  @Type(() => Number) @IsNumber() @Min(0) @Max(1) @IsOptional() x?: number;
  @Type(() => Number) @IsNumber() @Min(0) @Max(1) @IsOptional() y?: number;
  @IsIn(['aroll', 'broll', 'captions', 'overlays', 'voice', 'music']) @IsOptional() track?: string;
  @IsString() @MaxLength(60) @IsOptional() clipId?: string;
  @IsUUID() @IsOptional() parentId?: string;
}

class CommentPatchDto {
  @IsString() @MinLength(1) @MaxLength(4000) @IsOptional() body?: string;
  @IsIn(['open', 'resolved']) @IsOptional() status?: 'open' | 'resolved';
}

class PlanDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) @IsOptional() commentIds?: string[];
  /** Changes to price and check instead of the comments (QA "fix all"). */
  @IsArray() @ArrayMaxSize(MAX_REVISION_OPS) @IsOptional() ops?: unknown[];
}

class ApplyDto {
  /** Ops from the plan (StudioRevisionOp); each is checked again on the server. */
  @IsArray() @ArrayMaxSize(MAX_REVISION_OPS) ops!: unknown[];
  @Type(() => Number) @IsNumber() @Min(0) @IsOptional() confirmCostUsd?: number;
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) @IsOptional() commentIds?: string[];
  @IsString() @MaxLength(500) @IsOptional() note?: string;
}

class VersionDto {
  @IsString() @MaxLength(500) @IsOptional() note?: string;
}

/**
 * Review loop routes (docs/video-studio/skills-references-review.md §4): comments, apply comments
 * (plan = dry run, apply = confirmed), versions, QA and the critic. Same guards as the rest of the
 * studio; every call checks that the studio is on for the org.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioReviewController {
  constructor(private readonly review: StudioReviewService) {}

  // ---------------------------------------------------------------- comments

  @Get('projects/:id/comments')
  listComments(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.review.listComments(orgId, id);
  }

  @Post('projects/:id/comments')
  addComment(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CommentDto,
  ) {
    return this.review.addComment(orgId, actor(userId, role), id, body);
  }

  @Patch('comments/:commentId')
  updateComment(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() body: CommentPatchDto,
  ) {
    return this.review.updateComment(orgId, actor(userId, role), commentId, body);
  }

  @Delete('comments/:commentId')
  deleteComment(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    return this.review.deleteComment(orgId, actor(userId, role), commentId);
  }

  // ---------------------------------------------------------------- apply comments

  @Post('projects/:id/revisions/plan')
  @HttpCode(HttpStatus.OK)
  plan(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PlanDto,
  ) {
    return this.review.planRevision(orgId, actor(userId, role), id, { commentIds: body?.commentIds, ops: body?.ops });
  }

  @Post('projects/:id/revisions/apply')
  @HttpCode(HttpStatus.OK)
  apply(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApplyDto,
  ) {
    return this.review.applyRevision(orgId, actor(userId, role), id, body);
  }

  // ---------------------------------------------------------------- versions

  @Get('projects/:id/versions')
  listVersions(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.review.listVersions(orgId, id);
  }

  @Post('projects/:id/versions')
  createVersion(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VersionDto,
  ) {
    return this.review.createVersion(orgId, actor(userId, role), id, body?.note);
  }

  @Get('projects/:id/versions/compare')
  compare(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('a') a: string,
    @Query('b') b: string,
  ) {
    return this.review.compareVersions(orgId, id, Number(a), Number(b));
  }

  @Post('versions/:versionId/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    return this.review.restoreVersion(orgId, actor(userId, role), versionId);
  }

  @Post('versions/:versionId/approve')
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    return this.review.approveVersion(orgId, actor(userId, role), versionId);
  }

  // ---------------------------------------------------------------- QA + critic

  @Post('projects/:id/qa')
  @HttpCode(HttpStatus.OK)
  qa(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.review.runQa(orgId, actor(userId, role), id);
  }

  @Post('projects/:id/critic')
  @HttpCode(HttpStatus.OK)
  critic(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.review.critic(orgId, actor(userId, role), id);
  }
}

function actor(userId: string | undefined, role: string | undefined): StudioActor {
  return { userId: userId ?? null, role: role ?? null };
}
