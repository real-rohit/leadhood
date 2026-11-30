import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import {
  loadOrgTimezone,
  zonedParts,
} from '../../../shared/utils/org-timezone.util.js';
import { LEARNING_MODULE_KEY } from '../contracts.js';
import { BriefingTunerService } from './briefing-tuner.service.js';
import { ReflectorRepository } from './reflector.repository.js';
import { ReflectorService } from './reflector.service.js';
import { ReflectorSettingsService } from './reflector-settings.service.js';
import type { ReflectorSettings } from './reflector.types.js';

const TICK_MS = 15 * 60_000;
/** A weekly job does not run again within this time (a restart in the same hour does not repeat it). */
const MIN_GAP_MS = 6 * 86400_000;

/** Is the weekly slot now (pure, unit-tested)? */
export function isDue(
  s: Pick<ReflectorSettings, 'dayOfWeek' | 'hour'>,
  now: { weekday: number; hour: number },
  lastRunAt: Date | null,
  nowMs: number,
): boolean {
  if (now.weekday !== s.dayOfWeek || now.hour !== s.hour) return false;
  return !lastRunAt || nowMs - lastRunAt.getTime() >= MIN_GAP_MS;
}

/**
 * The weekly reflector and briefing-improvement runs. Off by default: an org runs only when it
 * switched the job on (settings.learningReflector.enabled / briefingRunEnabled) and the learning
 * switch (learningV3) is on. Never runs with DISABLE_BACKGROUND_WORKERS or under tests. Every tick
 * also settles finished regression probes.
 */
@Injectable()
export class ReflectorScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReflectorScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ReflectorRepository,
    private readonly settings: ReflectorSettingsService,
    private readonly reflector: ReflectorService,
    private readonly tuner: BriefingTunerService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(nowMs = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try {
      const orgs = new Set([
        ...(await this.repo.orgsWithJobOn('reflector')),
        ...(await this.repo.orgsWithJobOn('briefing')),
      ]);
      for (const org of orgs) {
        try {
          await this.tickOrg(org, nowMs);
        } catch (err: any) {
          this.logger.warn(`reflector job for ${org}: ${err?.message || err}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  async tickOrg(org: string, nowMs = Date.now()) {
    if (!(await orgModuleOn(this.database.db, org, LEARNING_MODULE_KEY)))
      return;
    await this.reflector.settleAll(org);
    const s = await this.settings.get(org);
    const tz = await loadOrgTimezone(this.database.db, org).catch(
      () => 'Asia/Kolkata',
    );
    const parts = zonedParts(new Date(nowMs), tz);
    const actor = {
      organizationId: org,
      userId: null,
      role: 'system',
      kind: 'system' as const,
      via: 'job' as const,
    };
    if (
      s.enabled &&
      isDue(s, parts, await this.repo.lastRunAt(org, 'reflector', false), nowMs)
    )
      await this.reflector.run(actor, { dryRun: false });
    if (
      s.briefingRunEnabled &&
      s.enabledById &&
      isDue(s, parts, await this.repo.lastRunAt(org, 'briefing', false), nowMs)
    )
      await this.tuner.run(actor, { dryRun: false });
  }
}
