import {
  Body,
  Controller,
  Get,
  HttpCode,
  OnModuleInit,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import { McpExecutorService } from '../../mcp/mcp-executor.service.js';
import { personActor } from '../../browser-agent/playbooks/playbook-runs.service.js';
import { stripUnsetDtoFields } from '../../../shared/utils/defined-only.util.js';
import { OnboardingAgentService } from './onboarding-agent.service.js';
import { OnboardingAgentTurnDto } from './dto/onboarding-agent.dto.js';

/**
 * Agent-led onboarding for the web panel and the app sheet (CONTRACT "Onboarding agent"). Gated by
 * the agentLedOnboarding org module (api: 'onboarding/agent'). Every write runs as the person
 * through McpExecutorService.call, the same tools and checks as MCP.
 */
@Controller('onboarding/agent')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class OnboardingAgentController implements OnModuleInit {
  constructor(
    private readonly agent: OnboardingAgentService,
    private readonly executor: McpExecutorService,
  ) {}

  onModuleInit() {
    this.agent.setToolCaller((actor, name, args) =>
      this.executor.call(actor, name, args),
    );
  }

  private actor(req: any) {
    const v = dashboardViewerFromReq(req);
    return personActor({
      ...v,
      grantedPermissions: req.membership?.permissions ?? [],
    });
  }

  @Get('session')
  session(@Req() req: any, @Query('channel') channel?: string) {
    return this.agent.getSession(
      this.actor(req),
      channel === 'app' ? 'app' : 'web',
    );
  }

  @Post('turn')
  @HttpCode(200)
  turn(@Req() req: any, @Body() dto: OnboardingAgentTurnDto) {
    const body = stripUnsetDtoFields(dto);
    return this.agent.turn(this.actor(req), {
      text: body.text,
      action: body.action ? { ...body.action } : undefined,
      channel: body.channel === 'app' ? 'app' : 'web',
    });
  }
}
