import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { nurtureChannelSettings } from '../../../core/database/schema/nurture.js';
import { eq } from 'drizzle-orm';

/** "" / "null" / "none" clear the bridge number; a uuid column rejects anything else that is not a uuid. */
export function normalizeBridgeInstanceId(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const v = String(value).trim();
  if (!v || ['null', 'none', 'off'].includes(v.toLowerCase())) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
    throw new BadRequestException('evolutionBridgeInstanceId must be a WhatsApp instance id, or null to remove it');
  }
  return v;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

@Injectable()
export class NurtureChannelSettingsService {
  private readonly logger = new Logger(NurtureChannelSettingsService.name);

  constructor(private readonly db: DatabaseService) {}

  async findOne(organizationId: string) {
    const [settings] = await this.db.db
      .select()
      .from(nurtureChannelSettings)
      .where(eq(nurtureChannelSettings.organizationId, organizationId))
      .limit(1);

    if (settings) {
      return settings;
    }

    // Initialize with default values if not exists
    try {
      const [newSettings] = await this.db.db
        .insert(nurtureChannelSettings)
        .values({
          organizationId,
          sessionKeeperEnabled: true,
          sessionKeeperMaxTouches: 3,
          sessionKeeperGapMinutes: 90,
          windowClosedAction: 'escalate_human',
          bridgeIntroTemplate: 'Hi{% if name %} {{name}}{% endif %} — continuing our chat about {{last_topic}}. {{body}}',
          playbookEnabled: false,
        })
        .returning();
      return newSettings;
    } catch (err: any) {
      // Handle race condition where another request created it concurrently
      this.logger.warn(`Race condition in channel settings creation: ${err.message}`);
      const [existing] = await this.db.db
        .select()
        .from(nurtureChannelSettings)
        .where(eq(nurtureChannelSettings.organizationId, organizationId))
        .limit(1);
      return existing;
    }
  }

  async update(
    organizationId: string,
    data: {
      sessionKeeperEnabled?: boolean;
      sessionKeeperMaxTouches?: number;
      sessionKeeperGapMinutes?: number;
      windowClosedAction?: string;
      evolutionBridgeInstanceId?: string | null;
      bridgeIntroTemplate?: string;
      playbookEnabled?: boolean;
      templateFollowupMaxPerSilence?: number;
      templateFollowupGapHours?: number;
    },
  ) {
    // Enforce get-or-create first
    await this.findOne(organizationId);
    const bridgeId = normalizeBridgeInstanceId(data.evolutionBridgeInstanceId);

    const [updated] = await this.db.db
      .update(nurtureChannelSettings)
      .set({
        ...data,
        ...(bridgeId !== undefined ? { evolutionBridgeInstanceId: bridgeId } : {}),
        // Paid template follow-ups: 0–10 per silence streak, 24h–14 days apart.
        ...(data.templateFollowupMaxPerSilence !== undefined
          ? { templateFollowupMaxPerSilence: clampInt(data.templateFollowupMaxPerSilence, 0, 10, 2) }
          : {}),
        ...(data.templateFollowupGapHours !== undefined
          ? { templateFollowupGapHours: clampInt(data.templateFollowupGapHours, 24, 336, 48) }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(nurtureChannelSettings.organizationId, organizationId))
      .returning();

    return updated;
  }
}
