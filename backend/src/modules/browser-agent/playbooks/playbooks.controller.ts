import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  OnModuleInit,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import { McpExecutorService } from '../../mcp/mcp-executor.service.js';
import {
  PlaybookRunsService,
  personActor,
  type StepOp,
} from './playbook-runs.service.js';

const OPS = new Set<StepOp>(['run', 'done', 'skip']);
const via = (v: unknown): 'web' | 'app' => (v === 'app' ? 'app' : 'web');

/**
 * Setup helpers for the web (Browser hands → Setup helpers, "Do it with Leadhood Agent" buttons) and
 * the app's onboarding screens. Every call is the person's own tap; the steps run the same MCP tools
 * as list_browser_playbooks / start_browser_playbook, through the same v2 gate.
 */
@Controller('browser-playbooks')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class BrowserPlaybooksController implements OnModuleInit {
  constructor(
    private readonly runs: PlaybookRunsService,
    private readonly executor: McpExecutorService,
  ) {}

  onModuleInit() {
    this.runs.setToolCaller((actor, name, args) =>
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

  @Get()
  list(@Req() req: any) {
    return this.runs.list(this.actor(req));
  }

  @Post(':key/start')
  @HttpCode(200)
  start(
    @Req() req: any,
    @Param('key') key: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.runs.start(this.actor(req), key, { via: via(body?.via) });
  }

  @Get('runs/:id')
  view(
    @Req() req: any,
    @Param('id') id: string,
    @Query('via') v?: string,
    @Query('number') number?: string,
  ) {
    // number: a phone number for a WhatsApp pairing code instead of the QR (scan step).
    const n =
      typeof number === 'string' ? number.replace(/\D/g, '').slice(0, 16) : '';
    return this.runs.view(this.actor(req), id, {
      via: via(v),
      ...(n ? { input: { number: n } } : {}),
    });
  }

  @Post('runs/:id/steps/:stepId')
  @HttpCode(200)
  step(
    @Req() req: any,
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const op = body?.op as StepOp;
    if (!OPS.has(op))
      throw new BadRequestException('op must be run, done or skip');
    const input =
      body?.input && typeof body.input === 'object'
        ? (body.input as Record<string, unknown>)
        : {};
    return this.runs.doStep(this.actor(req), id, stepId, {
      op,
      input,
      via: via(body?.via),
    });
  }

  @Post('runs/:id/holds/:holdId/decide')
  @HttpCode(200)
  decide(
    @Req() req: any,
    @Param('id') id: string,
    @Param('holdId') holdId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const action = body?.action;
    if (action !== 'approve' && action !== 'reject')
      throw new BadRequestException('action must be approve or reject');
    return this.runs.decideHold(this.actor(req), id, holdId, action);
  }

  @Post('runs/:id/stop')
  @HttpCode(200)
  stop(@Req() req: any, @Param('id') id: string) {
    return this.runs.stop(this.actor(req), id);
  }
}
