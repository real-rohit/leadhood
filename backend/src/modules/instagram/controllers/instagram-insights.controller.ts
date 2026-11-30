import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { InstagramInsightsService } from '../services/instagram-insights.service.js';

@Controller('organizations/:organizationId/instagram-insights')
@UseGuards(JwtAuthGuard)
export class InstagramInsightsController {
  constructor(private readonly insights: InstagramInsightsService) {}

  /** Marketing numbers are owner/manager data, same as Meta Ads. */
  private assertOrg(req: any, organizationId: string) {
    if (req.user.organizationId !== organizationId) {
      throw new ForbiddenException('Unauthorized');
    }
    if (req.user.role === 'agent') {
      throw new ForbiddenException(
        'Instagram insights are available to managers and owners',
      );
    }
  }

  @Get()
  async get(
    @Param('organizationId') organizationId: string,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('postsLimit') postsLimit: string | undefined,
    @Request() req: any,
    @Query('instanceId') instanceId?: string,
    @Query('instagramAccountId') instagramAccountId?: string,
  ) {
    this.assertOrg(req, organizationId);
    return this.insights.getInsights(organizationId, {
      from,
      to,
      postsLimit: postsLimit ? Number(postsLimit) : undefined,
      instanceId,
      instagramAccountId,
    });
  }

  @Post('sync')
  async sync(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.insights.queueOrganizationSync(organizationId);
  }
}
