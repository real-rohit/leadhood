import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import {
  MorningEmAnswerDto,
  MorningEmCompleteDto,
  MorningEmSettingsDto,
  MorningEmSkipDto,
} from './dto/morning-em.dto.js';
import { type EmViewer, MorningEmService } from './morning-em.service.js';

function viewerOf(req: any): EmViewer {
  return {
    organizationId: req.organizationId ?? req.user?.organizationId,
    userId: req.user?.userId ?? req.user?.id,
    role: req.membership?.role ?? req.user?.role ?? 'agent',
  };
}

/**
 * Morning EM: the step-by-step start of a calling member's day in the app (today's plan,
 * yesterday's numbers, mistakes from call recordings, practice questions, score). Members use
 * their own; the owner / an admin sets it up and reads everyone's answers.
 */
@Controller('morning-em')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class MorningEmController {
  constructor(private readonly em: MorningEmService) {}

  @Get('today')
  today(@Req() req: any, @Query('lang') lang?: string) {
    return this.em.today(viewerOf(req), lang);
  }

  @Get('prep')
  prep(@Req() req: any) {
    return this.em.prep(viewerOf(req));
  }

  @Post('answers')
  answer(@Req() req: any, @Body() body: MorningEmAnswerDto) {
    return this.em.answer(viewerOf(req), body);
  }

  @Post('complete')
  complete(@Req() req: any, @Body() body: MorningEmCompleteDto) {
    return this.em.complete(viewerOf(req), body);
  }

  @Get('sessions')
  sessions(@Req() req: any, @Query('day') day?: string) {
    return this.em.list(viewerOf(req), day);
  }

  /** Owner / admin: let one member into the app today without the EM. body: { userId } */
  @Post('skip')
  skip(@Req() req: any, @Body() body: MorningEmSkipDto) {
    return this.em.skipToday(viewerOf(req), body.userId);
  }

  @Get('settings')
  settings(@Req() req: any) {
    return this.em.getSettings(viewerOf(req));
  }

  @Put('settings')
  updateSettings(@Req() req: any, @Body() body: MorningEmSettingsDto) {
    return this.em.updateSettings(viewerOf(req), body.patch);
  }
}
