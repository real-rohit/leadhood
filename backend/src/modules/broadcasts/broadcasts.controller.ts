import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { isAgent } from '../../core/auth/rbac/scope.util.js';
import { BroadcastsService } from './broadcasts.service.js';
import {
  CreateBroadcastDto,
  GenerateBroadcastVariantsDto,
  PreviewBroadcastDto,
} from './dto/broadcast.dto.js';

@Controller('v1/broadcasts')
@UseGuards(JwtAuthGuard)
export class BroadcastsController {
  constructor(private readonly broadcastsService: BroadcastsService) {}

  private assertNotAgent(req: any) {
    if (isAgent(req.user?.role)) {
      throw new ForbiddenException('Agents cannot manage broadcasts');
    }
  }

  private orgId(req: any): string {
    this.assertNotAgent(req);
    const id = req.user?.organizationId;
    if (!id) {
      throw new BadRequestException('Organization is required');
    }
    return id;
  }

  @Get('evolution-instances')
  async evolutionInstances(@Req() req: any) {
    return this.broadcastsService.listEvolutionInstances(this.orgId(req));
  }

  @Get('doubletick-instances')
  async doubletickInstances(@Req() req: any) {
    return this.broadcastsService.listDoubletickInstances(this.orgId(req));
  }

  @Get('doubletick-instances/:id/templates')
  async doubletickTemplates(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.getDoubletickTemplates(this.orgId(req), id);
  }

  @Post('preview')
  async preview(@Req() req: any, @Body() body: PreviewBroadcastDto) {
    return this.broadcastsService.preview(this.orgId(req), body);
  }

  @Post('generate-variants')
  async generateVariants(
    @Req() req: any,
    @Body() body: GenerateBroadcastVariantsDto,
  ) {
    return this.broadcastsService.generateVariants(this.orgId(req), body);
  }

  @Get()
  async list(@Req() req: any) {
    return this.broadcastsService.list(this.orgId(req));
  }

  @Post()
  async create(@Req() req: any, @Body() body: CreateBroadcastDto) {
    return this.broadcastsService.create(this.orgId(req), req.user.id, body);
  }

  @Get(':id')
  async get(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.get(this.orgId(req), id);
  }

  @Get(':id/timeline')
  async timeline(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.sendTimeline(this.orgId(req), id);
  }

  @Get(':id/recipients')
  async recipients(
    @Req() req: any,
    @Param('id') id: string,
    @Query('status') status?: string,
  ) {
    if (status !== 'failed' && status !== 'skipped' && status !== 'pending') {
      throw new BadRequestException(
        'status must be one of: failed, skipped, pending',
      );
    }
    return this.broadcastsService.listRecipients(this.orgId(req), id, status);
  }

  @Get(':id/breakdown')
  async breakdown(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.deliveryBreakdown(this.orgId(req), id);
  }

  @Get(':id/events')
  async events(
    @Req() req: any,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    const parsed = limit != null && limit !== '' ? Number(limit) : undefined;
    return this.broadcastsService.listEvents(
      this.orgId(req),
      id,
      Number.isFinite(parsed) ? parsed : undefined,
    );
  }

  @Post(':id/generate-variants')
  async generateVariantsForBroadcast(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: GenerateBroadcastVariantsDto,
  ) {
    const organizationId = this.orgId(req);
    const broadcast = await this.broadcastsService.get(organizationId, id);
    return this.broadcastsService.generateVariants(organizationId, {
      messageBody: body.messageBody || broadcast.messageBody,
      count: body.count,
    });
  }

  @Post(':id/start')
  async start(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.start(this.orgId(req), id);
  }

  @Post(':id/pause')
  async pause(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.pause(this.orgId(req), id);
  }

  @Post(':id/resume')
  async resume(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.resume(this.orgId(req), id);
  }

  @Post(':id/retry-failed')
  async retryFailed(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { errorContains?: string },
  ) {
    return this.broadcastsService.retryFailed(
      this.orgId(req),
      id,
      body?.errorContains,
    );
  }

  @Post(':id/cancel')
  async cancel(@Req() req: any, @Param('id') id: string) {
    return this.broadcastsService.cancel(this.orgId(req), id);
  }
}
