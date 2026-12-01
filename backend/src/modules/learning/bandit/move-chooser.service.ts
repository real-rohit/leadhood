import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { auditLogs } from '../../../core/database/schema/audit_logs.js';
import { appendLedgerEvent } from '../../ledger/ledger-outbox.util.js';
import type { LearningActor } from '../contracts.js';
import { LearningCandidatesService } from '../learning-candidates.service.js';
import {
  bucketKeys,
  bucketLabel,
  bucketOf,
  chooseLevel,
  pickByProbability,
  posteriorMean,
  seededRng,
  servingProbabilities,
  verdictFor,
  wilson,
} from './bandit-core.util.js';
import {
  MoveChooserRepository,
  type GroupWithMembers,
} from './move-chooser.repository.js';
import {
  assertPersonOwnerOrAdmin,
  MoveChooserSettingsService,
} from './move-chooser-settings.service.js';
import type {
  ArmCounts,
  MoveChoiceView,
  MoveChooserActor,
  MoveChooserTurn,
  Verdict,
} from './move-chooser.types.js';

const WHEN_KEYS = [
  'customerType',
  'productFamily',
  'stage',
  'objection',
  'channel',
] as const;
const MAX_ARMS = 6;
const normWhen = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : '';

/**
 * The move chooser (chat brain v3, P13; spec docs/ai/top-seller-agent-deep-dive-2026-11.md §3.5).
 *
 * Per turn, `applyToTurn` takes the approved items brain v3 got from P9 and, for each group of
 * alternatives a person made, keeps exactly one: the one this chat already has (sticky), or a new pick
 * by discounted Thompson sampling with an exploration cap. Items outside a group pass through untouched.
 * Off (its own switch or learningV3) → the very same array comes back and nothing is read or written.
 *
 * It never invents, edits, approves or retires an item and never touches policies, tools or wording:
 * the only way an item leaves the playbook is a person promoting a winner through P9's retire path.
 */
@Injectable()
export class MoveChooserService {
  private readonly logger = new Logger(MoveChooserService.name);

  constructor(
    private readonly repo: MoveChooserRepository,
    readonly settings: MoveChooserSettingsService,
    private readonly learning: LearningCandidatesService,
  ) {}

  // ───────────────────────────── The turn ─────────────────────────────

  async applyToTurn<T extends { id: string }>(
    organizationId: string,
    turn: MoveChooserTurn<T>,
  ): Promise<{ items: T[]; choices: MoveChoiceView[] }> {
    const items = turn.items;
    const same = { items, choices: [] as MoveChoiceView[] };
    if (!organizationId || !turn.conversationId || !items?.length) return same;
    try {
      const s = await this.settings.get(organizationId);
      if (!s.active) return same;
      const present = new Set(items.map((i) => i.id));
      const groups = await this.repo.activeGroupsForItems(organizationId, [
        ...present,
      ]);
      if (!groups.length) return same;
      const drop = new Set<string>();
      const keep = new Set<string>();
      const choices: MoveChoiceView[] = [];
      const open = await this.repo.openChoices(
        organizationId,
        turn.conversationId,
        groups.map((g) => g.id),
      );
      for (const g of groups) {
        for (const m of g.members)
          if (present.has(m.itemId)) drop.add(m.itemId);
        // Arms: in this turn's items, still active in P9, not paused.
        const eligible = g.members
          .filter(
            (m) =>
              present.has(m.itemId) && m.itemStatus === 'active' && !m.pausedAt,
          )
          .map((m) => m.itemId);
        if (!eligible.length) continue;
        const existing = open.find((c) => c.groupId === g.id);
        if (eligible.length === 1) {
          // One arm left (the other paused or retired): no choice to make. A chat that had the other
          // arm stops being credited to it from now on.
          if (existing && existing.chosenItemId !== eligible[0])
            await this.repo.supersede(organizationId, existing.id);
          keep.add(eligible[0]);
          continue;
        }
        if (existing && eligible.includes(existing.chosenItemId)) {
          await this.repo.touchChoice(organizationId, existing.id, turn.turnId);
          keep.add(existing.chosenItemId);
          choices.push(this.view(existing, true));
          continue;
        }
        const picked = await this.choose(organizationId, g, eligible, turn, {
          capPercent: s.explorationCapPercent,
          minPerArm: s.minPerArm,
          supersedeId: existing?.id ?? null,
        });
        keep.add(picked.chosenItemId);
        choices.push(picked);
      }
      return {
        items: items.filter((i) => !drop.has(i.id) || keep.has(i.id)),
        choices,
      };
    } catch (err: any) {
      // Never break a customer turn: on any failure the brain gets what it gets today.
      this.logger.warn(`move chooser skipped: ${err?.message || err}`);
      return same;
    }
  }

