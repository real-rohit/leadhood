import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { and, asc, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAddresses,
  emailDomains,
  loginOtps,
} from '../../../core/database/schema/email.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { AppDomainService } from '../../app-domains/app-domain.service.js';
import {
  emailDomainOf,
  escapeHtml,
  normalizeEmailAddress,
  stripPlusTag,
} from '../utils/email-address.util.js';
import { mailServerConfig } from '../utils/mail-server-config.util.js';
import { EmailSenderService } from './email-sender.service.js';

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_CODES_PER_15_MIN = 5;
const MAX_ATTEMPTS = 5;

/**
 * Login with a one-time code. The person types their personal email or their
 * username@ventaiq.si; the code goes to both the personal email and their Leadhood
 * mailbox (owner rule, 2026-10-28). When no outside mail server takes the code (the
 * login email is a username@ventaiq.si with no mailbox, or sending failed), it also goes on
 * WhatsApp to the member's profile number from the org's notifier number (owner, 2026-11-12):
 * a mailbox can only be read once logged in.
 */
@Injectable()
export class LoginOtpService {
  private readonly logger = new Logger(LoginOtpService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sender: EmailSenderService,
    @Optional() private readonly appDomains?: AppDomainService,
    @Optional()
    @InjectQueue('outbound-messages')
    private readonly outboundQueue?: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  /**
   * Code login is offered only once our mail domain is live (domain added + sending on)
   * AND, in production, EMAIL_OTP_LOGIN=on. Kept separate from the domain so mailboxes can
   * receive mail before every member's login email is a real one (a placeholder like
   * someone@gmail.com would hand that stranger a login code).
   */
  async isAvailable(): Promise<boolean> {
    const cfg = mailServerConfig();
    const flag = (process.env.EMAIL_OTP_LOGIN || '').trim().toLowerCase();
    if (flag === 'off') return false;
    if (process.env.NODE_ENV === 'production' && flag !== 'on') return false;
    if (cfg.sendMode === 'log' && process.env.NODE_ENV === 'production')
      return false;
    const [row] = await this.db
      .select({ id: emailDomains.id })
      .from(emailDomains)
      .where(
        and(
          eq(emailDomains.domain, cfg.platformDomain),
          eq(emailDomains.active, true),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Always answers the same way, so it can't be used to test which emails have accounts. */
  async request(
    identifier: string,
    ip?: string | null,
    scope: { organizationId?: string | null } = {},
  ): Promise<{ sent: true }> {
    if (!(await this.isAvailable())) return { sent: true };
    const found = await this.findUser(identifier);
    if (!found) return { sent: true };
    const { user, viaMailbox } = found;
    // White-label Leadhood: on a business's own app domain only its members get a code.
    if (scope.organizationId && !user.isSuperAdmin) {
      const [member] = await this.db
        .select({ id: organizationMemberships.id })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, user.id),
            eq(organizationMemberships.organizationId, scope.organizationId),
            isNull(organizationMemberships.blockedAt),
          ),
        )
        .limit(1);
      if (!member) return { sent: true };
    }

    const since = new Date(Date.now() - 15 * 60 * 1000);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(loginOtps)
      .where(
        and(eq(loginOtps.userId, user.id), gte(loginOtps.createdAt, since)),
      );
    if (Number(n) >= MAX_CODES_PER_15_MIN) {
      throw new HttpException(
        'Too many codes asked. Wait 15 minutes and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const recipients = new Set<string>();
    const personal = normalizeEmailAddress(user.email);
    if (personal) recipients.add(personal);
    if (viaMailbox) recipients.add(viaMailbox);
    // Owner rule: the code goes to the personal email AND the Leadhood mailbox, whichever was typed.
    const [box] = await this.db
      .select({ address: emailAddresses.address })
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.userId, user.id),
          eq(emailAddresses.active, true),
          eq(emailAddresses.kind, 'mailbox'),
        ),
      )
      .limit(1);
    if (box) recipients.add(box.address);
    // An address on our own mail domain with no mailbox behind it can't receive anything
    // (it would loop back to our MX and bounce), so don't send there.
    const cfg = mailServerConfig();
    const ownDomains = new Set([cfg.platformDomain, cfg.forwardDomain]);
    for (const address of [...recipients]) {
      if (
        ownDomains.has(emailDomainOf(address)) &&
        !(await this.sender.isLocalRecipient(address))
      ) {
        recipients.delete(address);
      }
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // Only the newest code works.
    await this.db
      .update(loginOtps)
      .set({ consumedAt: new Date() })
      .where(and(eq(loginOtps.userId, user.id), isNull(loginOtps.consumedAt)));
    await this.db.insert(loginOtps).values({
      userId: user.id,
      codeHash: hashCode(user.id, code),
      sentTo: [...recipients],
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
      requestIp: ip?.slice(0, 64) || null,
    });

    if (cfg.sendMode === 'log' && process.env.NODE_ENV !== 'production') {
      this.logger.log(`[dev] login code for ${user.email}: ${code}`);
    }
    // On a business's own app domain the mail carries its name and its login address.
    const brand =
      (scope.organizationId &&
        (await this.appDomains?.brandName(scope.organizationId))) ||
      'Leadhood';
    const loginUrl = scope.organizationId
      ? `${await this.appDomains?.appUrl(scope.organizationId)}/login`
      : null;
    const mail = loginOtpMail(code, brand, loginUrl);
    let reachedOutside = false;
    if (recipients.size) {
      try {
        const result = await this.sender.send({
          from: {
            address: cfg.systemFrom,
            name: scope.organizationId ? brand : cfg.systemFromName,
          },
          to: [...recipients].map((address) => ({ address })),
          ...mail,
          headers: {
            'Auto-Submitted': 'auto-generated',
            'X-Leadhood-No-Forward': '1',
          },
        });
        // A local mailbox can only be read after logging in, so it doesn't count here.
        reachedOutside = result.results.some((r) => r.ok && r.via !== 'local');
        const failed = result.results.filter((r) => !r.ok);
        if (failed.length) {
          this.logger.warn(
            `Login code mail failed for ${failed.map((f) => `${f.address} (${f.error})`).join(', ')}`,
          );
        }
      } catch (err: any) {
        this.logger.error(
          `Login code mail could not be sent: ${err?.message || err}`,
        );
      }
    }
    if (!reachedOutside) {
      await this.sendCodeOnWhatsApp(user.id, code, brand, scope.organizationId);
    }
    return { sent: true };
  }

  /**
   * Queue the code as a WhatsApp text to the member's profile number, from the
   * operations notifier number of their org (the app-domain org first, else the
   * oldest unblocked membership that has a connected notifier).
   */
  private async sendCodeOnWhatsApp(
    userId: string,
    code: string,
    brand: string,
    organizationId?: string | null,
  ): Promise<boolean> {
    if (!this.outboundQueue) return false;
    const [person] = await this.db
      .select({ profile: users.profile })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const raw = (person?.profile as Record<string, unknown> | undefined)
      ?.whatsappNumber;
    const phone =
      typeof raw === 'string' || typeof raw === 'number'
        ? String(raw).trim()
        : '';
    if (!phone) {
      this.logger.warn(
        `Login code for ${userId}: no email reached them and no WhatsApp number`,
      );
      return false;
    }
    const orgs = await this.db
      .select({ organizationId: organizationMemberships.organizationId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          isNull(organizationMemberships.blockedAt),
        ),
      )
      .orderBy(asc(organizationMemberships.createdAt));
    const orgIds = [
      ...new Set([
        ...(organizationId ? [organizationId] : []),
        ...orgs.map((o) => o.organizationId),
      ]),
    ];
    for (const orgId of orgIds) {
      const [notifier] = await this.db
        .select({
          providerInstanceId: whatsappInstances.providerInstanceId,
          provider: whatsappInstances.provider,
          metadata: whatsappInstances.metadata,
        })
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.organizationId, orgId),
            eq(whatsappInstances.isDefaultAgentNotifier, true),
            eq(whatsappInstances.status, 'CONNECTED'),
          ),
        )
        .limit(1);
      if (!notifier) continue;
      try {
        await this.outboundQueue.add('send-message', {
          isAgentNotification: true,
          providerInstanceId: notifier.providerInstanceId,
          provider: notifier.provider,
          apiKey: notifier.metadata,
          to: phone,
          type: 'text',
          text: loginOtpWhatsAppText(code, brand),
          organizationId: orgId,
        });
        return true;
      } catch (err: any) {
        this.logger.warn(
          `Login code WhatsApp for ${userId} not queued: ${err?.message || err}`,
        );
        return false;
      }
    }
    this.logger.warn(
      `Login code for ${userId}: no connected notifier number in their orgs`,
    );
    return false;
  }

  /** Returns the user id when the code is right. */
  async verify(identifier: string, code: string): Promise<string> {
    if (!(await this.isAvailable())) {
      throw new UnauthorizedException('Login with a code is not switched on');
    }
    const found = await this.findUser(identifier);
    const clean = String(code || '').replace(/\D/g, '');
    if (!found || clean.length !== 6)
      throw new UnauthorizedException('Wrong or expired code');
    const [otp] = await this.db
      .select()
      .from(loginOtps)
      .where(
        and(eq(loginOtps.userId, found.user.id), isNull(loginOtps.consumedAt)),
      )
      .orderBy(desc(loginOtps.createdAt))
      .limit(1);
    if (
      !otp ||
      otp.expiresAt.getTime() < Date.now() ||
      otp.attempts >= MAX_ATTEMPTS
    ) {
      throw new UnauthorizedException('Wrong or expired code');
    }
    const ok = safeEqual(otp.codeHash, hashCode(found.user.id, clean));
    if (!ok) {
      await this.db
        .update(loginOtps)
        .set({ attempts: otp.attempts + 1 })
        .where(eq(loginOtps.id, otp.id));
      throw new UnauthorizedException('Wrong or expired code');
    }
    // Single use: the update only wins once even if two requests race.
    const [won] = await this.db
      .update(loginOtps)
      .set({ consumedAt: new Date() })
      .where(and(eq(loginOtps.id, otp.id), isNull(loginOtps.consumedAt)))
      .returning({ id: loginOtps.id });
    if (!won) throw new UnauthorizedException('Wrong or expired code');
    return found.user.id;
  }

  /** Personal (login) email first; else a Leadhood mailbox that belongs to a member. */
  private async findUser(identifier: string) {
    const addr = normalizeEmailAddress(identifier);
    if (!addr) return null;
    const [byEmail] = await this.db
      .select({
        id: users.id,
        email: users.email,
        status: users.status,
        deletedAt: users.deletedAt,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(users)
      .where(sql`lower(${users.email}) = ${addr}`)
      .limit(1);
    if (byEmail) {
      if (byEmail.deletedAt || byEmail.status === 'suspended') return null;
      return { user: byEmail, viaMailbox: null as string | null };
    }
    const base = stripPlusTag(addr);
    const [box] = await this.db
      .select({
        userId: emailAddresses.userId,
        address: emailAddresses.address,
      })
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.address, base),
          eq(emailAddresses.active, true),
          eq(emailAddresses.kind, 'mailbox'),
        ),
      )
      .limit(1);
    if (!box?.userId) return null;
    const [user] = await this.db
      .select({
        id: users.id,
        email: users.email,
        status: users.status,
        deletedAt: users.deletedAt,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(users)
      .where(eq(users.id, box.userId))
      .limit(1);
    if (!user || user.deletedAt || user.status === 'suspended') return null;
    return { user, viaMailbox: box.address };
  }
}

