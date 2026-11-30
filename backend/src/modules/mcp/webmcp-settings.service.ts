import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { resolveWebMcpSettings, type WebMcpSettings } from './webmcp.util.js';

@Injectable()
export class WebMcpSettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(organizationId: string): Promise<WebMcpSettings> {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveWebMcpSettings(org?.settings?.webMcp);
  }

  /** Changes only the fields given. */
  async update(
    organizationId: string,
    patch: Partial<WebMcpSettings>,
  ): Promise<WebMcpSettings> {
    const current = await this.get(organizationId);
    // A DTO instance carries every field, unset ones as undefined.
    const given = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    const next = resolveWebMcpSettings({ ...current, ...given });
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ webMcp: next })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return next;
  }
}