  private async choose<T extends { id: string }>(
    org: string,
    g: GroupWithMembers,
    eligible: string[],
    turn: MoveChooserTurn<T>,
    o: { capPercent: number; minPerArm: number; supersedeId: string | null },
  ): Promise<MoveChoiceView> {
    const bucket = bucketOf(turn.situation ?? {});
    const stats = await this.repo.stats(org, g.id);
    const level = chooseLevel(stats, bucketKeys(bucket), eligible, o.minPerArm);
    const seed = turn.seed ?? `${turn.conversationId}:${g.id}`;
    const rng = seededRng(seed);
    const { probabilities, bestId } = servingProbabilities(level.arms, {
      cap: o.capPercent / 100,
      defaultId: g.defaultItemId,
      rng,
    });
    const chosen = pickByProbability(probabilities, eligible, rng());
    const { row, created } = await this.repo.insertChoice(
      org,
      {
        organizationId: org,
        groupId: g.id,
        conversationId: turn.conversationId!,
        leadId: turn.leadId ?? null,
        chosenItemId: chosen,
        bucket,
        bucketKey: level.key,
        bucketLevel: level.level,
        probabilities,
        explored: chosen !== bestId,
        seed,
        agentVersionId: turn.agentVersionId ?? null,
        firstTurnId: turn.turnId ?? null,
        turnIds: turn.turnId ? [turn.turnId] : [],
      },
      o.supersedeId,
    );
    if (created)
      await appendLedgerEvent(this.repo.db, {
        organizationId: org,
        type: 'move_choice',
        leadId: turn.leadId ?? null,
        conversationId: turn.conversationId!,
        actorKind: 'system',
        turnId: turn.turnId ?? null,
        agentVersionId: turn.agentVersionId ?? null,
        sourceRef: `move_choices:${row.id}`,
        payload: {
          groupId: g.id,
          itemId: chosen,
          bucketKey: level.key,
          bucketLevel: level.level,
          explored: chosen !== bestId,
          probabilities,
        },
        dedupeKey: `move_choice:${row.id}`,
      });
    return this.view(row, !created);
  }

  private view(r: any, sticky: boolean): MoveChoiceView {
    return {
      id: r.id,
      groupId: r.groupId,
      conversationId: r.conversationId,
      chosenItemId: r.chosenItemId,
      bucketKey: r.bucketKey,
      bucketLevel: r.bucketLevel,
      probabilities: r.probabilities ?? {},
      explored: !!r.explored,
      sticky,
    };
  }

  // ───────────────────────────── Groups (a person decides) ─────────────────────────────

  private async assertLearningOn(org: string) {
    const s = await this.settings.get(org);
    if (!s.learningOn)
      throw new ForbiddenException(
        'AI training is not switched on for this business yet. A Leadhood admin can switch it on.',
      );
  }

  /** Items of the live playbook (P9), by id. */
  private async liveItems(org: string) {
    const pb = await this.learning.listPlaybook(org);
    return new Map(pb.items.map((i) => [i.id, i]));
  }

  private checkAlternatives(itemIds: string[], live: Map<string, any>) {
    const items = itemIds.map((id) => live.get(id));
    if (items.some((i) => !i || i.status !== 'active'))
      throw new BadRequestException(
        'Only approved items in the live playbook can be alternatives',
      );
    const [first] = items;
    for (const i of items.slice(1)) {
      if (i.kind !== first.kind)
        throw new BadRequestException(
          'Alternatives must be the same kind of playbook item',
        );
      if (
        WHEN_KEYS.some(
          (k) => normWhen(i.when?.[k]) !== normWhen(first.when?.[k]),
        )
      )
        throw new BadRequestException(
          'Alternatives must apply to the same situation (same customer type, product family, stage, objection and channel)',
        );
    }
  }

