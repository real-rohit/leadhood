import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard, type AuthenticatedRequest } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { SuperAdminGateService, type GateUser } from './super-admin-gate.service.js';
import {
  SetGatePinDto,
  SetVerifiedPhoneDto,
  UnlockGateDto,
  UpdateGateSettingsDto,
} from './super-admin-gate.dto.js';

const ctxOf = (req: AuthenticatedRequest, ip: string) => ({
  ip,
  userAgent: typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : null,
});

const userOf = (req: AuthenticatedRequest): GateUser => req.user as unknown as GateUser;

/** The header button: status, WhatsApp code, unlock with PIN / code, exit. */
@Controller('super-admin-gate')
@UseGuards(JwtAuthGuard)
export class SuperAdminGateController {
  constructor(private readonly gate: SuperAdminGateService) {}

  @Get('status')
  async status(@Req() req: AuthenticatedRequest) {
    return this.gate.status(userOf(req));
  }

  @Post('otp')
  @HttpCode(HttpStatus.OK)
  async requestOtp(@Req() req: AuthenticatedRequest, @Ip() ip: string) {
    return this.gate.requestOtp(userOf(req), ctxOf(req, ip));
  }

  @Post('unlock')
  @HttpCode(HttpStatus.OK)
  async unlock(@Req() req: AuthenticatedRequest, @Ip() ip: string, @Body() dto: UnlockGateDto) {
    return this.gate.unlock(userOf(req), dto, ctxOf(req, ip));
  }

  @Post('exit')
  @HttpCode(HttpStatus.OK)
  async exit(@Req() req: AuthenticatedRequest, @Ip() ip: string) {
    return this.gate.exit(userOf(req), ctxOf(req, ip));
  }
}

/**
 * System Console → Super Admin gate. Reading needs Super Admin rights (also through the gate);
 * every change needs a real Super Admin account (checked in the service).
 */
@Controller('admin/super-admin-gate')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminSuperAdminGateController {
  constructor(private readonly gate: SuperAdminGateService) {}

  @Get()
  async settings() {
    return this.gate.getSettingsView();
  }

  @Put()
  async update(@Req() req: AuthenticatedRequest, @Ip() ip: string, @Body() dto: UpdateGateSettingsDto) {
    return this.gate.updateSettings(req.user!.id, dto, ctxOf(req, ip));
  }

  @Put('pin')
  async setPin(@Req() req: AuthenticatedRequest, @Ip() ip: string, @Body() dto: SetGatePinDto) {
    return this.gate.setPin(req.user!.id, dto.pin, ctxOf(req, ip));
  }

  @Delete('pin')
  async clearPin(@Req() req: AuthenticatedRequest, @Ip() ip: string) {
    return this.gate.clearPin(req.user!.id, ctxOf(req, ip));
  }

  @Put('people/:userId/phone')
  async setPhone(
    @Req() req: AuthenticatedRequest,
    @Ip() ip: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: SetVerifiedPhoneDto,
  ) {
    return this.gate.setVerifiedPhone(req.user!.id, userId, dto.phone === null ? null : dto.phone || '', ctxOf(req, ip));
  }

  @Post('sessions/revoke')
  @HttpCode(HttpStatus.OK)
  async revoke(@Req() req: AuthenticatedRequest, @Ip() ip: string, @Body('elevationId') elevationId?: string) {
    return this.gate.revokeSession(req.user!.id, elevationId || null, ctxOf(req, ip));
  }

  @Get('audit')
  async audit(
    @Query('limit') limit?: string,
    @Query('before') before?: string,
    @Query('userId') userId?: string,
    @Query('event') event?: string,
  ) {
    return this.gate.listAudit({ limit: Number(limit) || undefined, before, userId, event });
  }
}
