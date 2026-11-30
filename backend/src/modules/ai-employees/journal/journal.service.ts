import { Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  aiEmployeeJournal,
  aiEmployeeReadLog,
} from '../../../core/database/schema/index.js';
import type {
  JournalEntry,
  JournalRowRef,
  JournalWriter,
} from '../contracts.js';
import {
  chainHash,
  normalizeJson,
  rowDigest,
  verifyChainRows,
  type ChainBreak,
  type JournalDigestFields,
} from './journal-chain.util.js';

/** Rows checked per query by `verifyChain` (keeps memory flat on a long chain). */
const VERIFY_PAGE = 2000;

/**
 * Append-only, hash-chained action journal (`ai_employee_journal`) and the unchained read log.
 *
 * - `write` takes a per-employee advisory lock for the transaction, reads the last hash and inserts
 *   the next row (`hash = sha256(prev_hash + row_digest)`), so concurrent writers of one employee
 *   always form one chain. The table's trigger blocks UPDATE / DELETE / TRUNCATE.
 * - `logRead` writes a T0 read to `ai_employee_read_log` (never chained, kept 1 year).
 * - `verifyChain` recomputes one employee's chain (the nightly check in JournalVerifyService).
 *
 * `write` throws when the row cannot be stored: the policy gate treats that as a deny (an action
 * that cannot be journaled does not run).
 */
@Injectable()
export class JournalService implements JournalWriter {
  private readonly logger = new Logger(JournalService.name);

  constructor(private readonly database: DatabaseService) {}

  async write(entry: JournalEntry): Promise<JournalRowRef | null> {
    const fields = this.fieldsOf(entry, new Date());
    return this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('ai_employee_journal'), hashtext(${entry.employeeId}))`,
      );
      const [last] = await tx
        .select({ hash: aiEmployeeJournal.hash })
        .from(aiEmployeeJournal)
        .where(
          and(
            eq(aiEmployeeJournal.organizationId, entry.organizationId),
            eq(aiEmployeeJournal.employeeId, entry.employeeId),
          ),
        )
        .orderBy(desc(aiEmployeeJournal.seq))
        .limit(1);
      const prevHash = last?.hash ?? null;
      const digest = rowDigest(fields);
      const [row] = await tx
        .insert(aiEmployeeJournal)
        .values({
          organizationId: fields.organizationId,
          employeeId: fields.employeeId,
          runId: fields.runId,
          stepNo: fields.stepNo,
          actorKind: fields.actorKind,
          actorUserId: fields.actorUserId,
          kind: fields.kind,
          tool: fields.tool,
          tier: fields.tier,
          grantId: fields.grantId,
          holdId: fields.holdId,
          leadId: fields.leadId,
          argsHash: fields.argsHash,
          before: fields.before,
          after: fields.after,
          result: fields.result as never,
          undo: fields.undo as never,
          rowDigest: digest,
          prevHash,
          hash: chainHash(prevHash, digest),
          createdAt: fields.createdAt as Date,
        })
        .returning({
          id: aiEmployeeJournal.id,
          seq: aiEmployeeJournal.seq,
          hash: aiEmployeeJournal.hash,
        });
      return row ?? null;
    });
  }

  async logRead(entry: Parameters<JournalWriter['logRead']>[0]): Promise<void> {
    try {
      await this.database.db.insert(aiEmployeeReadLog).values({
        organizationId: entry.organizationId,
        employeeId: entry.employeeId,
        tool: entry.tool,
        runId: entry.runId ?? null,
        stepNo: entry.stepNo ?? null,
        leadId: entry.leadId ?? null,
        argsHash: entry.argsHash ?? null,
        rowCount: entry.rowCount ?? null,
      });
    } catch (err) {
      // The read log is an audit aid, not a guard: a failed insert never blocks a read.
      this.logger.warn(
        `AI employee read log insert failed: ${(err as Error)?.message}`,
      );
    }
  }

  /** Recomputes one employee's chain; null when it holds. */
  async verifyChain(
    organizationId: string,
    employeeId: string,
  ): Promise<ChainBreak | null> {
    let afterSeq = 0;
    let prevHash: string | null = null;
    for (;;) {
      const rows = await this.database.db
        .select()
        .from(aiEmployeeJournal)
        .where(
          and(
            eq(aiEmployeeJournal.organizationId, organizationId),
            eq(aiEmployeeJournal.employeeId, employeeId),
            gt(aiEmployeeJournal.seq, afterSeq),
          ),
        )
        .orderBy(asc(aiEmployeeJournal.seq))
        .limit(VERIFY_PAGE);
      if (!rows.length) return null;
      const broken = verifyChainRows(rows, prevHash);
      if (broken) return broken;
      prevHash = rows[rows.length - 1].hash;
      afterSeq = rows[rows.length - 1].seq;
      if (rows.length < VERIFY_PAGE) return null;
    }
  }

  private fieldsOf(entry: JournalEntry, createdAt: Date): JournalDigestFields {
    // A browser_* call keeps its device and site inside `after` (no column), so the digest covers it.
    let after: unknown = entry.after;
    if (entry.browser) {
      const base =
        after && typeof after === 'object' && !Array.isArray(after)
          ? (after as Record<string, unknown>)
          : after === undefined || after === null
            ? {}
            : { value: after };
      after = { ...base, _browser: entry.browser };
    }
    return {
      organizationId: entry.organizationId,
      employeeId: entry.employeeId,
      runId: entry.runId ?? null,
      stepNo: entry.stepNo ?? null,
      actorKind: entry.actorKind,
      actorUserId: entry.actorUserId ?? null,
      kind: entry.kind,
      tool: entry.tool ?? null,
      tier: entry.tier ?? null,
      grantId: entry.grantId ?? null,
      holdId: entry.holdId ?? null,
      leadId: entry.leadId ?? null,
      argsHash: entry.argsHash ?? null,
      before: normalizeJson(entry.before),
      after: normalizeJson(after),
      result: normalizeJson(entry.result),
      undo: normalizeJson(entry.undo),
      createdAt,
    };
  }
}
