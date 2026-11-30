import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { and, asc, eq, ne } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { isWabaProvider } from '../../modules/evolution/providers/meta-cloud-env.js';
import { normalizeSignupPhone } from './dto/register.dto';
import {
  GATE_SETTINGS_KEY,
  SALES_FUNNEL_SETTINGS_KEY,
  parseGateSettings,
} from './super-admin-gate/gate-settings.util.js';
import {
  OTP_UNAVAILABLE_MESSAGE,
  WA_OTP_IP_WINDOW_SECONDS,
  WA_OTP_MAX_ATTEMPTS,
  WA_OTP_MAX_PER_IP,
  WA_OTP_MAX_PER_PHONE,
  WA_OTP_MAX_VERIFY_PER_IP,
  WA_OTP_PHONE_WINDOW_SECONDS,
  WA_OTP_RESEND_GAP_SECONDS,
  WA_OTP_TTL_SECONDS,
  WA_SIGNUP_PASS_SECONDS,
  hashOtpCode,
  newOtpCode,
  otpKeys,
  parseStoredOtp,
  phoneHint,
  sameHash,
  whatsappOtpText,
} from './whatsapp-otp.util';

type Sender = {
  id: string;
  organizationId: string;
  provider: string;
  providerInstanceId: string;
  metadata: unknown;
};