  async createGroup(
    actor: MoveChooserActor,
    input: {
      name: string;
      note?: string | null;
      itemIds: string[];
      defaultItemId?: string | null;
    },
  ) {
    assertPersonOwnerOrAdmin(actor);
    const org = actor.organizationId;
    await this.assertLearningOn(org);
    const name = String(input?.name ?? '').trim();
    if (!name || name.length > 120)
      throw new BadRequestException(
        'Give the group a name of up to 120 characters',
      );
    const itemIds = [...new Set((input.itemIds ?? []).filter(Boolean))];
    if (itemIds.length < 2 || itemIds.length > MAX_ARMS)
      throw new BadRequestException(
        'Pick 2 to 6 approved items as alternatives',
      );
    this.checkAlternatives(itemIds, await this.liveItems(org));
    if ((await this.repo.groupedItemIds(org, itemIds)).length)
      throw new BadRequestException(
        'An item can be in one group of alternatives only',
      );
    const defaultItemId = input.defaultItemId ?? itemIds[0];
    if (!itemIds.includes(defaultItemId))
      throw new BadRequestException(
        'The default must be one of the alternatives',
      );
    const id = await this.repo.createGroup(org, {
      name,
      note: input.note?.trim() || null,
      itemIds,
      defaultItemId,
      createdBy: actor.userId,
    });
    await this.log(actor, 'group_created', id, { items: itemIds.length });
    return this.getGroup(org, id);
  }

  async updateGroup(
    actor: MoveChooserActor,
    groupId: string,
    patch: {
      name?: string;
      note?: string | null;
      addItemIds?: string[];
      removeItemIds?: string[];
      defaultItemId?: string;
      archive?: boolean;
    },
  ) {
    assertPersonOwnerOrAdmin(actor);
    const org = actor.organizationId;
    await this.assertLearningOn(org);
    const g = await this.groupOrThrow(org, groupId);
    if (g.status !== 'active')
      throw new BadRequestException('This group is closed');
    const name =
      patch.name === undefined ? undefined : String(patch.name).trim();
    if (name !== undefined && (!name || name.length > 120))
      throw new BadRequestException(
        'Give the group a name of up to 120 characters',
      );
    const current = g.members.map((m) => m.itemId);
    const add = [...new Set(patch.addItemIds ?? [])].filter(
      (id) => !current.includes(id),
    );
    const remove = [...new Set(patch.removeItemIds ?? [])].filter((id) =>
      current.includes(id),
    );
    const after = [...current.filter((id) => !remove.includes(id)), ...add];
    if (!patch.archive) {
      if (after.length < 2 || after.length > MAX_ARMS)
        throw new BadRequestException(
          'Pick 2 to 6 approved items as alternatives',
        );
      if (add.length) {
        this.checkAlternatives(
          after.filter((id) => !remove.includes(id)),
          await this.liveItems(org),
        );
        if ((await this.repo.groupedItemIds(org, add)).length)
          throw new BadRequestException(
            'An item can be in one group of alternatives only',
          );
      }
    }
    let defaultItemId = patch.defaultItemId;
    if (defaultItemId !== undefined && !after.includes(defaultItemId))
      throw new BadRequestException(
        'The default must be one of the alternatives',
      );
    if (
      defaultItemId === undefined &&
      g.defaultItemId &&
      remove.includes(g.defaultItemId)
    )
      defaultItemId = after[0];
    await this.repo.updateGroup(org, groupId, {
      name,
      note: patch.note === undefined ? undefined : patch.note?.trim() || null,
      status: patch.archive ? 'archived' : undefined,
      defaultItemId,
      addItemIds: patch.archive ? [] : add,
      removeItemIds: patch.archive ? [] : remove,
      addedBy: actor.userId,
    });
    await this.log(
      actor,
      patch.archive ? 'group_archived' : 'group_updated',
      groupId,
      {
        added: add.length,
        removed: remove.length,
      },
    );
    return this.getGroup(org, groupId);
  }

  /** A person checked a paused approach and lets it be served again. */
  async resumeArm(actor: MoveChooserActor, groupId: string, itemId: string) {
    assertPersonOwnerOrAdmin(actor);
    const org = actor.organizationId;
    const g = await this.groupOrThrow(org, groupId);
    const m = g.members.find((x) => x.itemId === itemId);
    if (!m) throw new NotFoundException('This item is not in the group');
    if (!m.pausedAt)
      throw new BadRequestException('This approach is not paused');
    await this.repo.setPaused(org, m.id, { resumedBy: actor.userId! });
    await this.log(actor, 'arm_resumed', groupId, { label: m.label });
    return this.getGroup(org, groupId);
  }

