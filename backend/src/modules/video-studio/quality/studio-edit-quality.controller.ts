import { Body, Controller, Get, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../../shared/auth/decorators/is-super-admin.decorator.js';
import { publicModels, VIDEO_PROVIDER_LABELS } from '../providers/price-table.js';
import { CLIP_TIER_LABELS, STUDIO_CLIP_TIER_IDS } from '../tiers/studio-tiers.util.js';
import type { StudioVideoProviderId } from '../studio.types.js';
import { StudioEditQualityService } from './studio-edit-quality.service.js';
import { EDIT_QUALITY_LABELS } from './studio-edit-quality.util.js';

const userIdOf = (req: any): string | null => req.user?.userId ?? req.user?.id ?? null;

/** AI video engines a quality can use: the Studio quality tiers, then single provider models. */
function videoOptions() {
  const out: Array<{ value: string; label: string; usdPerSecond: number | null }> = STUDIO_CLIP_TIER_IDS.map((id) => ({
    value: `tier:${id}`,
    label: `Studio tier: ${CLIP_TIER_LABELS[id]}`,
    usdPerSecond: null,
  }));
  for (const provider of Object.keys(VIDEO_PROVIDER_LABELS) as StudioVideoProviderId[]) {
    if (provider === 'tier' || provider === 'mock' || provider === 'heygen' || provider === 'flow') continue;
    for (const m of publicModels(provider)) {
      out.push({
        value: `${provider}:${m.id}`,
        label: `${VIDEO_PROVIDER_LABELS[provider] ?? provider} · ${m.label}`,
        usdPerSecond: m.usdPerSecond,
      });
    }
  }
  return out;
}

/**
 * System Console → AI platform → Edit quality: which AI models do High quality, Medium quality
 * and Fast & low cost. Super Admin only (403 for anyone else, even with the URL).
 */
@Controller('admin/ai-platform/edit-quality')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminStudioEditQualityController {
  constructor(private readonly quality: StudioEditQualityService) {}

  private async view() {
    return { config: await this.quality.config(), labels: EDIT_QUALITY_LABELS, videoOptions: videoOptions() };
  }

  @Get()
  get() {
    return this.view();
  }

  /** { defaultQuality, tiers: [{ id, enabled, scriptModel, planningModel, imageModel, video }] } */
  @Put()
  async save(@Request() req: any, @Body() body: Record<string, unknown>) {
    await this.quality.save(body ?? {}, userIdOf(req));
    return this.view();
  }
}
