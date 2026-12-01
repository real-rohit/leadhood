import { BadRequestException, Injectable, Logger, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { userPasskeys, users } from '../../core/database/schema/index.js';
import { passkeyRpIds, rpIdForOrigin } from './dev-access.util.js';

const CHALLENGE_TTL_S = 5 * 60;
const MAX_PASSKEYS = 10;

/** What a challenge was made for; a challenge works once, for that purpose only. */
export type PasskeyPurpose = 'register' | 'login' | 'confirm';

type StoredChallenge = { challenge: string; purpose: PasskeyPurpose; userId: string | null; rpId: string; origin: string };

const b64urlToBytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
const bytesToB64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

/**
 * Passkeys (WebAuthn) for Leadhood accounts: add / remove in Settings → Passkeys, sign in with one
 * on the login page, and confirm a sensitive step (approving the developer setup script).
 * Challenges are kept in Redis for 5 minutes and work once.
 */
@Injectable()
export class PasskeysService {
  private readonly logger = new Logger(PasskeysService.name);
  /** Used only when Redis is down (single backend process). */
  private readonly memory = new Map<string, { at: number; value: StoredChallenge }>();

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The domain (RP id) for this browser origin, or a clear error. */
  rp(origin: unknown) {
    const rp = rpIdForOrigin(origin, passkeyRpIds(this.config.get<string>('DEV_PASSKEY_RP_IDS')));
    if (!rp) throw new BadRequestException('Passkeys are not available on this address. Open Leadhood on ventaiq.ai.');
    return rp;
  }

  private async saveChallenge(value: StoredChallenge): Promise<string> {
    const id = randomUUID();
    try {
      if (!this.redis) throw new Error('no redis');
      await this.redis.set(`passkey:chal:${id}`, JSON.stringify(value), CHALLENGE_TTL_S);
    } catch {
      const now = Date.now();
      for (const [k, v] of this.memory) if (now - v.at > CHALLENGE_TTL_S * 1000) this.memory.delete(k);
      this.memory.set(id, { at: now, value });
    }
    return id;
  }

  private async takeChallenge(id: unknown, purpose: PasskeyPurpose): Promise<StoredChallenge> {
    const key = String(id ?? '');
    if (!/^[0-9a-f-]{36}$/.test(key)) throw new BadRequestException('The passkey request is missing. Try again.');
    let value: StoredChallenge | null = null;
    try {
      if (!this.redis) throw new Error('no redis');
      const raw = await this.redis.get(`passkey:chal:${key}`);
      if (raw) {
        await this.redis.del(`passkey:chal:${key}`);
        value = JSON.parse(raw) as StoredChallenge;
      }
    } catch {
      /* fall back to memory */
    }
    if (!value) {
      const m = this.memory.get(key);
      this.memory.delete(key);
      if (m && Date.now() - m.at <= CHALLENGE_TTL_S * 1000) value = m.value;
    }
    if (!value || value.purpose !== purpose) throw new BadRequestException('The passkey request expired. Try again.');
    return value;
  }

  async list(userId: string) {
    return this.db
      .select({
        id: userPasskeys.id,
        name: userPasskeys.name,
        rpId: userPasskeys.rpId,
        deviceType: userPasskeys.deviceType,
        backedUp: userPasskeys.backedUp,
        createdAt: userPasskeys.createdAt,
        lastUsedAt: userPasskeys.lastUsedAt,
      })
      .from(userPasskeys)
      .where(eq(userPasskeys.userId, userId))
      .orderBy(desc(userPasskeys.createdAt));
  }

  async remove(userId: string, id: string) {
    const [row] = await this.db
      .delete(userPasskeys)
      .where(and(eq(userPasskeys.id, id), eq(userPasskeys.userId, userId)))
      .returning({ id: userPasskeys.id });
    if (!row) throw new NotFoundException('Passkey not found');
    return { ok: true };
  }

  async registerOptions(userId: string, origin: unknown) {
    const rp = this.rp(origin);
    const [user] = await this.db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) throw new UnauthorizedException();
    const existing = await this.db
      .select({ credentialId: userPasskeys.credentialId, transports: userPasskeys.transports })
      .from(userPasskeys)
      .where(and(eq(userPasskeys.userId, userId), eq(userPasskeys.rpId, rp.rpId)));
    if (existing.length >= MAX_PASSKEYS) throw new BadRequestException(`You can save up to ${MAX_PASSKEYS} passkeys.`);
    const options = await generateRegistrationOptions({
      rpName: 'Leadhood',
      rpID: rp.rpId,
      userName: user.email,
      userDisplayName: user.name || user.email,
      userID: new Uint8Array(Buffer.from(user.id.replace(/-/g, ''), 'hex')),
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.credentialId, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    const challengeId = await this.saveChallenge({ challenge: options.challenge, purpose: 'register', userId, ...rp });
    return { challengeId, options };
  }

  async registerVerify(userId: string, body: { challengeId?: unknown; response?: unknown; name?: unknown }) {
    const stored = await this.takeChallenge(body.challengeId, 'register');
    if (stored.userId !== userId) throw new BadRequestException('The passkey request expired. Try again.');
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: body.response as any,
        expectedChallenge: stored.challenge,
        expectedOrigin: stored.origin,
        expectedRPID: stored.rpId,
        requireUserVerification: true,
      });
    } catch (e) {
      throw new BadRequestException(`The passkey could not be saved: ${(e as Error).message}`);
    }
    if (!result.verified) throw new BadRequestException('The passkey could not be checked.');
    const info = result.registrationInfo;
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : 'Passkey';
    const [row] = await this.db
      .insert(userPasskeys)
      .values({
        userId,
        credentialId: info.credential.id,
        publicKey: bytesToB64url(info.credential.publicKey),
        counter: info.credential.counter,
        transports: (info.credential.transports as string[] | undefined) ?? [],
        rpId: stored.rpId,
        name,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
      })
      .onConflictDoNothing()
      .returning({ id: userPasskeys.id });
    if (!row) throw new BadRequestException('This passkey is already saved.');
    return { ok: true, id: row.id };
  }

  /**
   * Options for using a passkey. Login: any passkey on this domain (the browser offers them).
   * Confirm: only the signed-in person's passkeys.
   */
  async authOptions(purpose: 'login' | 'confirm', origin: unknown, userId: string | null) {
    const rp = this.rp(origin);
    let allowCredentials: { id: string; transports?: string[] }[] | undefined;
    if (purpose === 'confirm') {
      if (!userId) throw new UnauthorizedException();
      const mine = await this.db
        .select({ credentialId: userPasskeys.credentialId, transports: userPasskeys.transports })
        .from(userPasskeys)
        .where(and(eq(userPasskeys.userId, userId), eq(userPasskeys.rpId, rp.rpId)));
      if (!mine.length) {
        throw new BadRequestException('You have no passkey on this domain yet. Add one in Settings → Passkeys first.');
      }
      allowCredentials = mine.map((c) => ({ id: c.credentialId, transports: c.transports }));
    }
    const options = await generateAuthenticationOptions({
      rpID: rp.rpId,
      userVerification: 'required',
      allowCredentials,
    });
    const challengeId = await this.saveChallenge({ challenge: options.challenge, purpose, userId, ...rp });
    return { challengeId, options };
  }

  /**
   * Checks a passkey answer. Returns the user it belongs to. For `confirm` the passkey must be the
   * signed-in person's own.
   */
  async verifyAuth(
    purpose: 'login' | 'confirm',
    body: { challengeId?: unknown; response?: unknown },
    userId: string | null,
  ): Promise<{ userId: string; passkeyId: string }> {
    const stored = await this.takeChallenge(body.challengeId, purpose);
    if (purpose === 'confirm' && (!userId || stored.userId !== userId)) {
      throw new BadRequestException('The passkey request expired. Try again.');
    }
    const response = body.response as any;
    const credId = typeof response?.id === 'string' ? response.id : '';
    if (!credId) throw new BadRequestException('The passkey answer is missing.');
    const [pk] = await this.db
      .select()
      .from(userPasskeys)
      .where(and(eq(userPasskeys.credentialId, credId), eq(userPasskeys.rpId, stored.rpId)))
      .limit(1);
    if (!pk || (purpose === 'confirm' && pk.userId !== userId)) {
      throw new UnauthorizedException('This passkey is not saved for your account.');
    }
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: stored.challenge,
        expectedOrigin: stored.origin,
        expectedRPID: stored.rpId,
        credential: { id: pk.credentialId, publicKey: b64urlToBytes(pk.publicKey), counter: pk.counter, transports: pk.transports },
        requireUserVerification: true,
      });
    } catch (e) {
      this.logger.warn(`passkey ${purpose} failed: ${(e as Error).message}`);
      throw new UnauthorizedException('The passkey could not be checked. Try again.');
    }
    if (!result.verified) throw new UnauthorizedException('The passkey could not be checked. Try again.');
    await this.db
      .update(userPasskeys)
      .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() })
      .where(eq(userPasskeys.id, pk.id));
    return { userId: pk.userId, passkeyId: pk.id };
  }
}