  /**
   * A person keeps the winner and retires the other alternatives through P9's retire path (owner /
   * admin, learningV3 on, a new agent version each). The chooser never does this by itself.
   */
  async promote(
    actor: MoveChooserActor,
    groupId: string,
    winnerItemId: string,
    reason?: string | null,
  ) {
    assertPersonOwnerOrAdmin(actor);
    const org = actor.organizationId;
    await this.assertLearningOn(org);
    const g = await this.groupOrThrow(org, groupId);
    if (g.status !== 'active')
      throw new BadRequestException('This group is closed');
    const winner = g.members.find((m) => m.itemId === winnerItemId);
    if (!winner) throw new NotFoundException('This item is not in the group');
    const report = await this.groupReport(org, g);
    const supportedByReport = report.buckets.some(
      (b) =>
        b.verdict.kind === 'better' && b.verdict.winnerItemId === winnerItemId,
    );
    const p9Actor: LearningActor = {
      organizationId: org,
      userId: actor.userId,
      role: actor.role,
      kind: actor.role === 'owner' ? 'owner' : 'staff',
    };
    const retired: string[] = [];
    for (const m of g.members) {
      if (m.itemId === winnerItemId || m.itemStatus !== 'active') continue;
      await this.learning.retireItem(
        p9Actor,
        m.itemId,
        reason?.trim() ||
          `Kept ${winner.label} from the alternatives "${g.name}"`,
      );
      retired.push(m.itemId);
    }
    await this.repo.updateGroup(org, groupId, {
      status: 'promoted',
      promotedItemId: winnerItemId,
      promotedBy: actor.userId,
    });
    await this.log(actor, 'winner_promoted', groupId, {
      winner: winner.label,
      retired: retired.length,
      supportedByReport,
    });
    return {
      group: await this.getGroup(org, groupId),
      retired,
      supportedByReport,
    };
  }

  // ───────────────────────────── Reading ─────────────────────────────

  private async groupOrThrow(org: string, groupId: string) {
    const [g] = await this.repo.groups(org, { groupId });
    if (!g) throw new NotFoundException('Group of alternatives not found');
    return g;
  }

  private groupView(g: GroupWithMembers) {
    return {
      id: g.id,
      name: g.name,
      note: g.note,
      status: g.status,
      defaultItemId: g.defaultItemId,
      promotedItemId: g.promotedItemId,
      promotedAt: g.promotedAt?.toISOString() ?? null,
      createdAt: new Date(g.createdAt).toISOString(),
      members: g.members.map((m) => ({
        itemId: m.itemId,
        label: m.label,
        doText: m.doText,
        kind: m.itemKind,
        itemStatus: m.itemStatus,
        paused: !!m.pausedAt,
        pausedAt: m.pausedAt?.toISOString() ?? null,
        pausedReason: m.pausedReason,
      })),
    };
  }

  async getGroup(org: string, groupId: string) {
    return this.groupView(await this.groupOrThrow(org, groupId));
  }

  async listGroups(org: string, status?: string[]) {
    return (await this.repo.groups(org, { status })).map((g) =>
      this.groupView(g),
    );
  }

  async choicesForConversation(org: string, conversationId: string) {
    return (await this.repo.choicesOfConversation(org, conversationId)).map(
      (r) => ({
        ...this.view(r, false),
        chosenAt: new Date(r.chosenAt).toISOString(),
        supersededAt: r.supersededAt
          ? new Date(r.supersededAt).toISOString()
          : null,
        turnsServed: r.turnsServed,
        fastReward: r.fastReward,
        slowReward: r.slowReward,
        slowKind: r.slowKind,
        harmCount: r.harmCount,
      }),
    );
  }

  /** Per group and bucket: counts, fast and slow rates with intervals, and a verdict only when earned. */
  async report(org: string, groupId?: string | null) {
    const s = await this.settings.get(org);
    const groups = await this.repo.groups(org, groupId ? { groupId } : {});
    if (groupId && !groups.length)
      throw new NotFoundException('Group of alternatives not found');
    return {
      settings: s,
      groups: await Promise.all(
        groups.map((g) => this.groupReport(org, g, s.minPerArm)),
      ),
    };
  }

