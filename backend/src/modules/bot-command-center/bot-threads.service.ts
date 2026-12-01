import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { aiEmployees } from '../../core/database/schema/ai_employees.js';
import {
  botThreadAgents,
  botThreadMessages,
  botThreads,
} from '../../core/database/schema/bot_command_center.js';
import {
  RUN_FINISHED_EVENT,
  RunEngineService,
  type RunFinishedEvent,
} from '../ai-employees/engine/run-engine.service.js';
import { agentInstruction } from './bot-command-center.util.js';

export const COMMAND_CENTER_DUTY = 'command_center';
const MAX_DEPTH_FOR_CONTEXT = 6;
const HISTORY_ROWS = 24;

const clean = (v: unknown, n: number) =>
  (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
    .trim()
    .slice(0, n);

/**
 * Threads (any depth of sub-sessions), agents with personality / job / expiry, and messages.
 * An agent message is one AI Employees v2 run (trigger manual, duty `command_center`) on the
 * agent's employee; its answer lands back in the thread when the run ends.
 */
@Injectable()
export class BotThreadsService {
  private readonly logger = new Logger(BotThreadsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly engine: RunEngineService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list() {
    const threads = await this.db
      .select()
      .from(botThreads)
      .where(eq(botThreads.status, 'open'))
      .orderBy(desc(botThreads.updatedAt))
      .limit(500);
    const ids = threads.map((t) => t.id);
    const [agents, counts] = ids.length
      ? await Promise.all([
          this.db
            .select()
            .from(botThreadAgents)
            .where(
              and(
                inArray(botThreadAgents.threadId, ids),
                eq(botThreadAgents.status, 'active'),
              ),
            ),
          this.db
            .select({
              id: botThreadMessages.threadId,
              n: sql<number>`count(*)::int`,
              pending: sql<number>`count(*) filter (where ${botThreadMessages.status} = 'pending')::int`,
            })
            .from(botThreadMessages)
            .where(inArray(botThreadMessages.threadId, ids))
            .groupBy(botThreadMessages.threadId),
        ])
      : [[], []];
    const countM = new Map(counts.map((c) => [c.id, c]));
    return {
      threads: threads.map((t) => ({
        ...t,
        agents: agents
          .filter((a) => a.threadId === t.id)
          .map((a) => ({
            id: a.id,
            name: a.name,
            employeeId: a.employeeId,
            look: a.look,
            expiresAt: a.expiresAt,
          })),
        messages: countM.get(t.id)?.n ?? 0,
        pending: countM.get(t.id)?.pending ?? 0,
      })),
    };
  }

  private async mustThread(id: string) {
    const [t] = await this.db
      .select()
      .from(botThreads)
      .where(eq(botThreads.id, id))
      .limit(1);
    if (!t) throw new NotFoundException('Thread not found');
    return t;
  }

  /** The thread and its parents, root first. */
  private async path(id: string) {
    const out: Array<typeof botThreads.$inferSelect> = [];
    let cur: string | null = id;
    for (let i = 0; cur && i < 50; i++) {
      const [t] = await this.db
        .select()
        .from(botThreads)
        .where(eq(botThreads.id, cur))
        .limit(1);
      if (!t) break;
      out.unshift(t);
      cur = t.parentThreadId;
    }
    return out;
  }

  async get(id: string) {
    const thread = await this.mustThread(id);
    const [path, children, agents, rows] = await Promise.all([
      this.path(id),
      this.db
        .select()
        .from(botThreads)
        .where(
          and(eq(botThreads.parentThreadId, id), eq(botThreads.status, 'open')),
        )
        .orderBy(asc(botThreads.createdAt)),
      this.db
        .select()
        .from(botThreadAgents)
        .where(eq(botThreadAgents.threadId, id))
        .orderBy(asc(botThreadAgents.createdAt)),
      this.db
        .select()
        .from(botThreadMessages)
        .where(eq(botThreadMessages.threadId, id))
        .orderBy(desc(botThreadMessages.createdAt))
        .limit(300),
    ]);
    return {
      thread,
      path: path.map((p) => ({ id: p.id, title: p.title })),
      children,
      agents,
      messages: rows.reverse(),
    };
  }

  async create(
    actorId: string,
    body: {
      organizationId?: string;
      parentThreadId?: string | null;
      title?: string;
      topic?: string;
    },
  ) {
    const title = clean(body.title, 160);
    if (!title) throw new BadRequestException('Title is required');
    let organizationId = clean(body.organizationId, 64);
    const parentThreadId = body.parentThreadId
      ? clean(body.parentThreadId, 64)
      : null;
    if (parentThreadId)
      organizationId = (await this.mustThread(parentThreadId)).organizationId;
    if (!organizationId)
      throw new BadRequestException('organizationId is required');
    const [row] = await this.db
      .insert(botThreads)
      .values({
        organizationId,
        parentThreadId,
        title,
        topic: clean(body.topic, 2000),
        createdBy: actorId,
      })
      .returning();
    if (parentThreadId) await this.touch(parentThreadId);
    return row;
  }

  async update(
    id: string,
    body: { title?: string; topic?: string; status?: string },
  ) {
    await this.mustThread(id);
    const set: Partial<typeof botThreads.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (body.title !== undefined)
      set.title = clean(body.title, 160) || 'Untitled';
    if (body.topic !== undefined) set.topic = clean(body.topic, 2000);
    if (body.status === 'archived' || body.status === 'open')
      set.status = body.status;
    const [row] = await this.db
      .update(botThreads)
      .set(set)
      .where(eq(botThreads.id, id))
      .returning();
    return row;
  }

  async addAgent(
    actorId: string,
    threadId: string,
    body: {
      employeeId?: string;
      name?: string;
      personality?: string;
      responsibility?: string;
      expiresInMinutes?: number | null;
      look?: { hue?: string; face?: string };
    },
  ) {
    const thread = await this.mustThread(threadId);
    const employeeId = clean(body.employeeId, 64);
    const [emp] = employeeId
      ? await this.db
          .select({
            id: aiEmployees.id,
            name: aiEmployees.name,
            organizationId: aiEmployees.organizationId,
          })
          .from(aiEmployees)
          .where(
            and(eq(aiEmployees.id, employeeId), isNull(aiEmployees.deletedAt)),
          )
          .limit(1)
      : [];
    if (!emp || emp.organizationId !== thread.organizationId)
      throw new BadRequestException(
        "Pick an AI employee of this thread's workspace",
      );
    const mins =
      body.expiresInMinutes == null
        ? null
        : Math.round(Number(body.expiresInMinutes));
    if (mins != null && (!Number.isFinite(mins) || mins < 5 || mins > 525_600))
      throw new BadRequestException(
        'Expiry must be between 5 minutes and 1 year',
      );
    const [row] = await this.db
      .insert(botThreadAgents)
      .values({
        threadId,
        employeeId: emp.id,
        name: clean(body.name, 60) || emp.name,
        personality: clean(body.personality, 1500),
        responsibility: clean(body.responsibility, 1500),
        look: {
          hue: clean(body.look?.hue, 20) || undefined,
          face: clean(body.look?.face, 20) || undefined,
        },
        expiresAt: mins == null ? null : new Date(Date.now() + mins * 60_000),
        createdBy: actorId,
      })
      .returning();
    await this.system(
      threadId,
      `${row.name} joined${row.expiresAt ? ` until ${row.expiresAt.toISOString()}` : ' (permanent)'}.`,
    );
    return row;
  }

  async updateAgent(
    agentId: string,
    body: {
      status?: string;
      expiresInMinutes?: number | null;
      personality?: string;
      responsibility?: string;
      name?: string;
    },
  ) {
    const [a] = await this.db
      .select()
      .from(botThreadAgents)
      .where(eq(botThreadAgents.id, agentId))
      .limit(1);
    if (!a) throw new NotFoundException('Agent not found');
    const set: Partial<typeof botThreadAgents.$inferInsert> = {};
    if (body.name !== undefined) set.name = clean(body.name, 60) || a.name;
    if (body.personality !== undefined)
      set.personality = clean(body.personality, 1500);
    if (body.responsibility !== undefined)
      set.responsibility = clean(body.responsibility, 1500);
    if (body.status === 'retired' || body.status === 'active')
      set.status = body.status;
    if (body.expiresInMinutes !== undefined) {
      const mins =
        body.expiresInMinutes == null
          ? null
          : Math.round(Number(body.expiresInMinutes));
      if (
        mins != null &&
        (!Number.isFinite(mins) || mins < 5 || mins > 525_600)
      )
        throw new BadRequestException(
          'Expiry must be between 5 minutes and 1 year',
        );
      set.expiresAt =
        mins == null ? null : new Date(Date.now() + mins * 60_000);
      if (!set.status && a.status === 'expired') set.status = 'active';
    }
    const [row] = await this.db
      .update(botThreadAgents)
      .set(set)
      .where(eq(botThreadAgents.id, agentId))
      .returning();
    if (set.status && set.status !== a.status)
      await this.system(
        a.threadId,
        `${row.name} ${set.status === 'retired' ? 'left' : 'is back'}.`,
      );
    return row;
  }

  /** The owner writes; every addressed active agent (default: all of them) answers through a run. */
  async send(
    actorId: string,
    threadId: string,
    body: { text?: string; agentIds?: string[] },
  ) {
    const thread = await this.mustThread(threadId);
    const text = clean(body.text, 4000);
    if (!text) throw new BadRequestException('Message text is required');
    const agents = await this.db
      .select()
      .from(botThreadAgents)
      .where(
        and(
          eq(botThreadAgents.threadId, threadId),
          eq(botThreadAgents.status, 'active'),
        ),
      );
    const live = agents.filter((a) => !a.expiresAt || a.expiresAt > new Date());
    const wanted =
      Array.isArray(body.agentIds) && body.agentIds.length
        ? live.filter((a) => body.agentIds!.includes(a.id))
        : live;
    const history = await this.history(threadId);
    const path = await this.path(threadId);
    const [own] = await this.db
      .insert(botThreadMessages)
      .values({ threadId, role: 'owner', text })
      .returning();
    const out = [own];
    if (!wanted.length)
      out.push(
        await this.system(
          threadId,
          'No active agent in this thread. Add an agent to get answers.',
        ),
      );
    for (const agent of wanted) {
      const [pending] = await this.db
        .insert(botThreadMessages)
        .values({
          threadId,
          agentId: agent.id,
          role: 'agent',
          text: '',
          status: 'pending',
        })
        .returning();
      try {
        const { runId } = await this.engine.enqueue({
          organizationId: thread.organizationId,
          employeeId: agent.employeeId,
          trigger: 'manual',
          dutyKind: COMMAND_CENTER_DUTY,
          triggeredBy: actorId,
          profile: 'trusted',
          depth: 0,
          instruction: agentInstruction({
            agent,
            path: path
              .slice(-MAX_DEPTH_FOR_CONTEXT)
              .map((p) => ({ title: p.title, topic: p.topic })),
            history,
            text,
          }),
        });
        const [row] = await this.db
          .update(botThreadMessages)
          .set({ runId, updatedAt: new Date() })
          .where(eq(botThreadMessages.id, pending.id))
          .returning();
        out.push(row);
      } catch (err) {
        const [row] = await this.db
          .update(botThreadMessages)
          .set({
            status: 'failed',
            text: `Could not start: ${String((err as Error)?.message || err).slice(0, 300)}`,
            updatedAt: new Date(),
          })
          .where(eq(botThreadMessages.id, pending.id))
          .returning();
        out.push(row);
      }
    }
    await this.touch(threadId);
    return { messages: out };
  }

  private async history(threadId: string) {
    const rows = await this.db
      .select({
        role: botThreadMessages.role,
        text: botThreadMessages.text,
        agentId: botThreadMessages.agentId,
      })
      .from(botThreadMessages)
      .where(
        and(
          eq(botThreadMessages.threadId, threadId),
          eq(botThreadMessages.status, 'done'),
        ),
      )
      .orderBy(desc(botThreadMessages.createdAt))
      .limit(HISTORY_ROWS);
    const agentIds = [
      ...new Set(rows.map((r) => r.agentId).filter((x): x is string => !!x)),
    ];
    const names = agentIds.length
      ? new Map(
          (
            await this.db
              .select({ id: botThreadAgents.id, name: botThreadAgents.name })
              .from(botThreadAgents)
              .where(inArray(botThreadAgents.id, agentIds))
          ).map((a) => [a.id, a.name]),
        )
      : new Map<string, string>();
    return rows
      .reverse()
      .filter((r) => r.text && r.role !== 'system')
      .map((r) => ({
        from:
          r.role === 'owner'
            ? 'Owner'
            : (names.get(r.agentId ?? '') ?? 'Agent'),
        text: r.text,
      }));
  }

  private async system(threadId: string, text: string) {
    const [row] = await this.db
      .insert(botThreadMessages)
      .values({ threadId, role: 'system', text })
      .returning();
    return row;
  }

  private async touch(threadId: string) {
    await this.db
      .update(botThreads)
      .set({ updatedAt: new Date() })
      .where(eq(botThreads.id, threadId));
  }

  /** A run answered: its pending thread message gets the text. */
  @OnEvent(RUN_FINISHED_EVENT)
  async onRunFinished(e: RunFinishedEvent) {
    if (e?.dutyKind !== COMMAND_CENTER_DUTY) return;
    try {
      const o = e.outcome ?? {};
      const text =
        typeof o.text === 'string' && o.text.trim()
          ? o.text.trim()
          : typeof o.summary === 'string'
            ? o.summary
            : '';
      const ok = e.status === 'done';
      const line =
        text ||
        (ok
          ? 'Done.'
          : `Stopped: ${e.status}${e.error ? ` (${e.error.slice(0, 200)})` : ''}. The watchdog will retry it if it can.`);
      const rows = await this.db
        .update(botThreadMessages)
        .set({
          text: line,
          status: ok || text ? 'done' : 'failed',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(botThreadMessages.runId, e.runId),
            eq(botThreadMessages.status, 'pending'),
          ),
        )
        .returning({ threadId: botThreadMessages.threadId });
      for (const r of rows) await this.touch(r.threadId);
    } catch (err) {
      this.logger.warn(
        `command center answer for run ${e.runId} not saved: ${String(err)}`,
      );
    }
  }

  /** The watchdog started a retry: the thread waits on the new run. */
  async moveRun(oldRunId: string, newRunId: string) {
    await this.db
      .update(botThreadMessages)
      .set({
        runId: newRunId,
        status: 'pending',
        text: '',
        updatedAt: new Date(),
      })
      .where(eq(botThreadMessages.runId, oldRunId));
  }

  /** Agents past their expiry leave their thread (the watchdog tick calls this). */
  async expireAgents(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(botThreadAgents)
      .set({ status: 'expired' })
      .where(
        and(
          eq(botThreadAgents.status, 'active'),
          lte(botThreadAgents.expiresAt, now),
        ),
      )
      .returning({
        threadId: botThreadAgents.threadId,
        name: botThreadAgents.name,
      });
    for (const r of rows)
      await this.system(
        r.threadId,
        `${r.name}'s time is up; it left the thread.`,
      );
    return rows.length;
  }
}
