import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { metaGraphBaseUrl } from '../../evolution/providers/meta-cloud-env.js';

export type MessengerTokenCheck =
  | { state: 'ok' }
  | { state: 'invalid'; message: string; code: number; subcode: number | null }
  /** Network trouble, rate limit, Meta outage: says nothing about the token. */
  | { state: 'unknown'; message: string };

/** Reads a Graph `/me` answer. Only OAuthException code 190 means the token is dead. */
export function readMessengerTokenCheck(json: any): MessengerTokenCheck {
  const error = json?.error;
  if (!error) {
    return json?.id
      ? { state: 'ok' }
      : { state: 'unknown', message: 'No page id in the answer' };
  }
  const message = String(error.message || 'Meta refused the token').slice(0, 500);
  if (Number(error.code) === 190) {
    return {
      state: 'invalid',
      message,
      code: 190,
      subcode: Number.isFinite(Number(error.error_subcode))
        ? Number(error.error_subcode)
        : null,
    };
  }
  return { state: 'unknown', message };
}

type Row = typeof messengerInstances.$inferSelect;

/**
 * Daily check of every Messenger page token (`/me?fields=id`). A dead token (code 190) is
 * saved on the instance as `metadata.tokenError`, the owner and admins get one notification,
 * and the mark is cleared once the token works again.
 */
@Injectable()
export class MessengerTokenHealthService {
  private readonly logger = new Logger(MessengerTokenHealthService.name);

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async checkAll(now = new Date()): Promise<{
    ok: number;
    invalid: number;
    unknown: number;
    skipped: number;
  }> {
    const rows = await this.db.db.select().from(messengerInstances);
    const totals = { ok: 0, invalid: 0, unknown: 0, skipped: 0 };
    for (const row of rows) {
      try {
        totals[await this.checkInstance(row, now)] += 1;
      } catch (err: any) {
        totals.unknown += 1;
        this.logger.warn(
          `Messenger token check failed for ${row.id}: ${err?.message}`,
        );
      }
    }
    this.logger.log(
      `Messenger token health: ok=${totals.ok} invalid=${totals.invalid} unknown=${totals.unknown} skipped=${totals.skipped}`,
    );
    return totals;
  }

  private async checkInstance(
    row: Row,
    now: Date,
  ): Promise<'ok' | 'invalid' | 'unknown' | 'skipped'> {
    const token = row.pageAccessToken?.trim();
    if (!token || row.status === 'DISCONNECTED') return 'skipped';

    const result = await this.fetchCheck(token);
    const meta = { ...((row.metadata || {}) as Record<string, any>) };
    const hadError = Boolean(meta.tokenError);

    if (result.state === 'unknown') {
      this.logger.warn(
        `Messenger token check gave no clear answer for ${row.id}: ${result.message}`,
      );
      return 'unknown';
    }

    if (result.state === 'ok') {
      if (hadError) {
        delete meta.tokenError;
        await this.db.db
          .update(messengerInstances)
          .set({
            metadata: meta,
            status: row.status === 'ERROR' ? 'CONNECTED' : row.status,
            updatedAt: now,
          })
          .where(eq(messengerInstances.id, row.id));
        this.logger.log(`Messenger token works again for ${row.id}`);
      }
      return 'ok';
    }

    meta.tokenError = {
      message: result.message,
      code: result.code,
      subcode: result.subcode,
      // Keep the first detection time so the page shows since when it is broken.
      at: meta.tokenError?.at || now.toISOString(),
      checkedAt: now.toISOString(),
    };
    await this.db.db
      .update(messengerInstances)
      .set({ metadata: meta, status: 'ERROR', updatedAt: now })
      .where(eq(messengerInstances.id, row.id));
    this.logger.warn(
      `Messenger page token is invalid for ${row.id} (page ${row.pageId}): ${result.message}`,
    );
    // One notification per breakage, not one per day.
    if (!hadError) await this.notifyOwners(row);
    return 'invalid';
  }

  private async fetchCheck(token: string): Promise<MessengerTokenCheck> {
    try {
      const res = await fetch(
        `${metaGraphBaseUrl()}/me?fields=id&access_token=${encodeURIComponent(token)}`,
        { signal: AbortSignal.timeout(15000) },
      );
      return readMessengerTokenCheck(await res.json().catch(() => ({})));
    } catch (err: any) {
      return { state: 'unknown', message: String(err?.message || err) };
    }
  }

  private async notifyOwners(row: Row): Promise<void> {
    if (!this.notifications) return;
    const people = await this.db.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, row.organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    for (const { userId } of people) {
      await this.notifications
        .createNotification(
          row.organizationId,
          userId,
          'Facebook page needs to be connected again',
          `Messenger for "${row.name}" stopped working because Facebook no longer accepts its access. Open Social, then Facebook, and connect the page again.`,
          'workflow_alert',
          {
            href: '/dashboard/social?tab=facebook',
            event: 'messenger.token_invalid',
            instanceId: row.id,
          },
        )
        .catch((err: any) =>
          this.logger.warn(
            `Could not notify ${userId} about Messenger token: ${err?.message}`,
          ),
        );
    }
  }
}
