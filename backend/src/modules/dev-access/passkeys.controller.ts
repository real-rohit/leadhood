import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { AuthService } from '../../shared/auth/auth.service.js';
import { PasskeysService } from './passkeys.service.js';

const uid = (req: any): string => req.user?.userId ?? req.user?.id;

/** Settings → Passkeys, and "Sign in with a passkey" on the login page. */
@Controller('auth/passkeys')
export class PasskeysController {
  constructor(
    private readonly passkeys: PasskeysService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  list(@Request() req: any) {
    return this.passkeys.list(uid(req));
  }

  @Post('register/options')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  registerOptions(@Request() req: any, @Headers('origin') origin?: string) {
    return this.passkeys.registerOptions(uid(req), origin);
  }

  /** { challengeId, response, name? } */
  @Post('register/verify')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  registerVerify(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.passkeys.registerVerify(uid(req), body ?? {});
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  remove(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.passkeys.remove(uid(req), id);
  }

  /** Login step 1 (no session yet): the browser offers the passkeys saved for this domain. */
  @Post('login/options')
  @HttpCode(200)
  loginOptions(@Headers('origin') origin?: string) {
    return this.passkeys.authOptions('login', origin, null);
  }

  /** Login step 2: { challengeId, response } → the same tokens as a password login. */
  @Post('login/verify')
  @HttpCode(200)
  async loginVerify(@Body() body: Record<string, unknown>) {
    const { userId } = await this.passkeys.verifyAuth('login', body ?? {}, null);
    return this.auth.loginWithVerifiedUser(userId);
  }
}