  private async groupReport(
    org: string,
    g: GroupWithMembers,
    minPerArm?: number,
  ) {
    const min = minPerArm ?? (await this.settings.get(org)).minPerArm;
    const choices = await this.repo.choicesOfGroup(org, g.id);
    const stats = await this.repo.stats(org, g.id);
    const keyOf = (c: any) =>
      bucketKeys(c.bucket ?? {}).find((k) => k.level === 2)!.key;
    const bucketKeysSeen = ['all', ...new Set(choices.map(keyOf))].filter(
      (k, i, a) => a.indexOf(k) === i,
    );
    const since30 = Date.now() - 30 * 86400_000;
    const recent = choices.filter(
      (c) => new Date(c.chosenAt).getTime() > since30,
    );
    const buckets = bucketKeysSeen.map((key) => {
      const inBucket =
        key === 'all' ? choices : choices.filter((c) => keyOf(c) === key);
      const arms: ArmCounts[] = g.members.map((m) => {
        const cs = inBucket.filter((c) => c.chosenItemId === m.itemId);
        const fastDecided = cs.filter((c) => c.fastReward != null);
        const slowDecided = cs.filter((c) => c.slowReward != null);
        const fs = fastDecided.filter((c) => c.fastReward === 1).length;
        const ss = slowDecided.filter((c) => c.slowReward === 1).length;
        const st = stats.find(
          (x) => x.itemId === m.itemId && x.bucketKey === key,
        );
        return {
          itemId: m.itemId,
          label: m.label,
          chats: cs.length,
          fast: {
            successes: fs,
            decided: fastDecided.length,
            ...wilson(fs, fastDecided.length),
          },
          slow: {
            successes: ss,
            decided: slowDecided.length,
            ...wilson(ss, slowDecided.length),
            value: cs.reduce(
              (v, c) => v + (c.slowReward === 1 ? Number(c.slowValue) || 0 : 0),
              0,
            ),
          },
          harms: cs.reduce((h, c) => h + (c.harmCount || 0), 0),
          explored: cs.filter((c) => c.explored).length,
          posteriorMean: st
            ? Math.round(
                posteriorMean({
                  id: m.itemId,
                  alpha: st.alpha,
                  beta: st.beta,
                }) * 1000,
              ) / 1000
            : null,
          paused: !!m.pausedAt,
        };
      });
      const verdict: Verdict = verdictFor(arms, {
        minPerArm: min,
        bucketKey: key,
      });
      return {
        bucketKey: key,
        bucketLabel: bucketLabel(key),
        chats: inBucket.length,
        arms,
        verdict,
      };
    });
    return {
      group: this.groupView(g),
      chats: choices.length,
      exploredShareLast30Days: recent.length
        ? Math.round(
            (recent.filter((c) => c.explored).length / recent.length) * 1000,
          ) / 1000
        : null,
      buckets,
    };
  }

  // ───────────────────────────── Audit ─────────────────────────────

  private async log(
    actor: MoveChooserActor,
    action: string,
    groupId: string,
    details: Record<string, string | number | boolean | null>,
  ) {
    if (actor.userId && actor.kind !== 'ai' && actor.kind !== 'system') {
      try {
        await this.repo.db.insert(auditLogs).values({
          organizationId: actor.organizationId,
          userId: actor.userId,
          action: `learning.move_chooser.${action}`,
          resource: `move_alternative_groups:${groupId}`,
          metadata: { ...details, via: actor.via, role: actor.role },
        });
      } catch {
        /* the change itself already committed */
      }
    }
    await appendLedgerEvent(this.repo.db, {
      organizationId: actor.organizationId,
      type: 'learning_change',
      actorKind:
        actor.kind === 'ai'
          ? 'ai'
          : actor.kind === 'owner'
            ? 'owner'
            : actor.kind === 'system'
              ? 'system'
              : 'staff',
      actorId: actor.userId,
      sourceRef: `move_alternative_groups:${groupId}`,
      payload: { action: `move_chooser.${action}`, ...details },
      dedupeKey: `learning_change:move_chooser.${action}:${groupId}:${Date.now()}`,
    });
  }
}
