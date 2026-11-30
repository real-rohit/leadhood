import { loadBusinessLine } from '../core/business-line.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { simRuns } from '../../../core/database/schema/index.js';
import { ClaudeProvider } from '../../ai/providers/claude.provider.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { providerApiKey } from '../../ai/utils/ai-service-routing.util.js';
import { withOrg } from '../../learning/learning-db.util.js';
import { claudeGraderClient } from '../core/claude-grader.client.js';
import { costUsd, GRADER_MODEL } from '../core/grader.js';
import type { GraderClient } from '../core/runner.js';
import { EvalReplyPathRegistry } from '../reply-path.registry.js';
import {
  PERSONA_BY_KEY,
  PERSONAS,
  SIMULATOR_CAVEAT,
  type Persona,
} from './personas.js';
import {
  CUSTOMER_MODEL,
  CUSTOMER_SCHEMA,
  customerPrompt,
  customerSystem,
  gradeSimulation,
  runSimulation,
  type CustomerModel,
} from './sim-runner.js';

export interface SimActor {
  userId: string | null;
  role: string;
  via: 'web' | 'mcp' | 'cli';
}

/** Hard ceiling per simulated conversation (USD). */
export const MAX_SIM_BUDGET_USD = 3;

function isOwnerOrAdmin(role: string) {
  const r = String(role || '').toLowerCase();
  return r === 'owner' || r === 'admin' || r === 'super_admin';
}

/**
 * Simulated customers (chat brain v3, P12): run a persona against any registered reply path and grade
 * the whole conversation. Spends AI money (reply path + customer model + grader), so starting is owner /
 * admin only. Results are a filter for bad ideas, never proof of good ones (SIMULATOR_CAVEAT).
 */
