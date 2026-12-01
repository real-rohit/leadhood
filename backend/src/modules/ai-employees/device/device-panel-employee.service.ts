import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployees } from '../../../core/database/schema/ai_employees.js';
import { textRef, type ActorKind, type TextKind } from '../contracts.js';
import { JournalService } from '../journal/journal.service.js';
import { PANEL_EMPLOYEE_TEMPLATE } from './device.constants.js';

/**
 * The hidden `browser_panel` employee every panel run of one person belongs to (WS8 plan §7 step 2.2):
 * template `browser_panel`, sponsor = the person, phase live. Its journal also carries the device
 * lines (paired, online, offline, disconnected) once the employee exists, so there is no second log.
 *
 * The row is made only by R4's `RunEngineService.ensurePanelEmployee` (one per person per org, under
 * an advisory lock). R5 hides these rows in employee lists and counts.
 */
@Injectable()
export class DevicePanelEmployeeService {
  private readonly logger = new Logger(DevicePanelEmployeeService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly journal?: JournalService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async find(organizationId: string, userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: aiEmployees.id })
      .from(aiEmployees)
      .where(
        and(
          eq(aiEmployees.organizationId, organizationId),
          eq(aiEmployees.sponsorUserId, userId),
          eq(aiEmployees.template, PANEL_EMPLOYEE_TEMPLATE),
          isNull(aiEmployees.deletedAt),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /** The person's panel employee, made when their first panel task starts (never on pairing or for a journal line). */
  async ensure(organizationId: string, userId: string): Promise<string> {
    const engine = await this.engine();
    if (!engine) throw new Error('run engine not available');
    return engine.ensurePanelEmployee(organizationId, userId);
  }

  /** A device line in the person's panel-employee journal (kind `device`, R6). Never throws. */
  async journalDevice(input: {
    organizationId: string;
    userId: string;
    text: TextKind;
    params?: Record<string, string | number | boolean | null>;
    actorKind?: ActorKind;
    actorUserId?: string | null;
    deviceId: string;
    origin?: string;
  }): Promise<void> {
    if (!this.journal) return;
    try {
      // A device line never creates the employee: without one (no panel task yet) the line is
      // skipped; the device row keeps paired / last seen / revoked and why.
      const employeeId = await this.find(input.organizationId, input.userId);
      if (!employeeId) return;
      await this.journal.write({
        organizationId: input.organizationId,
        employeeId,
        kind: 'device',
        actorKind: input.actorKind ?? 'system',
        actorUserId: input.actorUserId ?? null,
        result: textRef(input.text, input.params),
        browser: { deviceId: input.deviceId, origin: input.origin ?? '' },
      });
    } catch (err) {
      this.logger.warn(`device journal line failed: ${String(err)}`);
    }
  }

  /** The run engine, loaded lazily (run-engine.service imports the device channel: no file cycle). */
  private async engine(): Promise<{ ensurePanelEmployee(organizationId: string, userId: string): Promise<string> } | null> {
    try {
      const { RunEngineService } = await import('../engine/run-engine.service.js');
      return this.moduleRef.get(RunEngineService, { strict: false });
    } catch {
      return null;
    }
  }
}
