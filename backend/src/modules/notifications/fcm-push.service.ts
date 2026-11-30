import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';

type DeviceTokenEntry = {
  token: string;
  platform?: string;
  updatedAt?: string;
};

/**
 * Sends FCM data+notification pushes to tokens stored on users.profile.deviceTokens.
 *
 * Credentials (first match wins):
 * - FIREBASE_SERVICE_ACCOUNT_JSON — raw JSON or base64-encoded service account
 * - GOOGLE_APPLICATION_CREDENTIALS — path to a service-account JSON file
 *
 * When unset, pushes are no-ops (local/socket alerts still work).
 */
@Injectable()
export class FcmPushService {
  private readonly logger = new Logger(FcmPushService.name);
  private messaging: Messaging | null = null;
  private initAttempted = false;

  constructor(
    private readonly dbService: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private ensureMessaging(): Messaging | null {
    if (this.initAttempted) return this.messaging;
    this.initAttempted = true;

    try {
      let app: App;
      if (getApps().length === 0) {
        const rawJson = this.config.get<string>('FIREBASE_SERVICE_ACCOUNT_JSON');
        if (rawJson && rawJson.trim()) {
          let parsed: ServiceAccount;
          try {
            parsed = JSON.parse(rawJson) as ServiceAccount;
          } catch {
            parsed = JSON.parse(
              Buffer.from(rawJson.trim(), 'base64').toString('utf8'),
            ) as ServiceAccount;
          }
          app = initializeApp({ credential: cert(parsed) });
        } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
          app = initializeApp({ credential: applicationDefault() });
        } else {
          this.logger.warn(
            'FCM disabled — set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS',
          );
          return null;
        }
      } else {
        app = getApps()[0]!;
      }
      this.messaging = getMessaging(app);
      this.logger.log('FCM push service ready');
      return this.messaging;
    } catch (err) {
      this.logger.error(`FCM init failed: ${String(err)}`);
      this.messaging = null;
      return null;
    }
  }

  private readonly orgNameCache = new Map<
    string,
    { at: number; name: string }
  >();

  private async organizationName(organizationId: string): Promise<string> {
    const hit = this.orgNameCache.get(organizationId);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
    const [row] = await this.db
      .select({ name: organizationNameSql })
      .from(organizations)
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const name = row?.name || '';
    this.orgNameCache.set(organizationId, { at: Date.now(), name });
    return name;
  }

  private async liveMembershipCount(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          isNull(organizations.deletedAt),
        ),
      );
    return Number(row?.n) || 0;
  }

  /**
   * `organizationId` names the org the push is about: it goes into the data
   * (the app switches org before deep-linking) and, for people in several
   * orgs, the org name prefixes the title.
   */
  async sendToUser(
    userId: string,
    payload: {
      title: string;
      body: string;
      data?: Record<string, string>;
      organizationId?: string | null;
      /** Android notification channel (sound / importance). Default 'AiCRM'. */
      androidChannelId?: string;
    },
  ): Promise<{ sent: number; failed: number }> {
    const messaging = this.ensureMessaging();
    if (!messaging) return { sent: 0, failed: 0 };

    const [user] = await this.db
      .select({ id: users.id, profile: users.profile })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) return { sent: 0, failed: 0 };

    const profile = { ...(user.profile || {}) } as Record<string, unknown>;
    const tokens = (
      Array.isArray(profile.deviceTokens)
        ? (profile.deviceTokens as DeviceTokenEntry[])
        : []
    )
      .map((t) => t?.token?.trim())
      .filter((t): t is string => !!t);

    if (tokens.length === 0) return { sent: 0, failed: 0 };

    const data: Record<string, string> = {};
    for (const [k, v] of Object.entries(payload.data ?? {})) {
      if (v != null) data[k] = String(v);
    }
    let title = payload.title;
    if (payload.organizationId) {
      data.organizationId = payload.organizationId;
      try {
        const name = await this.organizationName(payload.organizationId);
        data.organizationName = name;
        if (name && (await this.liveMembershipCount(userId)) > 1) {
          title = `${name} · ${title}`;
        }
      } catch (err) {
        this.logger.warn(`FCM org context failed: ${String(err)}`);
      }
    }
    data.title = title;
    data.body = payload.body;

    let sent = 0;
    const stale: string[] = [];

    try {
      const result = await messaging.sendEachForMulticast({
        tokens,
        notification: {
          title,
          body: payload.body,
        },
        data,
        android: {
          priority: 'high',
          notification: {
            channelId: payload.androidChannelId || 'AiCRM',
            ...(data.notificationId ? { tag: data.notificationId } : {}),
            priority: 'high',
          },
        },
        apns: {
          payload: {
            aps: {
              sound: 'default',
              contentAvailable: true,
            },
          },
        },
      });

      result.responses.forEach((res, i) => {
        if (res.success) {
          sent += 1;
          return;
        }
        const code = res.error?.code ?? '';
        if (
          code.includes('registration-token-not-registered') ||
          code.includes('invalid-registration-token') ||
          code.includes('invalid-argument')
        ) {
          stale.push(tokens[i]);
        } else {
          this.logger.warn(
            `FCM send failed for user ${userId}: ${res.error?.message ?? code}`,
          );
        }
      });
    } catch (err) {
      this.logger.error(`FCM multicast failed: ${String(err)}`);
      return { sent: 0, failed: tokens.length };
    }

    if (stale.length > 0) {
      await this.pruneTokens(userId, profile, stale);
    }

    return { sent, failed: tokens.length - sent };
  }

  private async pruneTokens(
    userId: string,
    profile: Record<string, unknown>,
    stale: string[],
  ) {
    const staleSet = new Set(stale);
    const current = Array.isArray(profile.deviceTokens)
      ? (profile.deviceTokens as DeviceTokenEntry[])
      : [];
    profile.deviceTokens = current.filter(
      (t) => t?.token && !staleSet.has(t.token),
    );
    try {
      await this.db
        .update(users)
        .set({ profile, updatedAt: new Date() })
        .where(eq(users.id, userId));
      this.logger.log(
        `Pruned ${stale.length} stale FCM token(s) for user ${userId}`,
      );
    } catch (err) {
      this.logger.warn(`Failed to prune FCM tokens: ${String(err)}`);
    }
  }
}
