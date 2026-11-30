import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  agentVersions,
  playbookItems,
} from '../../core/database/schema/learning.js';
import type {
  ApplicablePlaybook,
  BrainConfig,
  BrainConfigProvider,
  PlaybookItemView,
  PlaybookKind,
  PlaybookSituation,
} from './contracts.js';
import { withOrg } from './learning-db.util.js';
import {
  matchesSituation,
  pickServedVersion,
  rankItems,
} from './learning-rules.util.js';
import { itemWhen, toItemView } from './learning-views.util.js';

/**
 * Read side for the reply brain (P4). Serves whatever version exists, whatever the `learningV3` switch:
 * the switch gates teaching and approving, and only brain v3 (behind its own switch) reads this, so the
 * old reply path never sees it. Items come from the version snapshot by id (so a rollback serves the
 * old items exactly), never from the items' current status.
 */
@Injectable()
export class LearningProvidersService
  implements BrainConfigProvider, ApplicablePlaybook
{
  constructor(private readonly database: DatabaseService) {}

  private async servedVersion(
    tx: any,
    organizationId: string,
    opts: {
      conversationId?: string | null;
      mode?: 'live' | 'shadow';
      versionId?: string | null;
    },
  ): Promise<{ row: any; servedAs: BrainConfig['servedAs'] } | null> {
    const pick = async (where: any) =>
      (
        await tx
          .select()
          .from(agentVersions)
          .where(and(eq(agentVersions.organizationId, organizationId), where))
          .limit(1)
      )[0] ?? null;
    if (opts.versionId) {
      const row = await pick(eq(agentVersions.id, opts.versionId));
      return row
        ? { row, servedAs: row.status === 'shadow' ? 'shadow' : 'live' }
        : null;
    }
    if (opts.mode === 'shadow') {
      const row = await pick(eq(agentVersions.status, 'shadow'));
      return row ? { row, servedAs: 'shadow' } : null;
    }
    const live = await pick(eq(agentVersions.status, 'live'));
    if (!live) return null;
    if (pickServedVersion(live, opts.conversationId) === 'fallback') {
      const fb = await pick(eq(agentVersions.id, live.fallbackVersionId));
      if (fb) return { row: fb, servedAs: 'fallback' };
    }
    return { row: live, servedAs: 'live' };
  }

  private async items(tx: any, organizationId: string, ids: string[]) {
    if (!ids?.length) return [];
    return tx
      .select()
      .from(playbookItems)
      .where(
        and(
          eq(playbookItems.organizationId, organizationId),
          inArray(playbookItems.id, ids),
        ),
      );
  }

  async getConfig(
    organizationId: string,
    opts: { conversationId?: string | null; mode?: 'live' | 'shadow' } = {},
  ): Promise<BrainConfig | null> {
    return withOrg(this.database.db, organizationId, async (tx) => {
      const served = await this.servedVersion(tx, organizationId, opts);
      if (!served) return null;
      const v = served.row;
      const examples = (
        await this.items(tx, organizationId, v.exampleItemIds ?? [])
      ).map(toItemView);
      return {
        versionId: v.id,
        versionNo: v.versionNo,
        status: v.status === 'shadow' ? 'shadow' : 'live',
        servedAs: served.servedAs,
        briefing: v.briefing ?? '',
        handbook: (v.handbook ?? []).map((h: any) => ({
          topic: String(h.topic ?? ''),
          title: String(h.title ?? ''),
          body: String(h.body ?? ''),
        })),
        businessFacts: (v.businessFacts ?? []).map((f: any) => ({
          key: String(f.key ?? ''),
          value: String(f.value ?? ''),
        })),
        examples,
        activeItemIds: v.activeItemIds ?? [],
        policyVersionIds: v.policyVersionIds ?? [],
        model: v.model,
        effort: v.effort,
        rolloutPercent: v.rolloutPercent,
      };
    });
  }

  async forSituation(
    organizationId: string,
    situation: PlaybookSituation,
    opts: {
      conversationId?: string | null;
      versionId?: string | null;
      kinds?: PlaybookKind[];
      limit?: number;
    } = {},
  ): Promise<PlaybookItemView[]> {
    return withOrg(this.database.db, organizationId, async (tx) => {
      const served = await this.servedVersion(tx, organizationId, opts);
      if (!served) return [];
      const rows = await this.items(
        tx,
        organizationId,
        served.row.activeItemIds ?? [],
      );
      const matched = rows.filter(
        (r: any) =>
          (!opts.kinds?.length || opts.kinds.includes(r.kind)) &&
          matchesSituation(itemWhen(r), situation ?? {}),
      );
      const limit = Math.min(Math.max(1, opts.limit ?? 8), 40);
      return rankItems(matched.map((r: any) => ({ ...r, when: itemWhen(r) })))
        .slice(0, limit)
        .map(toItemView);
    });
  }
}
