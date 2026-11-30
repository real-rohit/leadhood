import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  Optional,
  Param,
  Post,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { DevAccessService } from './dev-access.service.js';
import { PasskeysService } from './passkeys.service.js';

const uid = (req: any): string => req.user?.userId ?? req.user?.id;
/** Setup-script starts per IP per hour. */
const STARTS_PER_IP_PER_HOUR = 20;

/**
 * Developer setup (scripts/dev/dev-setup.sh): device-code sign-in confirmed with a passkey, then
 * the script uses its short-lived dev token to upload the SSH public key and ask for Coolify.
 * Plus the signed key list the prod host syncs every minute.
 */
@Controller('dev-access')
export class DevAccessController {
  constructor(
    private readonly dev: DevAccessService,
    private readonly passkeys: PasskeysService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private async tooMany(ip: string) {
    if (!this.redis || !ip) return false;
    try {
      const client = this.redis.getClient();
      const key = `devaccess:start:${ip}`;
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, 3600);
      return n > STARTS_PER_IP_PER_HOUR;
    } catch {
      return false;
    }
  }

  // ---- script, no session
  /** { clientInfo?: { hostname, os, user, tool } } */
  @Post('device/start')
  @HttpCode(200)
  async start(@Body() body: Record<string, unknown>, @Ip() ip: string) {
    if (await this.tooMany(ip)) throw new HttpException('Too many setup requests. Try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
    return this.dev.startDevice(body?.clientInfo);
  }

  /** { deviceCode } */
  @Post('device/poll')
  @HttpCode(200)
  poll(@Body() body: Record<string, unknown>) {
    return this.dev.pollDevice(body?.deviceCode);
  }

  // ---- browser, signed in
  @Get('device/:code')
  @UseGuards(JwtAuthGuard)
  describe(@Request() req: any, @Param('code') code: string) {
    return this.dev.describeDevice(uid(req), code);
  }

  /** Passkey options for approving (only the signed-in person's passkeys). */
  @Post('device/:code/options')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  async options(@Request() req: any, @Param('code') code: string, @Headers('origin') origin?: string) {
    await this.dev.describeDevice(uid(req), code);
    return this.passkeys.authOptions('confirm', origin, uid(req));
  }

  /** { challengeId, response } — the passkey is required; a password session alone is not enough. */
  @Post('device/:code/approve')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  async approve(@Request() req: any, @Param('code') code: string, @Body() body: Record<string, unknown>) {
    const { passkeyId } = await this.passkeys.verifyAuth('confirm', body ?? {}, uid(req));
    return this.dev.approveDevice(uid(req), code, passkeyId);
  }

  @Post('device/:code/deny')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  deny(@Request() req: any, @Param('code') code: string) {
    return this.dev.denyDevice(uid(req), code);
  }

  // ---- script, with the dev token (Authorization: Bearer vdt_…)
  @Get('me')
  async me(@Headers('authorization') authorization?: string) {
    const { userId } = await this.dev.authDevToken(authorization);
    return this.dev.me(userId);
  }

  /** { publicKey: "ssh-ed25519 AAAA… comment" } — the public key only. */
  @Post('ssh-keys')
  @HttpCode(200)
  async addKey(@Body() body: Record<string, unknown>, @Headers('authorization') authorization?: string) {
    const { userId } = await this.dev.authDevToken(authorization);
    return this.dev.addSshKey(userId, body?.publicKey);
  }

  @Post('coolify/request')
  @HttpCode(200)
  async coolify(@Headers('authorization') authorization?: string) {
    const { userId } = await this.dev.authDevToken(authorization);
    return this.dev.requestCoolify(userId);
  }

  // ---- prod host key sync (scripts/ops/dev-keys-sync.sh), HMAC-signed both ways
  @Get('host/keys')
  async hostKeys(
    @Res() res: any,
    @Headers('x-ventaiq-ts') ts?: string,
    @Headers('x-ventaiq-host') host?: string,
    @Headers('x-ventaiq-signature') signature?: string,
  ) {
    const { body, signature: bodySig } = await this.dev.hostKeys({ ts, host, signature });
    // Fastify reply: the exact bytes we signed.
    res.header('Cache-Control', 'no-store').header('X-Ventaiq-Body-Signature', bodySig).type('application/json').send(body);
  }
}