function hashCode(userId: string, code: string): string {
  const secret = process.env.JWT_SECRET || 'ventaiq-otp-dev';
  return createHmac('sha256', secret).update(`${userId}:${code}`).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The login code mail. `brand` is Leadhood, or the business on its own app domain. */
export function loginOtpMail(
  code: string,
  brand: string,
  loginUrl: string | null,
) {
  const where = loginUrl ? `\n\nLog in at ${loginUrl}` : '';
  const whereHtml = loginUrl
    ? `<p>Log in at <a href="${escapeHtml(loginUrl)}">${escapeHtml(loginUrl)}</a></p>`
    : '';
  return {
    subject: `${code} is your ${brand} login code`,
    text: `Your ${brand} login code is ${code}.${where}\n\nIt works for 10 minutes. If you did not try to log in, ignore this mail.`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px"><p>Your ${escapeHtml(brand)} login code is</p><p style="font-size:28px;font-weight:bold;letter-spacing:4px">${escapeHtml(code)}</p>${whereHtml}<p style="color:#666">It works for 10 minutes. If you did not try to log in, ignore this mail.</p></div>`,
  };
}

export function loginOtpWhatsAppText(code: string, brand: string) {
  return `*${brand} login code*\n${code} is your login code. It works for 10 minutes. Do not share it with anyone.`;
}