@Injectable()
export class SimService {
  private readonly logger = new Logger(SimService.name);
  /** Test hooks. */
  customerFactory: ((org: string) => Promise<CustomerModel>) | null = null;
  graderFactory: ((org: string) => Promise<GraderClient>) | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly paths: EvalReplyPathRegistry,
    private readonly aiCore: AiCoreService,
  ) {}

  personas() {
    return {
      caveat: SIMULATOR_CAVEAT,
      personas: PERSONAS.map((p) => ({
        key: p.key,
        label: p.label,
        basedOn: p.basedOn,
        opening: p.opening,
        stoppingRule: p.stoppingRule,
        maxTurns: p.maxTurns,
      })),
      replyPaths: this.paths.list().filter((p) => p.id !== 'recorded'),
    };
  }

  /** Rough cost before a run: reply path per turn + Haiku customer + one Sonnet grade. */
  estimate(personaKey: string, replyPath = 'brain_v3') {
    const { persona, path } = this.resolve(personaKey, replyPath);
    const sample = {
      id: 'x',
      pattern: 'skipped_question',
      alsoPatterns: [],
      source: 'ai_reply',
      mode: 'reply',
      language: null,
      history: [],
      customerTurn: [persona.opening],
      mustDo: [],
      mustNot: [],
      hardLimits: [],
      facts: [],
      recorded: { reply: '', delayMinutes: 0 },
    } as any;
    const replies = path.estimateReplyCostUsd(sample) * persona.maxTurns;
    const customer = 0.0006 * persona.maxTurns;
    const grade = 0.012;
    const r = (x: number) => Math.round(x * 1000) / 1000;
    return {
      persona: persona.key,
      replyPath: path.id,
      maxTurns: persona.maxTurns,
      replyUsd: r(replies),
      customerUsd: r(customer),
      graderUsd: grade,
      totalUsd: r(replies + customer + grade),
    };
  }

  private resolve(
    personaKey: string,
    replyPath: string,
  ): { persona: Persona; path: any } {
    const persona = PERSONA_BY_KEY.get(personaKey);
    if (!persona)
      throw new BadRequestException(
        'Unknown customer persona. Use one from the list.',
      );
    if (replyPath === 'recorded')
      throw new BadRequestException(
        'The recorded path cannot hold a conversation. Pick another reply path.',
      );
    const path = this.paths.get(replyPath);
    if (!path)
      throw new BadRequestException(
        'Unknown reply path. Use one from the overview list.',
      );
    return { persona, path };
  }

  private async claudeKey(org: string) {
    const settings = await this.aiCore.getSettings(org);
    const key =
      providerApiKey(settings, 'claude') || process.env.ANTHROPIC_API_KEY || '';
    if (!key)
      throw new BadRequestException(
        'A Claude API key is needed to grade (Settings → AI → Models).',
      );
    return key;
  }

  private async customerModel(org: string): Promise<CustomerModel> {
    if (this.customerFactory) return this.customerFactory(org);
    const provider = new ClaudeProvider({
      apiKey: await this.claudeKey(org),
      model: CUSTOMER_MODEL,
      effort: 'low',
    } as any);
    const businessLine = await loadBusinessLine(this.database.db, org);
    return {
      async next(p, transcript) {
        const res = await provider.generateStructured<any>(
          customerPrompt(transcript),
          CUSTOMER_SCHEMA as any,
          customerSystem(p, businessLine),
        );
        return {
          message:
            typeof res.data?.message === 'string' && res.data.message.trim()
              ? res.data.message.trim().slice(0, 1000)
              : null,
          state: [
            'continuing',
            'agreed_next_step',
            'gave_up',
            'silent',
          ].includes(res.data?.state)
            ? res.data.state
            : 'continuing',
          costUsd: costUsd(CUSTOMER_MODEL, res.usage),
        };
      },
    };
  }

  private async grader(org: string): Promise<GraderClient> {
    if (this.graderFactory) return this.graderFactory(org);
    return claudeGraderClient(await this.claudeKey(org));
  }

  /** Start one simulated conversation. Returns the run id at once; the conversation runs in the background. */
  async start(
    organizationId: string,
    actor: SimActor,
    input: {
      persona: string;
      replyPath?: string;
      maxTurns?: number;
      wait?: boolean;
    },
  ) {
    if (!isOwnerOrAdmin(actor.role) || !actor.userId)
      throw new ForbiddenException(
        'Only an owner or admin can run a simulated customer (it spends AI money).',
      );
    const { persona, path } = this.resolve(
      input.persona,
      input.replyPath || 'brain_v3',
    );
    const est = this.estimate(persona.key, path.id);
    if (est.totalUsd > MAX_SIM_BUDGET_USD)
      throw new BadRequestException(
        'This simulated conversation would cost more than 3 USD. Pick fewer turns.',
      );
    const [customer, grader] = await Promise.all([
      this.customerModel(organizationId),
      this.grader(organizationId),
    ]);
    const row = await withOrg(this.database.db, organizationId, async (tx) => {
      const [r] = await tx
        .insert(simRuns)
        .values({
          organizationId,
          persona: persona.key,
          replyPath: path.id,
          status: 'running',
          startedById: actor.userId,
          startedVia: actor.via,
        })
        .returning();
      return r;
    });
    const job = this.execute(
      organizationId,
      row.id,
      persona,
      path,
      customer,
      grader,
      input.maxTurns,
    );
    if (input.wait) await job;
    else void job;
    return input.wait
      ? this.get(organizationId, row.id)
      : { id: row.id, status: 'running', estimate: est };
  }

  private async execute(
    org: string,
    id: string,
    persona: Persona,
    path: any,
    customer: CustomerModel,
    grader: GraderClient,
    maxTurns?: number,
  ) {
    try {
      const sim = await runSimulation({
        organizationId: org,
        persona,
        path,
        customer,
        runId: id.slice(0, 8),
        maxTurns,
        budgetUsd: MAX_SIM_BUDGET_USD,
      });
      let grade: any = null;
      let graderCost = 0;
      if (sim.transcript.some((t) => t.role === 'ai')) {
        const g = await gradeSimulation(
          sim.transcript,
          grader,
          persona,
          await loadBusinessLine(this.database.db, org),
        );
        grade = g.grade;
        graderCost = costUsd(GRADER_MODEL, g.usage);
      }
      await withOrg(this.database.db, org, (tx) =>
        tx
          .update(simRuns)
          .set({
            status: sim.error ? 'failed' : 'done',
            turns: sim.turns,
            stopReason: sim.stopReason,
            transcript: sim.transcript,
            grade,
            score: grade?.score ?? null,
            costUsd: (
              sim.replyCostUsd +
              sim.customerCostUsd +
              graderCost
            ).toFixed(4),
            error: sim.error ?? null,
            finishedAt: new Date(),
          })
          .where(and(eq(simRuns.organizationId, org), eq(simRuns.id, id))),
      );
    } catch (err: any) {
      this.logger.warn(
        `simulated conversation ${id} failed: ${err?.message || err}`,
      );
      await withOrg(this.database.db, org, (tx) =>
        tx
          .update(simRuns)
          .set({
            status: 'failed',
            error: String(err?.message || err).slice(0, 500),
            finishedAt: new Date(),
          })
          .where(and(eq(simRuns.organizationId, org), eq(simRuns.id, id))),
      ).catch(() => undefined);
    }
  }

  async list(
    organizationId: string,
    opts: { persona?: string; limit?: number } = {},
  ) {
    return withOrg(this.database.db, organizationId, async (tx) => {
      const conds = [eq(simRuns.organizationId, organizationId)];
      if (opts.persona) conds.push(eq(simRuns.persona, opts.persona));
      const rows = await tx
        .select()
        .from(simRuns)
        .where(and(...conds))
        .orderBy(desc(simRuns.createdAt))
        .limit(Math.min(Math.max(1, opts.limit ?? 30), 100));
      return rows.map((r: any) => ({
        id: r.id,
        persona: r.persona,
        personaLabel: PERSONA_BY_KEY.get(r.persona)?.label ?? r.persona,
        replyPath: r.replyPath,
        status: r.status,
        turns: r.turns,
        stopReason: r.stopReason,
        score: r.score,
        costUsd: Number(r.costUsd),
        createdAt: r.createdAt,
        finishedAt: r.finishedAt,
      }));
    });
  }

  async get(organizationId: string, id: string) {
    const row = await withOrg(this.database.db, organizationId, async (tx) => {
      const [r] = await tx
        .select()
        .from(simRuns)
        .where(
          and(eq(simRuns.organizationId, organizationId), eq(simRuns.id, id)),
        )
        .limit(1);
      return r;
    });
    if (!row) throw new NotFoundException('Simulated conversation not found');
    return {
      id: row.id,
      persona: row.persona,
      personaLabel: PERSONA_BY_KEY.get(row.persona)?.label ?? row.persona,
      replyPath: row.replyPath,
      status: row.status,
      turns: row.turns,
      stopReason: row.stopReason,
      transcript: row.transcript,
      grade: row.grade,
      score: row.score,
      costUsd: Number(row.costUsd),
      error: row.error,
      caveat: SIMULATOR_CAVEAT,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
    };
  }
}
