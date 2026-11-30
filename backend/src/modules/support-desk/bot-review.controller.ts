import { Body, Controller, ForbiddenException, HttpCode, Param, ParseUUIDPipe, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { SupportDeskService } from './support-desk.service.js';
import { BotReviewFeedService } from './bot-review-feed.service.js';

/** F3: Support desk → Settings → Bot review: post one test card to a review group. */
@Controller('support-desk/bot-review')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class BotReviewController {
  constructor(
    private readonly desk: SupportDeskService,
    private readonly feed: BotReviewFeedService,
  ) {}

  /** { groupId } — owner of the Leadhood workspace or a super admin. */
  @Post('test-card')
  @HttpCode(200)
  async testCard(@Request() req: any, @Body() body: { groupId?: unknown }) {
    const actor = {
      userId: req.user?.userId ?? req.user?.id,
      organizationId: req.organizationId ?? null,
      role: req.membership?.role ?? req.user?.role ?? null,
      isSuperAdmin: req.user?.isSuperAdmin === true,
    };
    if (!(await this.desk.canSendTestCard(actor))) {
      throw new ForbiddenException('Only the owner of the Leadhood workspace or a super admin can send a test card.');
    }
    return this.feed.sendTestCard(String(body?.groupId ?? ''));
  }

  /** F3: a workspace's own Bot review group (WhatsApp Groups → Actions): owner / admin of that workspace. */
  @Post('own-groups/:groupId/test-card')
  @HttpCode(200)
  async ownTestCard(@Request() req: any, @Param('groupId', ParseUUIDPipe) groupId: string) {
    const role = String(req.membership?.role ?? req.user?.role ?? '').toLowerCase();
    const info = await this.feed.reviewGroupInfo(groupId);
    if (!info?.own || info.supportOrg !== req.organizationId || !['owner', 'admin'].includes(role)) {
      throw new ForbiddenException('Only the owner or an admin of this workspace can send a test card to its bot review group.');
    }
    return this.feed.sendTestCard(groupId);
  }
}
