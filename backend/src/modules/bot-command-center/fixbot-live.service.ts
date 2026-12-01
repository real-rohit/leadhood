import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  FIXBOT_CONTROL_KEY,
  readPlatformSetting,
  resolveFixbotControl,
  writePlatformSetting,
} from '../support-desk/support-desk.util.js';
import {
  FIXBOT_HEARTBEAT_KEY,
  FIXBOT_LIVE_HEARTBEAT_KEY,
  agentExpiry,
  checkRunAt,
  cleanText,
  isJobId,
  isThreadId,
  newWebThreadId,
  pickHue,
  presenceOf,
  repeatMinutes,
} from './fixbot-live.util.js';

type Row = Record<string, any>;
const num = (v: unknown) => Number(v ?? 0) || 0;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * The FixBot side of the Bot Command Center: FixBot (headless Claude on the owner's PC) and its
 * live pusher write jobs, steps, threads and memory here; this page talks back through
 * fixbot_commands / fixbot_schedules / fixbot_agents, which FixBot reads every tick.
 */
@Injectable()
export class FixbotLiveService {
  constructor(private readonly database: DatabaseService) {}

  private rows<T = Row>(q: ReturnType<typeof sql>): Promise<T[]> {
    return this.database.db.execute(q) as unknown as Promise<T[]>;
  }

  private async actorName(userId: string): Promise<string> {
    const [u] = await this.rows<{ name: string | null }>(sql`SELECT name FROM users WHERE id = ${userId}`);
    return (u?.name || 'Owner').slice(0, 80);
  }

  // ── Read ────────────────────────────────────────────────────────────────────────────────────

  async overview() {
    const [settings, threads, running, totals, upcoming, agents, memory] = await Promise.all([
      this.rows(sql`SELECT key, value, updated_at FROM platform_settings WHERE key IN (${FIXBOT_HEARTBEAT_KEY}, ${FIXBOT_LIVE_HEARTBEAT_KEY}, ${FIXBOT_CONTROL_KEY})`),
      this.threadList(),
      this.rows(sql`SELECT id, root, kind, topic, model, started_at, last_event_at, event_count, cost_usd, tokens_in, tokens_out FROM fixbot_jobs WHERE status = 'running' ORDER BY started_at DESC LIMIT 20`),
      this.rows(sql`SELECT count(*)::int AS jobs, count(*) FILTER (WHERE status = 'fixed')::int AS fixed,
          count(*) FILTER (WHERE status IN ('failed', 'blocked'))::int AS failed,
          coalesce(sum(cost_usd), 0)::float AS cost, coalesce(sum(tokens_out), 0)::bigint AS tokens_out,
          (SELECT count(*)::int FROM fixbot_events WHERE at > now() - interval '24 hours') AS steps
        FROM fixbot_jobs WHERE started_at > now() - interval '24 hours'`),
      this.rows(sql`SELECT count(*)::int AS n, min(run_at) AS next FROM fixbot_schedules WHERE status = 'scheduled'`),
      this.rows(sql`SELECT count(*)::int AS n FROM fixbot_agents WHERE status = 'active' AND (expires_at IS NULL OR expires_at > now())`),
      this.rows(sql`SELECT count(*)::int AS n FROM fixbot_memory`),
    ]);
    const byKey = new Map(settings.map((s) => [s.key, s]));
    const hb = (byKey.get(FIXBOT_HEARTBEAT_KEY)?.value ?? null) as Row | null;
    const liveHb = byKey.get(FIXBOT_LIVE_HEARTBEAT_KEY);
    const control = resolveFixbotControl(byKey.get(FIXBOT_CONTROL_KEY)?.value ?? {});
    const t = totals[0] ?? {};
    return {
      presence: presenceOf(hb as never, byKey.get(FIXBOT_HEARTBEAT_KEY)?.updated_at ?? null),
      heartbeatAt: iso(hb?.at ?? byKey.get(FIXBOT_HEARTBEAT_KEY)?.updated_at),
      pusherAt: iso(liveHb?.value?.at ?? liveHb?.updated_at),
      paused: control.paused,
      limitUntil: hb?.limitUntil ?? null,
      queue: Array.isArray(hb?.queue) ? hb!.queue : [],
      retries: Array.isArray(hb?.retries) ? hb!.retries : [],
      runningNow: Array.isArray(hb?.running) ? hb!.running : [],
      running: running.map((j) => this.toJob(j)),
      threads,
      totals24h: { jobs: num(t.jobs), fixed: num(t.fixed), failed: num(t.failed), costUsd: num(t.cost), tokensOut: num(t.tokens_out), steps: num(t.steps) },
      schedules: { count: num(upcoming[0]?.n), next: iso(upcoming[0]?.next) },
      agents: num(agents[0]?.n),
      memoryNotes: num(memory[0]?.n),
      at: new Date().toISOString(),
    };
  }

  private async threadList() {
    const rows = await this.rows(sql`
      WITH j AS (
        SELECT root AS id, count(*)::int AS jobs, max(coalesce(last_event_at, updated_at)) AS active_at, min(started_at) AS started_at,
          bool_or(status = 'running') AS running, sum(cost_usd)::float AS cost, sum(event_count)::int AS steps,
          (array_agg(status ORDER BY started_at DESC))[1] AS last_status, (array_agg(result ORDER BY started_at DESC))[1] AS last_result,
          (array_agg(topic ORDER BY started_at) FILTER (WHERE topic IS NOT NULL AND topic <> ''))[1] AS topic
        FROM fixbot_jobs WHERE root IS NOT NULL GROUP BY root)
      SELECT coalesce(t.id, j.id) AS id, t.parent_id, t.fork_job_id, coalesce(nullif(t.title, ''), j.topic) AS title,
        coalesce(t.created_via, CASE WHEN j.id LIKE 'esc-%' THEN 'desk' ELSE 'whatsapp' END) AS via, coalesce(t.status, 'open') AS status,
        coalesce(j.jobs, 0) AS jobs, coalesce(j.running, false) AS running, j.last_status, j.last_result, coalesce(j.cost, 0) AS cost, coalesce(j.steps, 0) AS steps,
        greatest(j.active_at, t.updated_at) AS active_at, coalesce(t.created_at, j.started_at) AS created_at,
        (SELECT count(*)::int FROM fixbot_agents a WHERE a.thread_id = coalesce(t.id, j.id) AND a.status = 'active' AND (a.expires_at IS NULL OR a.expires_at > now())) AS agents,
        (SELECT count(*)::int FROM fixbot_commands c WHERE c.root = coalesce(t.id, j.id) AND c.status = 'pending') AS pending
      FROM fixbot_threads t FULL OUTER JOIN j ON j.id = t.id
      ORDER BY greatest(j.active_at, t.updated_at) DESC NULLS LAST
      LIMIT 300`);
    return rows.map((r) => ({
      id: r.id,
      parentId: r.parent_id ?? null,
      forkJobId: r.fork_job_id ?? null,
      title: r.title || r.id,
      via: r.via,
      status: r.status,
      jobs: num(r.jobs),
      running: !!r.running,
      lastStatus: r.last_status ?? null,
      lastResult: r.last_result ?? null,
      costUsd: num(r.cost),
      steps: num(r.steps),
      agents: num(r.agents),
      pending: num(r.pending),
      activeAt: iso(r.active_at),
      createdAt: iso(r.created_at),
    }));
  }

  /** The live river: newest steps across every job (after = last id seen, for polling). */
  async feed(after?: string, limit = 200) {
    const a = Number(after);
    const lim = Math.min(400, Math.max(1, limit));
    const rows = Number.isFinite(a) && a > 0
      ? await this.rows(sql`SELECT e.*, j.root, j.topic FROM fixbot_events e LEFT JOIN fixbot_jobs j ON j.id = e.job_id WHERE e.id > ${a} ORDER BY e.id ASC LIMIT ${lim}`)
      : (await this.rows(sql`SELECT e.*, j.root, j.topic FROM fixbot_events e LEFT JOIN fixbot_jobs j ON j.id = e.job_id ORDER BY e.id DESC LIMIT ${lim}`)).reverse();
    return { events: rows.map((e) => this.toEvent(e)), at: new Date().toISOString() };
  }

  async job(id: string, afterSeq?: string) {
    if (!isJobId(id)) throw new BadRequestException('Bad job id');
    const [job] = await this.rows(sql`SELECT * FROM fixbot_jobs WHERE id = ${id}`);
    if (!job) throw new NotFoundException('Job not found');
    const s = Number(afterSeq);
    const events = await this.rows(sql`SELECT e.*, ${job.root} AS root, ${job.topic} AS topic FROM fixbot_events e WHERE e.job_id = ${id} AND e.seq > ${Number.isFinite(s) ? s : -1} ORDER BY e.seq ASC LIMIT 3000`);
    return { job: this.toJob(job), events: events.map((e) => this.toEvent(e)) };
  }

  async thread(id: string, afterId?: string) {
    if (!isThreadId(id)) throw new BadRequestException('Bad thread id');
    const [[t], jobs, agents, commands, schedules, children] = await Promise.all([
      this.rows(sql`SELECT * FROM fixbot_threads WHERE id = ${id}`),
      this.rows(sql`SELECT * FROM fixbot_jobs WHERE root = ${id} ORDER BY started_at ASC LIMIT 200`),
      this.rows(sql`SELECT * FROM fixbot_agents WHERE thread_id = ${id} ORDER BY created_at ASC`),
      this.rows(sql`SELECT * FROM fixbot_commands WHERE root = ${id} ORDER BY created_at ASC LIMIT 500`),
      this.rows(sql`SELECT * FROM fixbot_schedules WHERE root = ${id} AND status <> 'cancelled' ORDER BY run_at ASC LIMIT 100`),
      this.rows(sql`SELECT t.id, coalesce(nullif(t.title, ''), t.id) AS title, t.fork_job_id, t.created_at FROM fixbot_threads t WHERE t.parent_id = ${id} ORDER BY t.created_at ASC`),
    ]);
    if (!t && !jobs.length) throw new NotFoundException('Thread not found');
    // The path up to the top thread (branches can nest without limit).
    const path: Array<{ id: string; title: string }> = [];
    let parent = t?.parent_id as string | null;
    for (let i = 0; parent && i < 30; i++) {
      const [p] = await this.rows(sql`SELECT id, parent_id, coalesce(nullif(title, ''), id) AS title FROM fixbot_threads WHERE id = ${parent}`);
      if (!p) break;
      path.unshift({ id: p.id, title: p.title });
      parent = p.parent_id;
    }
    const a = Number(afterId);
    const jobIds = jobs.map((j) => j.id as string);
    const events = jobIds.length
      ? Number.isFinite(a) && a > 0
        ? await this.rows(sql`SELECT e.*, ${id} AS root FROM fixbot_events e WHERE e.job_id IN ${sql`(${sql.join(jobIds.map((x) => sql`${x}`), sql`, `)})`} AND e.id > ${a} ORDER BY e.id ASC LIMIT 1500`)
        : (await this.rows(sql`SELECT e.*, ${id} AS root FROM fixbot_events e WHERE e.job_id IN ${sql`(${sql.join(jobIds.map((x) => sql`${x}`), sql`, `)})`} ORDER BY e.id DESC LIMIT 1500`)).reverse()
      : [];
    return {
      thread: {
        id,
        parentId: t?.parent_id ?? null,
        forkJobId: t?.fork_job_id ?? null,
        title: (t?.title || jobs.find((j) => j.topic)?.topic || id) as string,
        via: (t?.created_via ?? 'whatsapp') as string,
        status: (t?.status ?? 'open') as string,
        createdAt: iso(t?.created_at ?? jobs[0]?.started_at),
      },
      path,
      children: children.map((c) => ({ id: c.id, title: c.title, forkJobId: c.fork_job_id, createdAt: iso(c.created_at) })),
      jobs: jobs.map((j) => this.toJob(j)),
      agents: agents.map((g) => this.toAgent(g)),
      messages: commands.filter((c) => c.kind === 'message' || c.kind === 'branch').map((c) => ({
        id: c.id, kind: c.kind, text: c.body ?? '', by: c.created_by_name ?? null, status: c.status, result: c.result ?? null, createdAt: iso(c.created_at),
      })),
      schedules: schedules.map((s) => this.toSchedule(s)),
      events: events.map((e) => this.toEvent(e)),
    };
  }

  async memory() {
    const rows = await this.rows(sql`SELECT path, kind, title, length(body)::int AS size, updated_at, left(body, 400) AS preview FROM fixbot_memory ORDER BY kind DESC, path ASC`);
    return { items: rows.map((r) => ({ path: r.path, kind: r.kind, title: r.title, size: num(r.size), preview: r.preview ?? '', updatedAt: iso(r.updated_at) })) };
  }

  async memoryItem(p: string) {
    const [r] = await this.rows(sql`SELECT * FROM fixbot_memory WHERE path = ${String(p).slice(0, 300)}`);
    if (!r) throw new NotFoundException('Note not found');
    return { path: r.path, kind: r.kind, title: r.title, body: r.body ?? '', updatedAt: iso(r.updated_at) };
  }

  async schedules(from?: string, to?: string) {
    const f = from ? new Date(from) : new Date(Date.now() - 7 * 86_400_000);
    const t = to ? new Date(to) : new Date(Date.now() + 45 * 86_400_000);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) throw new BadRequestException('Bad dates');
    const rows = await this.rows(sql`
      SELECT s.*, coalesce(nullif(th.title, ''), s.root) AS thread_title FROM fixbot_schedules s LEFT JOIN fixbot_threads th ON th.id = s.root
      WHERE s.status <> 'cancelled' AND (s.run_at BETWEEN ${f.toISOString()} AND ${t.toISOString()} OR (s.fired_at BETWEEN ${f.toISOString()} AND ${t.toISOString()}))
      ORDER BY s.run_at ASC LIMIT 500`);
    return { items: rows.map((s) => this.toSchedule(s)) };
  }

  // ── Write (FixBot picks these up within ~30 s) ──────────────────────────────────────────────

  async createThread(userId: string, body: { text?: unknown; title?: unknown; parentId?: unknown; forkJobId?: unknown }) {
    const text = cleanText(body.text, 8000);
    if (!text) throw new BadRequestException('Write what FixBot should do');
    const by = await this.actorName(userId);
    const id = newWebThreadId();
    const forkJobId = isJobId(body.forkJobId) ? body.forkJobId : null;
    let parentId: string | null = isThreadId(body.parentId) ? body.parentId : null;
    if (forkJobId) {
      const [j] = await this.rows(sql`SELECT root, session_id FROM fixbot_jobs WHERE id = ${forkJobId}`);
      if (!j) throw new NotFoundException('Job not found');
      parentId = parentId ?? j.root ?? null;
    }
    const title = cleanText(body.title, 200) || text.replace(/\s+/g, ' ').slice(0, 120);
    await this.rows(sql`INSERT INTO fixbot_threads (id, parent_id, fork_job_id, title, created_via, created_by_name) VALUES (${id}, ${parentId}, ${forkJobId}, ${title}, 'web', ${by})`);
    await this.rows(sql`INSERT INTO fixbot_commands (kind, root, job_id, body, created_by, created_by_name) VALUES (${forkJobId ? 'branch' : 'message'}, ${id}, ${forkJobId}, ${text}, ${userId}, ${by})`);
    return { id };
  }

  async send(userId: string, threadId: string, body: { text?: unknown }) {
    if (!isThreadId(threadId)) throw new BadRequestException('Bad thread id');
    const text = cleanText(body.text, 8000);
    if (!text) throw new BadRequestException('Write a message');
    const by = await this.actorName(userId);
    await this.rows(sql`INSERT INTO fixbot_threads (id, title, created_via, created_by_name) VALUES (${threadId}, NULL, 'whatsapp', NULL) ON CONFLICT (id) DO UPDATE SET updated_at = now()`);
    const [c] = await this.rows(sql`INSERT INTO fixbot_commands (kind, root, body, created_by, created_by_name) VALUES ('message', ${threadId}, ${text}, ${userId}, ${by}) RETURNING id`);
    return { id: c.id };
  }

  async updateThread(threadId: string, body: { title?: unknown; status?: unknown }) {
    if (!isThreadId(threadId)) throw new BadRequestException('Bad thread id');
    const title = cleanText(body.title, 200) || null;
    const status = body.status === 'closed' || body.status === 'open' ? body.status : null;
    await this.rows(sql`INSERT INTO fixbot_threads (id, title, status) VALUES (${threadId}, ${title}, ${status ?? 'open'})
      ON CONFLICT (id) DO UPDATE SET title = coalesce(${title}, fixbot_threads.title), status = coalesce(${status}, fixbot_threads.status), updated_at = now()`);
    return { ok: true };
  }

  async jobCommand(userId: string, jobId: string, kind: 'retry' | 'stop') {
    if (!isJobId(jobId)) throw new BadRequestException('Bad job id');
    const [j] = await this.rows(sql`SELECT id, root FROM fixbot_jobs WHERE id = ${jobId}`);
    if (!j) throw new NotFoundException('Job not found');
    const by = await this.actorName(userId);
    await this.rows(sql`INSERT INTO fixbot_commands (kind, root, job_id, created_by, created_by_name) VALUES (${kind}, ${j.root}, ${jobId}, ${userId}, ${by})`);
    if (kind === 'stop') {
      // Also through the desk control FixBot already reads, so a stop works even before the bot update.
      const current = resolveFixbotControl(await readPlatformSetting(this.database, FIXBOT_CONTROL_KEY));
      const next = { ...current, stopJobIds: [...current.stopJobIds.filter((x) => x !== jobId), jobId].slice(-50), updatedAt: new Date().toISOString(), updatedBy: by };
      await writePlatformSetting(this.database, FIXBOT_CONTROL_KEY, next as unknown as Record<string, unknown>, userId);
    }
    return { ok: true };
  }

  async setPaused(userId: string, paused: boolean) {
    const current = resolveFixbotControl(await readPlatformSetting(this.database, FIXBOT_CONTROL_KEY));
    const next = { ...current, paused, updatedAt: new Date().toISOString(), updatedBy: await this.actorName(userId) };
    await writePlatformSetting(this.database, FIXBOT_CONTROL_KEY, next as unknown as Record<string, unknown>, userId);
    return { paused };
  }

  async addAgent(userId: string, threadId: string, body: { name?: unknown; personality?: unknown; responsibility?: unknown; hue?: unknown; expiresInMinutes?: unknown }) {
    if (!isThreadId(threadId)) throw new BadRequestException('Bad thread id');
    const name = cleanText(body.name, 60);
    const personality = cleanText(body.personality, 1000);
    const responsibility = cleanText(body.responsibility, 1000);
    if (!name || !personality || !responsibility) throw new BadRequestException('Give the agent a name, a personality and a responsibility');
    const [{ n }] = await this.rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM fixbot_agents WHERE thread_id = ${threadId}`);
    if (n >= 12) throw new BadRequestException('A thread can have at most 12 agents');
    const by = await this.actorName(userId);
    await this.rows(sql`INSERT INTO fixbot_threads (id, created_via) VALUES (${threadId}, 'whatsapp') ON CONFLICT (id) DO NOTHING`);
    const [a] = await this.rows(sql`INSERT INTO fixbot_agents (thread_id, name, personality, responsibility, hue, expires_at, created_by_name)
      VALUES (${threadId}, ${name}, ${personality}, ${responsibility}, ${pickHue(body.hue, n)}, ${agentExpiry(body.expiresInMinutes)?.toISOString() ?? null}, ${by}) RETURNING *`);
    return this.toAgent(a);
  }

  async updateAgent(id: string, body: { status?: unknown; expiresInMinutes?: unknown; personality?: unknown; responsibility?: unknown }) {
    const status = body.status === 'retired' || body.status === 'active' ? body.status : null;
    const personality = cleanText(body.personality, 1000) || null;
    const responsibility = cleanText(body.responsibility, 1000) || null;
    const setExpiry = body.expiresInMinutes !== undefined;
    const expiry = setExpiry ? agentExpiry(body.expiresInMinutes)?.toISOString() ?? null : null;
    const [a] = await this.rows(sql`UPDATE fixbot_agents SET status = coalesce(${status}, status), personality = coalesce(${personality}, personality),
        responsibility = coalesce(${responsibility}, responsibility), expires_at = CASE WHEN ${setExpiry} THEN ${expiry}::timestamptz ELSE expires_at END, updated_at = now()
      WHERE id = ${id} RETURNING *`);
    if (!a) throw new NotFoundException('Agent not found');
    return this.toAgent(a);
  }

  async addSchedule(userId: string, body: { threadId?: unknown; title?: unknown; instruction?: unknown; runAt?: unknown; repeatMinutes?: unknown }) {
    const title = cleanText(body.title, 200);
    const instruction = cleanText(body.instruction, 4000);
    const runAt = checkRunAt(body.runAt);
    if (!title || !instruction) throw new BadRequestException('Give the check a title and what to check');
    if (!runAt) throw new BadRequestException('Pick when the check should run');
    const root = isThreadId(body.threadId) ? body.threadId : null;
    const by = await this.actorName(userId);
    const [s] = await this.rows(sql`INSERT INTO fixbot_schedules (root, title, instruction, run_at, repeat_minutes, created_via, created_by_name)
      VALUES (${root}, ${title}, ${instruction}, ${runAt.toISOString()}, ${repeatMinutes(body.repeatMinutes)}, 'owner', ${by}) RETURNING *`);
    return this.toSchedule(s);
  }

  async scheduleAction(id: string, action: string) {
    if (action !== 'cancel' && action !== 'run-now') throw new BadRequestException('Unknown action');
    const [s] = action === 'cancel'
      ? await this.rows(sql`UPDATE fixbot_schedules SET status = 'cancelled', updated_at = now() WHERE id = ${id} RETURNING *`)
      : await this.rows(sql`UPDATE fixbot_schedules SET status = 'scheduled', run_at = now(), updated_at = now() WHERE id = ${id} AND status <> 'cancelled' RETURNING *`);
    if (!s) throw new NotFoundException('Check not found');
    return this.toSchedule(s);
  }

  // ── Shapes ──────────────────────────────────────────────────────────────────────────────────

  private toJob(j: Row) {
    return {
      id: j.id as string,
      root: (j.root ?? j.id) as string,
      parentId: j.parent_id ?? null,
      kind: j.kind ?? 'fix',
      status: j.status ?? 'running',
      topic: j.topic ?? null,
      result: j.result ?? null,
      model: j.model ?? null,
      costUsd: num(j.cost_usd),
      tokensIn: num(j.tokens_in),
      tokensOut: num(j.tokens_out),
      steps: num(j.event_count),
      startedAt: iso(j.started_at),
      endedAt: iso(j.ended_at),
      lastEventAt: iso(j.last_event_at),
    };
  }

  private toEvent(e: Row) {
    return {
      id: num(e.id),
      jobId: e.job_id as string,
      root: (e.root ?? e.job_id) as string,
      topic: e.topic ?? null,
      seq: num(e.seq),
      at: iso(e.at),
      kind: e.kind as string,
      tool: e.tool ?? null,
      title: e.title ?? null,
      body: e.body ?? null,
      model: e.model ?? null,
      tokens: e.tokens == null ? null : num(e.tokens),
      agent: e.agent ?? null,
    };
  }

  private toAgent(a: Row) {
    const expired = a.expires_at ? new Date(a.expires_at).getTime() <= Date.now() : false;
    return {
      id: a.id as string,
      threadId: a.thread_id as string,
      name: a.name as string,
      personality: a.personality as string,
      responsibility: a.responsibility as string,
      hue: a.hue as string,
      expiresAt: iso(a.expires_at),
      status: a.status === 'active' && expired ? 'expired' : (a.status as string),
      createdBy: a.created_by_name ?? null,
      createdAt: iso(a.created_at),
    };
  }

  private toSchedule(s: Row) {
    return {
      id: s.id as string,
      threadId: s.root ?? null,
      threadTitle: s.thread_title ?? null,
      title: s.title as string,
      instruction: s.instruction as string,
      runAt: iso(s.run_at),
      repeatMinutes: s.repeat_minutes == null ? null : num(s.repeat_minutes),
      status: s.status as string,
      createdVia: s.created_via as string,
      createdBy: s.created_by_name ?? null,
      firedAt: iso(s.fired_at),
      firedJobId: s.fired_job_id ?? null,
    };
  }
}
