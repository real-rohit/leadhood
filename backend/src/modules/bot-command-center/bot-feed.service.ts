import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  aiEmployees,
  aiEmployeeMessages,
  aiEmployeeRuns,
} from '../../core/database/schema/ai_employees.js';
import { aiEmployeeRunSteps } from '../../core/database/schema/ai_employees_v2.js';
import { aiUsageLogs } from '../../core/database/schema/ai.js';
import { aiDecisionTraces } from '../../core/database/schema/ai_training.js';
import { messages } from '../../core/database/schema/conversations.js';
import {
  botTaskRetries,
  botThreadMessages,
} from '../../core/database/schema/bot_command_center.js';

/** One line of the live river. */
export type BotFeedEvent = {
  id: string;
  kind:
    | 'ai_call'
    | 'tool_call'
    | 'run'
    | 'chat'
    | 'sales_bot'
    | 'thread'
    | 'watchdog';
  at: string;
  organizationId: string | null;
  employeeId: string | null;
  employeeName?: string | null;
  runId: string | null;
  title: string;
  detail?: string;
  status?: string | null;
  model?: string | null;
  provider?: string | null;
  tokens?: number;
  credits?: number;
  usd?: number;
  latencyMs?: number;
  threadId?: string | null;
  conversationId?: string | null;
};

export type FeedCursor = { at: string };

