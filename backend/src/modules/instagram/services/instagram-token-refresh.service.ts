import { Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { InstagramGraphService } from './instagram-graph.service.js';
import {
  IG_REFRESH_MIN_AGE_MS,
  isInstagramLoginToken,
  defaultLongLivedExpiry,
  graphApiErrorMessage,
  isInstagramTokenInvalidError,
  isInstagramTokenTooNewError,
  mergeTokenMetadata,
} from '../utils/instagram-token.util.js';

@Injectable()
export class InstagramTokenRefreshService {
  private readonly logger = new Logger(InstagramTokenRefreshService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly graph: InstagramGraphService,
  ) {}

  async refreshDueTokens(now = new Date()): Promise<{
    refreshed: number;
    skipped: number;
    failed: number;
  }> {
    const rows = await this.db.db.select().from(instagramInstances);
    let refreshed = 0;
    let skipped = 0;
    let failed = 0;

    for (const row of rows) {
      const result = await this.refreshInstance(row, now);
      if (result === 'refreshed') refreshed += 1;
      else if (result === 'failed') failed += 1;
      else skipped += 1;
    }

    this.logger.log(
      `Instagram token refresh: refreshed=${refreshed} skipped=${skipped} failed=${failed}`,
    );
    return { refreshed, skipped, failed };
  }

  private async refreshInstance(
    row: typeof instagramInstances.$inferSelect,
    now: Date,
  ): Promise<'refreshed' | 'skipped' | 'failed'> {
    const token = row.pageAccessToken?.trim();
    if (!token) return 'skipped';
    // Facebook Page tokens (combined Meta login) don't expire and can't use ig_refresh_token.
    if (!isInstagramLoginToken(token)) return 'skipped';

    const meta = (row.metadata || {}) as Record<string, unknown>;
    const issuedAt = parseMetaDate(meta.tokenIssuedAt) || row.updatedAt || row.createdAt;
    const lastRefresh = parseMetaDate(meta.tokenRefreshedAt);
    const expiresAt = parseMetaDate(meta.tokenExpiresAt);

    if (!expiresAt && issuedAt) {
      Object.assign(meta, {
        tokenIssuedAt: issuedAt.toISOString(),
        tokenExpiresAt: defaultLongLivedExpiry(issuedAt).toISOString(),
      });
      await this.db.db
        .update(instagramInstances)
        .set({
          metadata: mergeTokenMetadata(row.metadata, {
            tokenIssuedAt: issuedAt.toISOString(),
            tokenExpiresAt: defaultLongLivedExpiry(issuedAt).toISOString(),
          }),
          updatedAt: now,
        })
        .where(eq(instagramInstances.id, row.id));
    }

    const ageMs = now.getTime() - issuedAt.getTime();
    if (ageMs < IG_REFRESH_MIN_AGE_MS) return 'skipped';
    if (lastRefresh && now.getTime() - lastRefresh.getTime() < IG_REFRESH_MIN_AGE_MS) {
      return 'skipped';
    }

    try {
      const next = await this.graph.refreshLongLivedToken(token);
      const nextExpiry = new Date(now.getTime() + next.expiresIn * 1000);
      await this.db.db
        .update(instagramInstances)
        .set({
          pageAccessToken: next.accessToken,
          status: 'CONNECTED',
          lastConnectedAt: now,
          metadata: mergeTokenMetadata(meta, {
            tokenIssuedAt: now.toISOString(),
            tokenRefreshedAt: now.toISOString(),
            tokenExpiresAt: nextExpiry.toISOString(),
            tokenRefreshError: null,
          }),
          updatedAt: now,
        })
        .where(eq(instagramInstances.id, row.id));
      this.logger.log(
        `Refreshed Instagram token for ${row.id}; expires ${nextExpiry.toISOString()}`,
      );
      return 'refreshed';
    } catch (err: unknown) {
      const message = graphApiErrorMessage(err);
      if (isInstagramTokenTooNewError(message)) return 'skipped';

      const invalid = isInstagramTokenInvalidError(message);
      await this.db.db
        .update(instagramInstances)
        .set({
          status: invalid ? 'ERROR' : row.status,
          metadata: mergeTokenMetadata(meta, {
            tokenRefreshError: message,
          }),
          updatedAt: now,
        })
        .where(eq(instagramInstances.id, row.id));
      this.logger.warn(
        `Instagram token refresh failed for ${row.id}: ${message}`,
      );
      return 'failed';
    }
  }
}

function parseMetaDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
