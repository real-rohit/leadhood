import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { FcmPushService } from '../notifications/fcm-push.service.js';
import { TaskEngineLanguageService } from '../task-engine/task-engine-language.service.js';
import { tr } from '../task-engine/i18n/translate.js';

/** Phones with an Android push token, each with one live organization (for the language). */
export const ANDROID_PHONES_SQL = sql`
  select distinct on (u.id) u.id as "userId", m.organization_id as "organizationId"
  from users u
  join organization_memberships m on m.user_id = u.id
  join organizations o on o.id = m.organization_id and o.deleted_at is null
  where u.deleted_at is null
    and u.status = 'active'
    and jsonb_typeof(u.profile->'deviceTokens') = 'array'
    and exists (
      select 1 from jsonb_array_elements(u.profile->'deviceTokens') t
      where coalesce(t->>'platform', 'android') = 'android'
    )
  order by u.id, m.created_at`;

/**
 * When a newer app build is published, tells every Android phone in its owner's language.
 * The push is a plain notification (old builds show it as is); tapping it opens the app,
 * whose start-up check offers "Update now". Services are looked up lazily so this module does
 * not import the push and Task Engine modules.
 */
@Injectable()
export class MobileAppUpdatePushService {
  private readonly logger = new Logger(MobileAppUpdatePushService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async notifyPhones(buildNumber: number): Promise<{ phones: number; sent: number }> {
    const fcm = this.lookup(FcmPushService);
    const languages = this.lookup(TaskEngineLanguageService);
    if (!fcm) return { phones: 0, sent: 0 };
    const res = await this.dbService.db.execute(ANDROID_PHONES_SQL);
    const rows = ((res as { rows?: unknown[] }).rows ?? (res as unknown[])) as {
      userId: string;
      organizationId: string;
    }[];
    let sent = 0;
    for (const row of rows) {
      try {
        const lang = languages
          ? await languages.forUser(row.organizationId, row.userId).catch(() => null)
          : null;
        const result = await fcm.sendToUser(row.userId, {
          title: tr(lang, 'appUpdate.push.title'),
          body: tr(lang, 'appUpdate.push.body'),
          data: { type: 'app_update', build: String(buildNumber) },
        });
        if (result.sent > 0) sent += 1;
      } catch (err) {
        this.logger.warn(`App update push failed for user ${row.userId}: ${String(err)}`);
      }
    }
    this.logger.log(`App build ${buildNumber}: update push to ${sent}/${rows.length} phones`);
    return { phones: rows.length, sent };
  }

  private lookup<T>(type: new (...args: never[]) => T): T | null {
    try {
      return this.moduleRef.get(type, { strict: false });
    } catch {
      return null;
    }
  }
}
