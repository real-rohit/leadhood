import { Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import { processSteps } from '../../../core/database/schema/task_engine.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { orgDayBounds } from '../../tasks/utils/task-board.util.js';
import { OpsStockService } from '../forms/stock.service.js';
import { canSeeLowStock, factoryCountsSelect, factoryOrgWide, factoryTaskWhere } from './factory-today.util.js';

export interface FactoryToday {
  /** true = the whole factory (owner / admin / manager); false = only my slips. */
  orgWide: boolean;
  dueToday: number;
  late: number;
  blocked: number;
  doneToday: number;
  /** Steps with the most blocked slips (top 3). */
  blockedSteps: { stepId: string; name: string; count: number }[];
  /** Stock items at or under their reorder level; null when this member may not read stock. */
  lowStock: number | null;
  lowStockItems: { id: string; name: string }[];
}

/** Read only: the desktop "Factory today" widget (quantities, never money). */
@Injectable()
export class OpsFactoryTodayService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly stock: OpsStockService,
  ) {}

  async today(orgId: string, userId: string, role: string | undefined): Promise<FactoryToday> {
    const db = this.dbService.db;
    const now = new Date();
    const bounds = orgDayBounds(now, await loadOrgTimezone(db, orgId));
    const where = factoryTaskWhere(orgId, userId, role);
    const [counts] = await db.select(factoryCountsSelect(bounds, now)).from(tasks).where(where);
    const stepRows = await db
      .select({ stepId: processSteps.id, name: processSteps.name, count: sql<number>`count(*)::int` })
      .from(tasks)
      .innerJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .where(and(where, sql`${tasks.status}::text = 'blocked'`))
      .groupBy(processSteps.id, processSteps.name)
      .orderBy(desc(sql`count(*)`))
      .limit(3);
    let lowStock: number | null = null;
    let lowStockItems: { id: string; name: string }[] = [];
    if (canSeeLowStock(role)) {
      const low = await this.stock.lowStock(orgId).catch(() => null);
      if (low) {
        lowStock = low.length;
        lowStockItems = low.slice(0, 3).map((i: any) => ({ id: String(i.id), name: String(i.name ?? '') }));
      }
    }
    return {
      orgWide: factoryOrgWide(role),
      dueToday: Number(counts?.dueToday ?? 0),
      late: Number(counts?.late ?? 0),
      blocked: Number(counts?.blocked ?? 0),
      doneToday: Number(counts?.doneToday ?? 0),
      blockedSteps: stepRows.map((r: any) => ({ stepId: r.stepId, name: r.name, count: Number(r.count) })),
      lowStock,
      lowStockItems,
    };
  }
}