/** Thrown when the code cannot go out: the web shows the password form with this message. */
export function otpUnavailable(): HttpException {
  return new HttpException(
    { message: OTP_UNAVAILABLE_MESSAGE, code: 'otp_unavailable' },
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

/**
 * Sign-up and login with a 6-digit code on WhatsApp, sent from the platform's notifier number
 * (the Leadhood workspace of System Console → Sales funnel). Codes live only as an HMAC in Redis
 * for 10 minutes, are compared in constant time, are single use and are never logged.
 */
@Injectable()
export class WhatsAppOtpService {
  private readonly logger = new Logger(WhatsAppOtpService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly redis?: RedisService,
    @Optional()
    @InjectQueue('outbound-messages')
    private readonly outboundQueue?: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  private client() {
    if (!this.redis) throw otpUnavailable();
    return this.redis.getClient();
  }

  /** The login and sign-up pages ask first: no sender → they show the password form only. */
  async isAvailable(): Promise<boolean> {
    if ((process.env.WHATSAPP_OTP_LOGIN || '').trim().toLowerCase() === 'off')
      return false;
    if (!this.redis || !this.outboundQueue) return false;
    try {
      return Boolean(await this.findSender());
    } catch {
      return false;
    }
  }

  /** The platform's notifier number: the Leadhood workspace's agent notifier, else its OTP sender. */
  async findSender(): Promise<Sender | null> {
    const [funnel] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, SALES_FUNNEL_SETTINGS_KEY))
      .limit(1);
    const orgId = (funnel?.value as Record<string, unknown> | undefined)
      ?.organizationId;
    if (typeof orgId !== 'string' || !orgId) return null;
    const rows = await this.db
      .select({
        id: whatsappInstances.id,
        organizationId: whatsappInstances.organizationId,
        provider: whatsappInstances.provider,
        providerInstanceId: whatsappInstances.providerInstanceId,
        metadata: whatsappInstances.metadata,
        isDefaultAgentNotifier: whatsappInstances.isDefaultAgentNotifier,
        isOtpSender: whatsappInstances.isOtpSender,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, orgId),
          eq(whatsappInstances.status, 'CONNECTED'),
          ne(whatsappInstances.purpose, 'status_only'),
        ),
      )
      .orderBy(asc(whatsappInstances.createdAt));
    const pick =
      rows.find((r) => r.isDefaultAgentNotifier) ||
      rows.find((r) => r.isOtpSender);
    if (!pick) return null;
    return {
      id: pick.id,
      organizationId: pick.organizationId,
      provider: String(pick.provider || 'evolution'),
      providerInstanceId: pick.providerInstanceId,
      metadata: pick.metadata,
    };
  }

  /** Counts one use of a limit; true when the limit is now passed. */
  private async overLimit(
    key: string,
    max: number,
    windowSeconds: number,
  ): Promise<boolean> {
    const c = this.client();
    const n = await c.incr(key);
    if (n === 1) await c.expire(key, windowSeconds);
    return n > max;
  }

  /** Step 1: send a code. Same answer whether or not the number has an account. */
  async request(rawPhone: string, ip?: string | null) {
    const phone = normalizeSignupPhone(rawPhone);
    if (!phone) {
      throw new BadRequestException(
        'Enter your WhatsApp number with country code, e.g. +91 98765 43210',
      );
    }
    if (!(await this.isAvailable())) throw otpUnavailable();
    const sender = await this.findSender();
    if (!sender) throw otpUnavailable();
    const c = this.client();
    const ipKey = (ip || 'unknown').slice(0, 64);
    try {
      if (
        await this.overLimit(
          otpKeys.ipCount(ipKey),
          WA_OTP_MAX_PER_IP,
          WA_OTP_IP_WINDOW_SECONDS,
        )
      ) {
        throw new HttpException(
          'Too many codes asked from this network. Try again in an hour.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const gapOk = await c.set(
        otpKeys.gap(phone),
        '1',
        'EX',
        WA_OTP_RESEND_GAP_SECONDS,
        'NX',
      );
      if (gapOk !== 'OK') {
        throw new HttpException(
          'Wait 30 seconds before asking for a new code.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (
        await this.overLimit(
          otpKeys.phoneCount(phone),
          WA_OTP_MAX_PER_PHONE,
          WA_OTP_PHONE_WINDOW_SECONDS,
        )
      ) {
        throw new HttpException(
          'Too many codes asked. Wait 15 minutes and try again.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw otpUnavailable(); // Redis down
    }

    const code = newOtpCode();
    const expiresAt = Date.now() + WA_OTP_TTL_SECONDS * 1000;
    // Only the newest code works: this replaces any older one for the number.
    await c.set(
      otpKeys.code(phone),
      JSON.stringify({ h: hashOtpCode(phone, code), a: 0, e: expiresAt }),
      'EX',
      WA_OTP_TTL_SECONDS,
    );
    if (isWabaProvider(sender.provider) || sender.provider === 'doubletick')
      await this.loadTemplate();
    try {
      if (!this.outboundQueue) throw new Error('no queue');
      await this.outboundQueue.add(
        'send-message',
        this.job(sender, phone, code),
        {
          attempts: 1,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err: any) {
      await c.del(otpKeys.code(phone)).catch(() => undefined);
      await c.del(otpKeys.gap(phone)).catch(() => undefined);
      // The code itself is never written to a log.
      this.logger.warn(
        `WhatsApp code for ${phoneHint(phone)} not queued: ${err?.message || err}`,
      );
      throw otpUnavailable();
    }
    return {
      sent: true as const,
      to: phoneHint(phone),
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfterSeconds: WA_OTP_RESEND_GAP_SECONDS,
    };
  }

  /** Outbound job: Authentication template on Cloud API / DoubleTick numbers, plain text otherwise. */
  job(sender: Sender, phone: string, code: string) {
    const common = {
      isAgentNotification: true,
      isSecurityCode: true,
      providerInstanceId: sender.providerInstanceId,
      provider: sender.provider,
      apiKey: sender.metadata,
      to: phone,
      organizationId: sender.organizationId,
      whatsappInstanceId: sender.id,
    };
    if (isWabaProvider(sender.provider) || sender.provider === 'doubletick') {
      return {
        ...common,
        type: 'template' as const,
        ...this.templateFields(code),
      };
    }
    return { ...common, type: 'text' as const, text: whatsappOtpText(code) };
  }

  private templateCache: { name: string; language: string } | null = null;

  private templateFields(code: string) {
    const t = this.templateCache || {
      name: 'ventaiq_security_code',
      language: 'en',
    };
    return {
      templateName: t.name,
      templateLanguage: t.language,
      templateBodyVars: [code],
      templateButtonValues: { 0: code },
    };
  }

  /** Reads the security-code template name the Super Admin gate uses (same approved template). */
  async loadTemplate() {
    try {
      const [row] = await this.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, GATE_SETTINGS_KEY))
        .limit(1);
      const g = parseGateSettings(row?.value);
      this.templateCache = {
        name: g.otpTemplateName,
        language: g.otpTemplateLanguage,
      };
    } catch {
      // keep the default template
    }
  }

  /** Step 2: check the code. Returns the proved phone (digits). */
  async verify(
    rawPhone: string,
    rawCode: string,
    ip?: string | null,
  ): Promise<string> {
    const phone = normalizeSignupPhone(rawPhone);
    const code = String(rawCode || '').replace(/\D/g, '');
    if (!phone || code.length !== 6)
      throw new UnauthorizedException('Wrong or expired code');
    const c = this.client();
    let raw: string | null;
    try {
      const ipKey = (ip || 'unknown').slice(0, 64);
      if (
        await this.overLimit(
          otpKeys.verifyIp(ipKey),
          WA_OTP_MAX_VERIFY_PER_IP,
          WA_OTP_IP_WINDOW_SECONDS,
        )
      ) {
        throw new HttpException(
          'Too many tries from this network. Try again in an hour.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      raw = await c.get(otpKeys.code(phone));
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw otpUnavailable();
    }
    const stored = parseStoredOtp(raw);
    if (!stored || stored.e < Date.now() || stored.a >= WA_OTP_MAX_ATTEMPTS) {
      if (stored) await c.del(otpKeys.code(phone)).catch(() => undefined);
      throw new UnauthorizedException('Wrong or expired code');
    }
    if (!sameHash(stored.h, hashOtpCode(phone, code))) {
      const left = stored.e - Date.now();
      const next = { ...stored, a: stored.a + 1 };
      if (next.a >= WA_OTP_MAX_ATTEMPTS)
        await c.del(otpKeys.code(phone)).catch(() => undefined);
      else if (left > 0)
        await c
          .set(otpKeys.code(phone), JSON.stringify(next), 'PX', left)
          .catch(() => undefined);
      throw new UnauthorizedException('Wrong or expired code');
    }
    // Single use: only the request that deletes the code wins (two at once can't both log in).
    const won = await c.del(otpKeys.code(phone));
    if (won !== 1) throw new UnauthorizedException('Wrong or expired code');
    return phone;
  }

  /** After a right code for a number with no account: a one-time pass for the sign-up form. */
  async issueSignupPass(phone: string): Promise<string> {
    const id = randomUUID();
    await this.client().set(
      otpKeys.signupPass(id),
      phone,
      'EX',
      WA_SIGNUP_PASS_SECONDS,
    );
    return id;
  }

  /** Uses up the pass; returns its phone, or throws when it is unknown or expired. */
  async consumeSignupPass(id: string): Promise<string> {
    const key = otpKeys.signupPass(String(id || '').slice(0, 64));
    const c = this.client();
    const phone = await c.get(key);
    if (!phone || (await c.del(key)) !== 1) {
      throw new UnauthorizedException(
        'This sign-up link has expired. Ask for a new code.',
      );
    }
    return phone;
  }

  /** Puts a pass back when the sign-up itself failed (e.g. a typo the person can fix). */
  async restoreSignupPass(id: string, phone: string) {
    await this.client()
      .set(
        otpKeys.signupPass(String(id).slice(0, 64)),
        phone,
        'EX',
        WA_SIGNUP_PASS_SECONDS,
      )
      .catch(() => undefined);
  }
}
