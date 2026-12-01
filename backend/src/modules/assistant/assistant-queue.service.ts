/**
 * Cheap navigation (rule 4, spec §3.7): the one-by-one queue (next / skip / done), the lead card,
 * task complete and the today line. SQL + Redis only, no model, no turn counter. Shares the queue
 * scorer with the agent's `buildQueue` (assistant-next.util.ts) and the Redis queue key, so the
 * agent page and the companion surfaces walk the same list. Focus is written to the `agent` surface.
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { assistantMessages } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { loadOrgTimezone, zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import { AssistantCompanionService } from './assistant-companion.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantDirectivesService } from './assistant-directives.service.js';
import { packBrief } from './assistant-pack.util.js';
import { AssistantPackService } from './assistant-pack.service.js';
import { scoreQueue, todayLine, type QueueEntry } from './assistant-next.util.js';
import type { ScopeViewer } from './assistant-scope.util.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import type { AssistantBlock, AssistantLanguage, AssistantMessage, LeadCard, TodayLine } from './assistant.types.js';

type Queue = { items: QueueEntry[]; cursor: number };
const QUEUE_TTL = 18 * 3600;
const TODAY_LINE_TTL = 10 * 60;

export type QueueStep = 'next' | 'skip' | 'done';

@Injectable()
export class AssistantQueueService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly moduleRef: ModuleRef,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
    private readonly watch: AssistantWatchService,
    private readonly pack: AssistantPackService,
    private readonly companion: AssistantCompanionService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private queueKey(v: ScopeViewer) {
    return `assistant:queue:${v.organizationId}:${v.userId}`;
  }

  private async lang(v: ScopeViewer): Promise<AssistantLanguage> {
    return this.context.languageOf(v.organizationId, v.userId);
  }

  /** Same scorer as the agent's one-by-one queue, filtered to the leads the viewer may see. */
  async build(viewer: ScopeViewer, lang: AssistantLanguage): Promise<QueueEntry[]> {
    const org = viewer.organizationId;
    const [directives, settings] = await Promise.all([this.directives.forMember(org, viewer.userId, viewer.role), this.watch.getSettings(org)]);
    const [watch, picks] = await Promise.all([
      this.watch.collect(org, viewer, settings, lang).catch(() => []),
      this.context.opportunityLeads(org, viewer.userId).catch(() => []),
    ]);
    const scored = scoreQueue({ directives, watch, picks }, lang);
    const ok = await this.pack.visibleLeadIds(viewer, scored.map((e) => e.leadId));
    return scored.filter((e) => ok.has(e.leadId));
  }

  /** Persist a thread message (same table and shape as the agent's turns; no LLM history). */
  private async save(viewer: ScopeViewer, text: string, blocks: AssistantBlock[]): Promise<AssistantMessage> {
    const [row] = await this.db
      .insert(assistantMessages)
      .values({ organizationId: viewer.organizationId, userId: viewer.userId, role: 'assistant', text: text.slice(0, 8000), blocks, llm: null })
      .returning();
    const tz = await loadOrgTimezone(this.db, viewer.organizationId).catch(() => undefined);
    return { id: row.id, role: 'assistant', text: row.text, blocks, createdAt: row.createdAt.toISOString(), imageUrl: null, ...(tz ? { day: zonedDateKey(row.createdAt, tz) } : {}), meta: { llm: false } };
  }

  /** POST /assistant/queue/next|skip|done → `{ message }` with the next lead card (or the empty note). */
  async step(viewer: ScopeViewer, action: QueueStep): Promise<{ message: AssistantMessage; lead: LeadCard | null }> {
    const lang = await this.lang(viewer);
    const raw = await this.redis.get(this.queueKey(viewer)).catch(() => null);
    let queue: Queue | null = null;
    try {
      queue = raw ? (JSON.parse(raw) as Queue) : null;
    } catch {
      queue = null;
    }
    if (!queue || queue.cursor >= queue.items.length) queue = { items: await this.build(viewer, lang), cursor: 0 };
    while (queue.cursor < queue.items.length) {
      const entry = queue.items[queue.cursor];
      queue.cursor++;
      const [card] = await this.pack.cards(viewer.organizationId, [entry.leadId], viewer);
      if (!card) continue;
      card.reason = entry.reason;
      await this.redis.set(this.queueKey(viewer), JSON.stringify(queue), QUEUE_TTL).catch(() => undefined);
      await this.companion.setFocus(viewer, card, 'agent');
      const brief = await this.pack
        .load(viewer.organizationId, card.id, viewer, { depth: 'brief' })
        .then((p) => packBrief(p, 600))
        .catch(() => card.reason || '');
      const block: AssistantBlock = { type: 'lead', lead: card, index: queue.cursor, total: queue.items.length, brief };
      const text = action === 'done' ? tr(lang, 'assistant.say.done' as MessageKey) : '';
      return { message: await this.save(viewer, text, [block]), lead: card };
    }
    await this.redis.del(this.queueKey(viewer)).catch(() => undefined);
    return { message: await this.save(viewer, tr(lang, 'assistant.say.queueEmpty' as MessageKey), []), lead: null };
  }

  /** GET /assistant/lead/:id/card */
  async card(viewer: ScopeViewer, leadId: string): Promise<{ lead: LeadCard }> {
    const [card] = await this.pack.cards(viewer.organizationId, [leadId], viewer);
    if (!card) throw new NotFoundException({ message: 'Lead not found' });
    return { lead: card };
  }

  /** POST /assistant/tasks/:id/complete → `{ message }` (the task engine's own complete, as the member). */
  async completeTask(viewer: ScopeViewer, taskId: string, remark?: string): Promise<{ message: AssistantMessage }> {
    const lang = await this.lang(viewer);
    const tasks = this.moduleRef.get(EscalationTaskService, { strict: false });
    const [row] = (await this.db.execute(sql`SELECT title, lead_id FROM tasks WHERE organization_id = ${viewer.organizationId} AND id = ${taskId}::uuid LIMIT 1`).catch(() => [])) as unknown as Array<{ title?: string; lead_id?: string | null }>;
    await tasks.completeTaskById(viewer.organizationId, viewer.userId, viewer.role, taskId, { remark, proof: { via: 'app' } });
    const title = String(row?.title ?? '');
    if (row?.lead_id) await this.pack.invalidate(String(row.lead_id));
    const text = tr(lang, 'assistant.task.completed', { title: title.slice(0, 80) });
    return { message: await this.save(viewer, text, [{ type: 'done', ok: true, text }]) };
  }

  /** GET /assistant/today-line: top 3 from the queue scorer; Redis 10 min per member. */
  async todayLine(viewer: ScopeViewer): Promise<TodayLine> {
    const key = `assistant:todayline:${viewer.organizationId}:${viewer.userId}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as TodayLine;
      } catch {
        /* rebuild */
      }
    }
    const lang = await this.lang(viewer);
    const entries = await this.build(viewer, lang);
    const cards = await this.pack.cards(viewer.organizationId, entries.slice(0, 6).map((e) => e.leadId), viewer);
    const directive = (await this.directives.forMember(viewer.organizationId, viewer.userId, viewer.role).catch(() => [])).find((d) => !d.done && d.kind === 'instruction') ?? null;
    const line = todayLine(entries, new Map(cards.map((c) => [c.id, c])), lang, directive ? { id: directive.id, text: directive.text, fromName: directive.fromName } : null);
    await this.redis.set(key, JSON.stringify(line), TODAY_LINE_TTL).catch(() => undefined);
    return line;
  }
}
