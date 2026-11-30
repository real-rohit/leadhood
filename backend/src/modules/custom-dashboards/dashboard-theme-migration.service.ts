import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  customDashboards,
  customDashboardVersions,
} from '../../core/database/schema/index.js';
import { applyDashboardTheme } from './dashboard-theme.util.js';

/** Bump to run the recolor again after the palette or the mapping changes. */
const MIGRATION = 'custom-dashboards-theme:v2';
const DONE_KEY = `migrations:${MIGRATION}:done`;
const LOCK_KEY = `migrations:${MIGRATION}:lock`;
const MAX_VERSIONS = 50;

/**
 * Once per deploy of a new MIGRATION id: moves every saved dashboard's colors onto the
 * Leadhood palette. Each change is saved as a new version, so the old look is one
 * "restore" away. Safe to run twice (the recolor is idempotent; unchanged pages are skipped).
 */
@Injectable()
export class DashboardThemeMigrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DashboardThemeMigrationService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.DISABLE_DASHBOARD_THEME_MIGRATION === 'true') return;
    setImmediate(() => {
      void this.run();
    });
  }

  private async run(): Promise<void> {
    try {
      if (await this.redis.get(DONE_KEY)) return;
      // One instance runs it; the lock expires if that instance dies midway.
      if (!(await this.redis.setIfNotExists(LOCK_KEY, '1', 30 * 60))) return;
      const changed = await this.recolorAll();
      await this.redis.set(DONE_KEY, new Date().toISOString());
      this.logger.log(
        `Matched ${changed} custom dashboard(s) to the Leadhood theme`,
      );
    } catch (err) {
      this.logger.error(`Dashboard theme migration failed: ${err}`);
    }
  }

  private async recolorAll(): Promise<number> {
    const db = this.database.db;
    const rows = await db
      .select({
        id: customDashboards.id,
        html: customDashboards.html,
        version: customDashboards.version,
      })
      .from(customDashboards)
      .where(isNull(customDashboards.deletedAt));
    let changed = 0;
    for (const row of rows) {
      const html = applyDashboardTheme(row.html);
      if (html === row.html) continue;
      const next = row.version + 1;
      // A dashboard edited at the same moment fails its own insert; the rest carry on.
      try {
        await db.transaction(async (tx) => {
          await tx.insert(customDashboardVersions).values({
            dashboardId: row.id,
            version: next,
            html,
            note: 'Colors and fonts matched to the Leadhood theme',
            createdByUserId: null,
          });
          await tx
            .update(customDashboards)
            .set({ html, version: next, updatedAt: new Date() })
            .where(
              and(
                eq(customDashboards.id, row.id),
                eq(customDashboards.version, row.version),
              ),
            );
          await tx
            .delete(customDashboardVersions)
            .where(
              and(
                eq(customDashboardVersions.dashboardId, row.id),
                lt(customDashboardVersions.version, next - MAX_VERSIONS + 1),
              ),
            );
        });
        changed++;
      } catch (err) {
        this.logger.warn(`Could not recolor dashboard ${row.id}: ${err}`);
      }
    }
    return changed;
  }
}
