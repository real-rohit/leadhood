import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';

/**
 * The app's screen language (English / Hinglish / Hindi) for every member —
 * the same one setting the Task Engine and its WhatsApp messages use, but
 * without the Task Engine permission so sales staff can pick it too.
 */
@Controller('app-language')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AppLanguageController {
  constructor(private readonly language: TaskEngineLanguageService) {}

  /** My language: own choice, else the org default, else English. */
  @Get()
  get(@Req() req: any) {
    return this.language.describe(req.user.organizationId, req.user.id);
  }

  /** Change my own language; null goes back to the org default. */
  @Put()
  set(@Req() req: any, @Body() body: { language?: unknown }) {
    return this.language.setForUser(
      req.user.organizationId,
      req.user.id,
      body?.language ?? null,
    );
  }
}
