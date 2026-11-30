import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { WhatsappGroupsService } from '../services/whatsapp-groups.service.js';
import { GroupActionService } from '../../block-bot/group-action.service.js';
import { ResumeGroupActionDto, UpdateGroupActionConfigDto } from '../dto/group-action-config.dto.js';

@Controller('whatsapp-groups')
@UseGuards(JwtAuthGuard)
export class WhatsappGroupsController {
  constructor(private readonly groups: WhatsappGroupsService, private readonly groupActions: GroupActionService) {}

  @Get()
  list(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.groups.listGroups(
      orgId,
      {
        search,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
      { userId, role },
    );
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  sync(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.groups.syncFromEvolution(orgId, { userId, role });
  }

  @Get(':id')
  getOne(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.groups.getGroup(orgId, id, { userId, role });
  }

  /** Group actions: members to pick the allowlist from. */
  @Get(':id/participants')
  participants(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.groups.getParticipants(orgId, id, { userId, role });
  }

  /** Group actions: the AI's recent drafts in this group. */
  @Get(':id/action-runs')
  actionRuns(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.groups.listActionRuns(orgId, id, { userId, role });
  }

  @Post(':id/action-runs/:runId/resume')
  @HttpCode(HttpStatus.OK)
  async resumeAction(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Param('runId') runId: string,
    @Body() dto: ResumeGroupActionDto,
  ) {
    await this.groups.assertActionManager(orgId, id, { userId, role });
    return this.groupActions.resumeRun(orgId, id, runId, userId, dto.correction);
  }

  /** Group actions: what the AI does with this group's messages, and whose messages it reads. */
  @Patch(':id/action-config')
  updateActionConfig(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateGroupActionConfigDto,
  ) {
    return this.groups.updateActionConfig(orgId, id, dto as any, { userId, role });
  }

  @Get(':id/messages')
  messages(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    return this.groups.getMessages(
      orgId,
      id,
      {
        limit: limit ? Number(limit) : undefined,
        before,
      },
      { userId, role },
    );
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  markRead(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.groups.markRead(orgId, id, { userId, role });
  }
}
