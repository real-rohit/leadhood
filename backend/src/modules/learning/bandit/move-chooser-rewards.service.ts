import {
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { appendLedgerEvent } from '../../ledger/ledger-outbox.util.js';
import { LearningCandidatesService } from '../learning-candidates.service.js';
import {
  bucketKeys,
  decideRewards,
  discountWeight,
  effectOf,
  rewardContribution,
  shouldPause,
  type StatRow,
} from './bandit-core.util.js';
import { MoveChooserRepository } from './move-chooser.repository.js';
import {
  assertPersonOwnerOrAdmin,
  MoveChooserSettingsService,
} from './move-chooser-settings.service.js';
import type { MoveChooserActor } from './move-chooser.types.js';

const TICK_MS = 60 * 60_000;

export interface RewardRunSummary {
  groups: number;
  choicesScored: number;
  effectsFed: number;
  paused: Array<{ groupId: string; itemId: string; harms: number }>;
}

/**
 * The reward job (hourly; off with DISABLE_BACKGROUND_WORKERS or under tests). For every choice it
 * recomputes the fast and slow rewards from the canonical tables and the ledger (so a late outcome
 * updates the same chat's choice), rebuilds each group's discounted posteriors from scratch, pauses an
 * approach whose recent hard-limit failures / hand-overs reach the threshold, and sends helped / hurt
 * once per choice to P9's item counters. Idempotent: a second run on the same data changes nothing.
 */
@Injectable()
export class MoveChooserRewardsService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(MoveChooserRewardsService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly repo: MoveChooserRepository,
    private readonly settings: MoveChooserSettingsService,
    private readonly learning: LearningCandidatesService,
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

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const org of await this.repo.orgsWithChooserOn()) {
        try {
          const s = await this.settings.get(org);
          if (s.active) await this.runOrg(org);
        } catch (err: any) {
          this.logger.warn(
            `move chooser rewards for ${org}: ${err?.message || err}`,
          );
        }
      }
    } finally {
      this.busy = false;
    }
  }

  /** "Recompute now" for an owner or admin (API / MCP). */
  async runNow(actor: MoveChooserActor) {
    assertPersonOwnerOrAdmin(actor);
    const s = await this.settings.get(actor.organizationId);
    if (!s.learningOn)
      throw new ForbiddenException(
        'AI training is not switched on for this business yet. A Leadhood admin can switch it on.',
      );
    return this.runOrg(actor.organizationId);
  }

  async runOrg(org: string, now = new Date()): Promise<RewardRunSummary> {
    const s = await this.settings.get(org);
    const groups = await this.repo.groups(org);
    const summary: RewardRunSummary = {
      groups: groups.length,
      choicesScored: 0,
      effectsFed: 0,
      paused: [],
    };
    const recomputeAfter = now.getTime() - (s.slowWindowDays + 2) * 86400_000;
    for (const g of groups) {
      const choices = await this.repo.choicesOfGroup(org, g.id);
      for (const c of choices) {
        const chosenAt = new Date(c.chosenAt);
        // Choices older than the slow window (+2 days) are final once scored.
        if (c.rewardComputedAt && chosenAt.getTime() < recomputeAfter) {
          summary.effectsFed += await this.feedEffect(org, c);
          continue;
        }
        const endAt = c.supersededAt ? new Date(c.supersededAt) : null;
        const signals = await this.repo.signals(org, {
          conversationId: c.conversationId,
          leadId: c.leadId ?? null,
          from: chosenAt,
          to: endAt,
          turnIds: c.turnIds ?? [],
          lastServedAt: new Date(c.lastServedAt),
        });
        const r = decideRewards({
          now,
          chosenAt,
          endAt,
          fastWindowHours: s.fastWindowHours,
          slowWindowDays: s.slowWindowDays,
          signals,
        });
        await this.repo.saveRewards(org, c.id, r);
        Object.assign(c, r, { slowValue: r.slowValue });
        summary.choicesScored++;
        summary.effectsFed += await this.feedEffect(org, c);
      }

      // Posteriors: Beta(1, 1) prior + discounted evidence, at every bucket level.
      const acc = new Map<string, StatRow>();
      for (const c of choices) {
        const ageDays =
          (now.getTime() - new Date(c.chosenAt).getTime()) / 86400_000;
        const k = rewardContribution(
          {
            fastReward: c.fastReward,
            slowReward: c.slowReward,
            harmCount: c.harmCount ?? 0,
          },
          discountWeight(ageDays, s.halfLifeDays),
        );
        if (!k.observed) continue;
        for (const b of bucketKeys(c.bucket ?? {})) {
          const id = `${c.chosenItemId}|${b.key}`;
          const row = acc.get(id) ?? {
            itemId: c.chosenItemId,
            bucketKey: b.key,
            bucketLevel: b.level,
            alpha: 1,
            beta: 1,
            chats: 0,
          };
          row.alpha += k.a;
          row.beta += k.b;
          row.chats += 1;
          acc.set(id, row);
        }
      }
      await this.repo.replaceStats(org, g.id, [...acc.values()]);

      // Guard rail: pause an approach with too many recent harms (a person reviews and resumes it).
      if (g.status === 'active')
        for (const m of g.members) {
          if (m.pausedAt) continue;
          const harms =
            (await this.repo.recentHarms(org, g.id, m.resumedAt))[m.itemId] ??
            0;
          if (!shouldPause(harms, s.pauseAfterHarms)) continue;
          await this.repo.setPaused(org, m.id, {
            reason: `Paused for review: ${harms} hard-limit failures or hand-overs in the last 30 days`,
          });
          summary.paused.push({ groupId: g.id, itemId: m.itemId, harms });
          await appendLedgerEvent(this.repo.db, {
            organizationId: org,
            type: 'learning_change',
            actorKind: 'system',
            sourceRef: `move_alternative_groups:${g.id}`,
            payload: {
              action: 'move_chooser.arm_paused',
              itemId: m.itemId,
              harms,
            },
            dedupeKey: `learning_change:move_chooser.arm_paused:${m.id}:${now.getTime()}`,
          });
        }
    }
    return summary;
  }

  /** helped / hurt to P9 once per choice (claimed first, released if P9 fails). */
  private async feedEffect(org: string, c: any): Promise<number> {
    if (c.effectFed) return 0;
    const effect = effectOf({
      slowReward: c.slowReward,
      harmCount: c.harmCount ?? 0,
    });
    if (!effect) return 0;
    if (!(await this.repo.claimEffect(org, c.id, effect))) return 0;
    try {
      await this.learning.recordEffect(org, c.chosenItemId, effect);
      c.effectFed = effect;
      return 1;
    } catch (err: any) {
      await this.repo.releaseEffect(org, c.id);
      this.logger.warn(`helped/hurt not recorded: ${err?.message || err}`);
      return 0;
    }
  }
}
