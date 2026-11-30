import { Body, Controller, Delete, Get, Param, Patch, Put, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { DesktopPrefsService, type PrefsViewer } from './desktop-prefs.service.js';

function viewerOf(req: any): PrefsViewer {
  return {
    organizationId: req.organizationId ?? req.user?.organizationId,
    userId: req.user?.userId ?? req.user?.id,
    role: req.membership?.role ?? req.user?.role ?? 'agent',
  };
}

/**
 * Desktop mode preferences. Every member reads and changes their own; the owner / an admin also
 * sets a member's and the org default (role checks in the service, shared with MCP).
 */
@Controller('desktop-prefs')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class DesktopPrefsController {
  constructor(private readonly prefs: DesktopPrefsService) {}

  @Get()
  mine(@Req() req: any) {
    return this.prefs.get(viewerOf(req));
  }

  /** body: { patch: { <section>: value | null } } */
  @Patch()
  update(@Req() req: any, @Body() body: { patch?: unknown }) {
    return this.prefs.update(viewerOf(req), body?.patch ?? {});
  }

  /** body: { sections?: string[] } — default every section except the tour progress. */
  @Delete()
  reset(@Req() req: any, @Body() body: { sections?: string[] }) {
    return this.prefs.reset(viewerOf(req), Array.isArray(body?.sections) ? body.sections : undefined);
  }

  @Get('org-default')
  orgDefault(@Req() req: any) {
    return this.prefs.getOrgDefault(viewerOf(req));
  }

  /** body: { patch, apply?: 'new' | 'everyone' } (owner / admin) */
  @Put('org-default')
  setOrgDefault(@Req() req: any, @Body() body: { patch?: unknown; apply?: string }) {
    return this.prefs.setOrgDefault(viewerOf(req), body?.patch ?? {}, body?.apply === 'everyone' ? 'everyone' : 'new');
  }

  @Get('members/:userId')
  member(@Req() req: any, @Param('userId') userId: string) {
    return this.prefs.get(viewerOf(req), userId);
  }

  /** Owner / admin set one member's desktop. body: { patch } */
  @Put('members/:userId')
  setMember(@Req() req: any, @Param('userId') userId: string, @Body() body: { patch?: unknown }) {
    return this.prefs.update(viewerOf(req), body?.patch ?? {}, userId);
  }
}
