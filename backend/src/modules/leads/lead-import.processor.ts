import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  organizationMemberships,
  users,
} from '../../core/database/schema/index.js';
import { LeadsService } from './leads.service.js';
import {
  LEAD_IMPORT_QUEUE,
  LeadImportJobData,
  LeadImportJobsService,
  LeadImportProgress,
} from './lead-import-jobs.service.js';

type ChunkResult = Awaited<ReturnType<LeadsService['importLeads']>>;
type ImportResult = {
  dryRun: boolean;
  summary: ChunkResult['summary'];
  preview: ChunkResult['preview'];
};

// Avoid replaying partly committed imports automatically after a crash. Progress
// reports committed rows; a new upload safely skips existing phones.
@Processor(LEAD_IMPORT_QUEUE, {
  concurrency: 1,
  maxStalledCount: 0,
  lockDuration: 120000,
})
export class LeadImportProcessor extends WorkerHost {
  constructor(
    private readonly imports: LeadImportJobsService,
    private readonly leads: LeadsService,
    private readonly database: DatabaseService,
  ) {
    super();
  }

  async process(job: Job<LeadImportJobData>) {
    const {
      sessionId,
      organizationId,
      userId,
      options,
      totalRows,
      dryRun,
      chunks,
    } = job.data;
    const seenInFile = new Map<string, number>();
    const previewAssignedCounts: Record<string, number> = {};
    let result: ImportResult | undefined;
    let processed = 0;
    let assignmentOffset = 0;
    const agents = new Map<
      string,
      { agentId: string; name: string; count: number }
    >();
    const newSegments = new Set<string>();
    const progress = async (partial = 0, created = 0) =>
      job.updateProgress({
        phase: dryRun ? 'checking' : 'importing',
        total: totalRows,
        processed: processed + partial,
        created: (result?.summary.created ?? 0) + created,
      } satisfies LeadImportProgress);
    try {
      await progress();
      for (let index = 0; index < chunks; index++) {
        // Re-read current membership for each chunk, never trust a queued stale role.
        const [member] = await this.database.db
          .select({ role: organizationMemberships.role })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(users.id, userId),
              eq(users.status, 'active'),
              isNull(users.deletedAt),
            ),
          )
          .limit(1);
        if (!member)
          throw new Error(
            'Import account is no longer active in this organization.',
          );
        const rows = await this.imports.chunk(sessionId, index);
        const chunk = await this.leads.importLeads(
          organizationId,
          userId,
          { ...options, rows, dryRun },
          { userId, role: member.role },
          {
            indexOffset: processed,
            seenInFile,
            assignmentOffset,
            previewAssignedCounts,
            newSegmentLabels: newSegments,
            onProgress: progress,
          },
        );
        for (const agent of chunk.summary.autoAssignedByAgent) {
          const prior = agents.get(agent.agentId);
          agents.set(agent.agentId, {
            ...agent,
            count: (prior?.count ?? 0) + agent.count,
          });
        }
        if (!result) {
          result = {
            dryRun,
            summary: { ...chunk.summary },
            preview: [...chunk.preview],
          };
        } else {
          const counters = [
            'total',
            'ready',
            'invalid',
            'duplicate',
            'duplicateInFile',
            'willCreate',
            'created',
            'unassigned',
            'assigned',
            'segmentsCreated',
          ] as const;
          for (const key of counters) result.summary[key] += chunk.summary[key];
          result.preview.push(
            ...chunk.preview.slice(0, Math.max(0, 200 - result.preview.length)),
          );
          if (result.summary.segmentLabel !== chunk.summary.segmentLabel)
            result.summary.segmentLabel = 'Multiple lead types';
        }
        assignmentOffset += dryRun
          ? chunk.summary.willCreate
          : chunk.summary.created;
        processed += rows.length;
        await progress();
        // Yield between chunks so status requests and BullMQ lock renewal stay responsive.
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      if (!result) throw new Error('No rows were uploaded.');
      result.summary.autoAssignedByAgent = [...agents.values()];
      // Verification does not insert segment records, so each chunk sees them as new.
      if (dryRun) result.summary.segmentsCreated = newSegments.size;
      return {
        dryRun,
        summary: result.summary,
        preview: result.preview,
        previewTruncated: totalRows > result.preview.length,
      };
    } catch (error) {
      throw new UnrecoverableError(
        error instanceof Error ? error.message : 'Import failed',
      );
    }
  }
}