const clip = (v: unknown, n = 280): string => {
  const s = typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n)}…` : s;
};
const iso = (d: Date | string | null | undefined) =>
  d ? new Date(d).toISOString() : new Date().toISOString();
const PER_KIND = 60;

/**
 * Reads what every bot did after a time, from the tables the bots already write (AI call log, run
 * steps, runs, employee threads, sales bot decision traces, command center threads, watchdog).
 * No write path changes: the live view is a reader, so it can never slow a bot down.
 */
@Injectable()
export class BotFeedService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /** The newest `limit` events (page open). */
  async recent(limit = 80): Promise<BotFeedEvent[]> {
    const since = new Date(Date.now() - 6 * 3600_000);
    const all = await this.since(since, Math.min(limit, 200));
    return all.slice(-limit);
  }

  /** Every event after `since`, oldest first. */
  async since(since: Date, perKind = PER_KIND): Promise<BotFeedEvent[]> {
    const db = this.db;
    const [
      calls,
      stepsClaimed,
      stepsDone,
      runsStarted,
      runsFinished,
      chats,
      traces,
      thread,
      retries,
    ] = await Promise.all([
      db
        .select({
          id: aiUsageLogs.id,
          org: aiUsageLogs.organizationId,
          emp: aiUsageLogs.employeeId,
          run: aiUsageLogs.runId,
          model: aiUsageLogs.model,
          provider: aiUsageLogs.provider,
          op: aiUsageLogs.operationType,
          tokens: aiUsageLogs.totalTokens,
          credits: aiUsageLogs.credits,
          usd: aiUsageLogs.costEstimate,
          latency: aiUsageLogs.latencyMs,
          finish: aiUsageLogs.finishReason,
          conv: aiUsageLogs.conversationId,
          at: aiUsageLogs.createdAt,
        })
        .from(aiUsageLogs)
        .where(gt(aiUsageLogs.createdAt, since))
        .orderBy(desc(aiUsageLogs.createdAt))
        .limit(perKind),
      db
        .select({
          id: aiEmployeeRunSteps.id,
          org: aiEmployeeRunSteps.organizationId,
          emp: aiEmployeeRunSteps.employeeId,
          run: aiEmployeeRunSteps.runId,
          tool: aiEmployeeRunSteps.tool,
          args: aiEmployeeRunSteps.args,
          status: aiEmployeeRunSteps.status,
          at: aiEmployeeRunSteps.claimedAt,
        })
        .from(aiEmployeeRunSteps)
        .where(gt(aiEmployeeRunSteps.claimedAt, since))
        .orderBy(desc(aiEmployeeRunSteps.claimedAt))
        .limit(perKind),
      db
        .select({
          id: aiEmployeeRunSteps.id,
          org: aiEmployeeRunSteps.organizationId,
          emp: aiEmployeeRunSteps.employeeId,
          run: aiEmployeeRunSteps.runId,
          tool: aiEmployeeRunSteps.tool,
          result: aiEmployeeRunSteps.result,
          error: aiEmployeeRunSteps.error,
          status: aiEmployeeRunSteps.status,
          at: aiEmployeeRunSteps.finishedAt,
        })
        .from(aiEmployeeRunSteps)
        .where(gt(aiEmployeeRunSteps.finishedAt, since))
        .orderBy(desc(aiEmployeeRunSteps.finishedAt))
        .limit(perKind),
      db
        .select({
          id: aiEmployeeRuns.id,
          org: aiEmployeeRuns.organizationId,
          emp: aiEmployeeRuns.employeeId,
          trigger: aiEmployeeRuns.trigger,
          duty: aiEmployeeRuns.dutyKind,
          status: aiEmployeeRuns.status,
          at: aiEmployeeRuns.startedAt,
        })
        .from(aiEmployeeRuns)
        .where(gt(aiEmployeeRuns.startedAt, since))
        .orderBy(desc(aiEmployeeRuns.startedAt))
        .limit(perKind),
      db
        .select({
          id: aiEmployeeRuns.id,
          org: aiEmployeeRuns.organizationId,
          emp: aiEmployeeRuns.employeeId,
          duty: aiEmployeeRuns.dutyKind,
          status: aiEmployeeRuns.status,
          cost: aiEmployeeRuns.costUsd,
          tokens: aiEmployeeRuns.tokensUsed,
          error: aiEmployeeRuns.error,
          outcome: aiEmployeeRuns.outcome,
          at: aiEmployeeRuns.finishedAt,
        })
        .from(aiEmployeeRuns)
        .where(gt(aiEmployeeRuns.finishedAt, since))
        .orderBy(desc(aiEmployeeRuns.finishedAt))
        .limit(perKind),
      db
        .select({
          id: aiEmployeeMessages.id,
          org: aiEmployeeMessages.organizationId,
          emp: aiEmployeeMessages.employeeId,
          run: aiEmployeeMessages.runId,
          role: aiEmployeeMessages.role,
          kind: aiEmployeeMessages.kind,
          text: aiEmployeeMessages.text,
          at: aiEmployeeMessages.createdAt,
        })
        .from(aiEmployeeMessages)
        .where(gt(aiEmployeeMessages.createdAt, since))
        .orderBy(desc(aiEmployeeMessages.createdAt))
        .limit(perKind),
      db
        .select({
          id: aiDecisionTraces.id,
          org: aiDecisionTraces.organizationId,
          conv: aiDecisionTraces.conversationId,
          intent: aiDecisionTraces.intent,
          rules: aiDecisionTraces.rulesUsed,
          tools: aiDecisionTraces.toolsCalled,
          text: messages.content,
          at: aiDecisionTraces.createdAt,
        })
        .from(aiDecisionTraces)
        .leftJoin(messages, eq(messages.id, aiDecisionTraces.messageId))
        .where(gt(aiDecisionTraces.createdAt, since))
        .orderBy(desc(aiDecisionTraces.createdAt))
        .limit(perKind),
      db
        .select({
          id: botThreadMessages.id,
          thread: botThreadMessages.threadId,
          role: botThreadMessages.role,
          text: botThreadMessages.text,
          status: botThreadMessages.status,
          run: botThreadMessages.runId,
          at: botThreadMessages.updatedAt,
        })
        .from(botThreadMessages)
        .where(gt(botThreadMessages.updatedAt, since))
        .orderBy(desc(botThreadMessages.updatedAt))
        .limit(perKind),
      db
        .select({
          id: botTaskRetries.id,
          org: botTaskRetries.organizationId,
          emp: botTaskRetries.employeeId,
          run: botTaskRetries.lastRunId,
          reason: botTaskRetries.reason,
          state: botTaskRetries.state,
          attempts: botTaskRetries.attempts,
          at: botTaskRetries.updatedAt,
        })
        .from(botTaskRetries)
        .where(gt(botTaskRetries.updatedAt, since))
        .orderBy(desc(botTaskRetries.updatedAt))
        .limit(perKind),
    ]);
    const out: BotFeedEvent[] = [];
    for (const c of calls)
      out.push({
        id: `call:${c.id}`,
        kind: c.conv && !c.emp ? 'sales_bot' : 'ai_call',
        at: iso(c.at),
        organizationId: c.org,
        employeeId: c.emp,
        runId: c.run,
        title: c.op,
        model: c.model,
        provider: c.provider,
        tokens: c.tokens,
        credits: Number(c.credits ?? 0),
        usd: Number(c.usd ?? 0),
        latencyMs: c.latency,
        status: c.finish,
        conversationId: c.conv,
      });
    for (const s of stepsClaimed)
      out.push({
        id: `step:${s.id}:c`,
        kind: 'tool_call',
        at: iso(s.at),
        organizationId: s.org,
        employeeId: s.emp,
        runId: s.run,
        title: s.tool,
        detail: clip(s.args),
        status: 'calling',
      });
    for (const s of stepsDone)
      out.push({
        id: `step:${s.id}:f`,
        kind: 'tool_call',
        at: iso(s.at),
        organizationId: s.org,
        employeeId: s.emp,
        runId: s.run,
        title: s.tool,
        detail: clip(s.error || s.result),
        status: s.status,
      });
    for (const r of runsStarted)
      out.push({
        id: `run:${r.id}:s`,
        kind: 'run',
        at: iso(r.at),
        organizationId: r.org,
        employeeId: r.emp,
        runId: r.id,
        title: `${r.trigger} · ${r.duty}`,
        status: 'started',
      });
    for (const r of runsFinished) {
      const o = (r.outcome ?? {}) as Record<string, unknown>;
      out.push({
        id: `run:${r.id}:f`,
        kind: 'run',
        at: iso(r.at),
        organizationId: r.org,
        employeeId: r.emp,
        runId: r.id,
        title: r.duty,
        detail: clip(r.error || o.summary || o.text || o.stopped),
        status: r.status,
        usd: r.cost,
        tokens: r.tokens,
      });
    }
    for (const m of chats)
      out.push({
        id: `msg:${m.id}`,
        kind: 'chat',
        at: iso(m.at),
        organizationId: m.org,
        employeeId: m.emp,
        runId: m.run,
        title: `${m.role} · ${m.kind}`,
        detail: clip(m.text),
      });
    for (const t of traces)
      out.push({
        id: `trace:${t.id}`,
        kind: 'sales_bot',
        at: iso(t.at),
        organizationId: t.org,
        employeeId: null,
        runId: null,
        title: t.intent || 'reply',
        detail: clip(t.text),
        status: [...(t.tools ?? [])].join(', ') || null,
        conversationId: t.conv,
      });
    for (const m of thread)
      out.push({
        id: `thread:${m.id}:${m.status}`,
        kind: 'thread',
        at: iso(m.at),
        organizationId: null,
        employeeId: null,
        runId: m.run,
        title: m.role,
        detail: clip(m.text),
        status: m.status,
        threadId: m.thread,
      });
    for (const r of retries)
      out.push({
        id: `retry:${r.id}:${r.state}:${r.attempts}`,
        kind: 'watchdog',
        at: iso(r.at),
        organizationId: r.org,
        employeeId: r.emp,
        runId: r.run,
        title: r.reason,
        status: r.state,
        detail: `attempt ${r.attempts}`,
      });
    out.sort((a, z) => a.at.localeCompare(z.at));
    await this.nameEmployees(out);
    return out;
  }

  private async nameEmployees(events: BotFeedEvent[]): Promise<void> {
    const ids = [
      ...new Set(
        events.map((e) => e.employeeId).filter((x): x is string => !!x),
      ),
    ];
    if (!ids.length) return;
    const rows = await this.db
      .select({ id: aiEmployees.id, name: aiEmployees.name })
      .from(aiEmployees)
      .where(inArray(aiEmployees.id, ids));
    const m = new Map(rows.map((r) => [r.id, r.name]));
    for (const e of events)
      if (e.employeeId) e.employeeName = m.get(e.employeeId) ?? null;
  }

  /** Newest time any source has (the live cursor starts here). */
  async latest(): Promise<Date> {
    const [r] = await this.db
      .execute<{ t: string | null }>(sql`SELECT now() AS t`)
      .then((x: any) => (x.rows ?? x) as Array<{ t: string | null }>);
    return r?.t ? new Date(r.t) : new Date();
  }

  /** Used by watchers: also tells whether a run is still live (for the UI's mood faces). */
  async liveRunIds(): Promise<string[]> {
    const rows = await this.db
      .select({ id: aiEmployeeRuns.id })
      .from(aiEmployeeRuns)
      .where(
        and(
          inArray(aiEmployeeRuns.status, [
            'queued',
            'running',
            'waiting_approval',
            'waiting_device',
          ]),
        ),
      )
      .limit(500);
    return rows.map((r) => r.id);
  }
}
