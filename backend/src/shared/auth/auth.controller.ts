import {
  Controller,
  Post,
  Get,
  Patch,
  Put,
  Delete,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  Headers,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { MagicLoginDto } from './dto/magic-login.dto';
import {
  UpdateMeDto,
  ChangeMyPasswordDto,
  DeleteMyAccountDto,
} from './dto/update-me.dto';
import { UploadAvatarDto } from './dto/upload-avatar.dto';
import { SwitchOrganizationDto } from './dto/switch-organization.dto';
import {
  RegisterDeviceTokenDto,
  RemoveDeviceTokenDto,
} from './dto/device-token.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser } from './decorators/current-user.decorator';
import { LoginOtpService } from '../../modules/email/services/login-otp.service.js';
import { RequestOtpDto, VerifyOtpDto } from './dto/login-otp.dto';
import { Ip, Optional, HttpException } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service.js';
import { ForbiddenException } from '@nestjs/common';
import { AppDomainService } from '../../modules/app-domains/app-domain.service.js';
import type { AppHostScope } from './auth.service';
import { ConflictException } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { SignupTrialService } from '../../modules/onboarding/signup-trial.service.js';
import { WhatsAppOtpService } from './whatsapp-otp.service';
import {
  WhatsAppOtpRegisterDto,
  WhatsAppOtpRequestDto,
  WhatsAppOtpVerifyDto,
} from './dto/whatsapp-otp.dto';
import { countUsersByPhone, findUserByPhone } from './phone-login.util';

/** Website sign-ups per IP per hour (stops scripted sign-up floods). */
// Several judges or a team often share one office network: 30 an hour, or SIGNUPS_PER_IP_PER_HOUR.
const SIGNUPS_PER_IP_PER_HOUR = Math.max(1, Number(process.env.SIGNUPS_PER_IP_PER_HOUR) || 30);

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly loginOtp: LoginOtpService,
    private readonly whatsappOtp: WhatsAppOtpService,
    private readonly signupTrial: SignupTrialService,
    private readonly database: DatabaseService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly appDomains?: AppDomainService,
  ) {}

  /**
   * White-label CRM: a browser on a business's own app domain (crm.company.com) sends that
   * Origin; logins from there land in that business only. Other origins are not scoped.
   */
  private async appHost(origin?: string): Promise<AppHostScope> {
    if (!origin || !this.appDomains) return {};
    return { organizationId: await this.appDomains.orgIdForHost(origin) };
  }

  private async tooManySignups(ip: string): Promise<boolean> {
    if (!this.redis || !ip) return false;
    try {
      const client = this.redis.getClient();
      const key = `signup:rl:${ip}`;
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, 3600);
      return n > SIGNUPS_PER_IP_PER_HOUR;
    } catch {
      return false; // Redis down: never block a real sign-up
    }
  }

  /** Is login with a code switched on (our mail domain live)? The login page asks first. */
  @Get('otp/status')
  async otpStatus() {
    return { enabled: await this.loginOtp.isAvailable() };
  }

  /** Step 1: personal email or username@ventaiq.si → a 6-digit code by mail. */
  @Post('otp/request')
  @HttpCode(HttpStatus.OK)
  async requestOtp(
    @Body() body: RequestOtpDto,
    @Ip() ip: string,
    @Headers('origin') origin?: string,
  ) {
    return this.loginOtp.request(
      body.identifier,
      ip,
      await this.appHost(origin),
    );
  }

  /** Step 2: the code → normal access + refresh tokens (same as password login). */
  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body() body: VerifyOtpDto,
    @Headers('origin') origin?: string,
  ) {
    const userId = await this.loginOtp.verify(body.identifier, body.code);
    return this.authService.loginWithVerifiedUser(
      userId,
      await this.appHost(origin),
    );
  }

  /** WhatsApp code sign-up / login is on (the platform notifier number is connected), and the trial length. */
  @Get('whatsapp-otp/status')
  async whatsappOtpStatus(@Headers('origin') origin?: string) {
    // A business's own app domain keeps its own login (the code comes from Leadhood's number).
    const host = await this.appHost(origin);
    const enabled =
      !host.organizationId && (await this.whatsappOtp.isAvailable());
    return {
      enabled,
      trialDays: (await this.signupTrial.getSettings()).trialDays,
    };
  }

  /** Step 1: mobile number → a 6-digit code on WhatsApp (same answer with or without an account). */
  @Post('whatsapp-otp/request')
  @HttpCode(HttpStatus.OK)
  async whatsappOtpRequest(
    @Body() body: WhatsAppOtpRequestDto,
    @Ip() ip: string,
  ) {
    return this.whatsappOtp.request(body.phone, ip);
  }

  /**
   * Step 2: the code. A number with an account logs in (normal tokens); a new number gets a
   * one-time sign-up pass for step 3.
   */
  @Post('whatsapp-otp/verify')
  @HttpCode(HttpStatus.OK)
  async whatsappOtpVerify(
    @Body() body: WhatsAppOtpVerifyDto,
    @Ip() ip: string,
    @Headers('origin') origin?: string,
  ) {
    const phone = await this.whatsappOtp.verify(body.phone, body.code, ip);
    const db = this.database.db;
    const user = await findUserByPhone(db, phone);
    if (user) {
      const session = await this.authService.loginWithVerifiedUser(
        user.id,
        await this.appHost(origin),
      );
      return { ...session, isNewAccount: false };
    }
    if ((await countUsersByPhone(db, phone)) > 1) {
      throw new ConflictException(
        'This number is used by more than one account. Log in with your email and password.',
      );
    }
    return {
      needsSignup: true,
      signupToken: await this.whatsappOtp.issueSignupPass(phone),
    };
  }

  /** Step 3 (new number): name + business → workspace, owner and session. Password can be set later. */
  @Post('whatsapp-otp/register')
  @HttpCode(HttpStatus.CREATED)
  async whatsappOtpRegister(
    @Body() body: WhatsAppOtpRegisterDto,
    @Ip() ip: string,
  ) {
    if (await this.tooManySignups(ip)) {
      throw new HttpException(
        'Too many sign-ups from this network. Please try again in an hour.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const phone = await this.whatsappOtp.consumeSignupPass(body.signupToken);
    try {
      const res = await this.authService.registerWithVerifiedPhone({
        phone,
        name: body.name,
        organizationName: body.organizationName,
        email: body.email ?? null,
        language: body.language ?? null,
        plan: body.plan ?? null,
      });
      return { ...res, isNewAccount: true };
    } catch (err) {
      // A taken email can be fixed on the same form: keep the pass.
      await this.whatsappOtp.restoreSignupPass(body.signupToken, phone);
      throw err;
    }
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() registerDto: RegisterDto,
    @Ip() ip: string,
    @Headers('x-client') client?: string,
  ) {
    if (await this.tooManySignups(ip)) {
      throw new HttpException(
        'Too many sign-ups from this network. Please try again in an hour.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // Leadhood signs up with email and password only: the WhatsApp number is optional.
    void client;
    return this.authService.register(registerDto, { allowMissingPhone: true });
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() loginDto: LoginDto, @Headers('origin') origin?: string) {
    return this.authService.login(loginDto, await this.appHost(origin));
  }

  @Post('magic-login')
  @HttpCode(HttpStatus.OK)
  async magicLogin(@Body() body: MagicLoginDto) {
    return this.authService.exchangeMagicLogin(body.token);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() refreshTokenDto: RefreshTokenDto,
    @Headers('origin') origin?: string,
  ) {
    return this.authService.refresh(
      refreshTokenDto,
      await this.appHost(origin),
    );
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Body() refreshTokenDto: RefreshTokenDto) {
    return this.authService.logout(refreshTokenDto);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async me(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId?: string,
    @CurrentUser('superAdminElevation')
    superAdminElevation?: { id: string; expiresAt: string; method: string },
  ) {
    return this.authService.getUserProfile(userId, organizationId, {
      superAdminElevation,
    });
  }

  @Get('mobile-readiness')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async mobileReadiness(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId?: string,
  ) {
    return this.authService.getMobileReadiness(userId, organizationId);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async updateMe(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateMeDto,
    @CurrentUser('organizationId') organizationId?: string,
  ) {
    return this.authService.updateMe(userId, dto, role, organizationId);
  }

  @Post('me/avatar')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async uploadAvatar(
    @CurrentUser('id') userId: string,
    @Body() dto: UploadAvatarDto,
    @CurrentUser('organizationId') organizationId?: string,
  ) {
    return this.authService.uploadAvatar(userId, dto, organizationId);
  }

  /** Org switcher: every org the signed-in user belongs to, default first. */
  @Get('organizations')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async myOrganizations(@CurrentUser('id') userId: string) {
    return this.authService.listMyOrganizations(userId);
  }

  @Post('switch-organization')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async switchOrganization(
    @CurrentUser('id') userId: string,
    @CurrentUser('isSuperAdmin') isSuperAdmin: boolean,
    @Body() dto: SwitchOrganizationDto,
    @Headers('origin') origin?: string,
  ) {
    // On a business's own app domain there is no switching to another workspace.
    const { organizationId: hostOrg } = await this.appHost(origin);
    if (hostOrg && hostOrg !== dto.organizationId && !isSuperAdmin) {
      throw new ForbiddenException(
        'This address opens one workspace only. Use the main Leadhood address to switch.',
      );
    }
    return this.authService.switchOrganization(
      userId,
      Boolean(isSuperAdmin),
      dto.organizationId,
    );
  }

  @Put('me/call-sync-organization')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async setCallSyncOrganization(
    @CurrentUser('id') userId: string,
    @Body() dto: SwitchOrganizationDto,
  ) {
    return this.authService.setCallSyncOrganization(userId, dto.organizationId);
  }

  @Post('me/password')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async changeMyPassword(
    @CurrentUser('id') userId: string,
    @Body() dto: ChangeMyPasswordDto,
  ) {
    return this.authService.changeMyPassword(userId, dto);
  }

  /**
   * Self-service account deletion (App Store 5.1.1(v)). POST, not DELETE, so
   * the password body survives proxies that drop DELETE bodies.
   */
  @Post('me/delete')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async deleteMyAccount(
    @CurrentUser('id') userId: string,
    @Body() dto: DeleteMyAccountDto,
  ) {
    return this.authService.deleteMyAccount(userId, dto.password);
  }

  /** FCM device tokens stored on users.profile.deviceTokens (no settings column). */
  @Post('me/device-tokens')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async registerDeviceToken(
    @CurrentUser('id') userId: string,
    @Body() dto: RegisterDeviceTokenDto,
  ) {
    return this.authService.registerDeviceToken(userId, dto);
  }

  @Delete('me/device-tokens')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async removeDeviceToken(
    @CurrentUser('id') userId: string,
    @Body() dto: RemoveDeviceTokenDto,
  ) {
    return this.authService.removeDeviceToken(userId, dto);
  }

  @Get('users')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getUsers(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.authService.listUsers(orgId, { userId, role });
  }
}
