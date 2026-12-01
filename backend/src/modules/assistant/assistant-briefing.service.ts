import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import { loadOrgTimezone, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantDirectivesService, canDirect } from './assistant-directives.service.js';
import { AssistantPulseService } from './assistant-pulse.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import type { AssistantLanguage, Briefing, TaskCard } from './assistant.types.js';


export function chipsFor(
  lang: AssistantLanguage,
  state: { directives: number; overdue: number; tasks: number; owner: boolean; hotWaiting: number },
): string[] {
  const c = (key: string) => tr(lang, `assistant.chip.${key}` as MessageKey);
  const out: string[] = [];
  if (state.owner) out.push(c('pulse'), c('behind'));
  // Autopilot: the agent prepares the work, the member approves (no LLM until tapped).
  if (state.hotWaiting || state.overdue || state.tasks || state.directives) out.push(c('autopilot'));
  if (state.directives) out.push(c('directive'));
  if (state.directives || state.tasks) out.push(c('start'));
  // A run of calls is worth a Power Hour (server session, no LLM).
  if (!state.owner && (state.directives || state.overdue >= 2 || state.tasks >= 3)) out.push(c('powerHour'));
  if (state.hotWaiting) out.push(c('replies'));
  if (state.overdue) out.push(c('overdue'));
  out.push(c('today'));
  if (state.owner) out.push(c('direct'));
  else out.push(c('slip'));
  return [...new Set(out)].slice(0, 5);
}

/** The instant first screen (no LLM): what the boss said, today's work, a few asks. */
@Injectable()
export class AssistantBriefingService {
  private readonly logger = new Logger(AssistantBriefingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
    private readonly pulse: AssistantPulseService,
    private readonly watch: AssistantWatchService,
  ) {}

  async briefing(orgId: string, viewer: { userId: string; role: string }, opts: { pulse?: boolean } = {}): Promise<Briefing> {
    const [member, lang, list, tasks, unread, tz, settings] = await Promise.all([
      this.context.member(orgId, viewer.userId),
      this.context.languageOf(orgId, viewer.userId),
      this.directives.forMember(orgId, viewer.userId, viewer.role),
      this.context.openTasks(orgId, viewer.userId, 100),
      this.context.unreadChats(orgId, viewer.userId),
      loadOrgTimezone(this.database.db, orgId),
      this.watch.getSettings(orgId),
    ]);
    const open = list.filter((d) => !d.done);
    const leadIds = open.flatMap((d) => d.leadIds);
    const cards = await this.context.leadCards(orgId, leadIds.slice(0, 120));
    const byId = new Map(cards.map((c) => [c.id, c]));
    const voiceUrls = await Promise.all(open.map((d) => this.directives.voiceUrl(d.voiceKey)));

    const dayOf = (d: Date) => {
      const p = zonedParts(d, tz);
      return `${p.year}-${p.month}-${p.day}`;
    };
    const today = dayOf(new Date());
    const overdue = tasks.filter((t) => t.overdue);
    const dueToday = tasks.filter((t) => !t.overdue && t.dueAt && dayOf(new Date(t.dueAt)) === today);
    const top: TaskCard[] = [...overdue, ...dueToday].slice(0, 6);
    const hotWaiting = (
      await this.context.waitingReplies(orgId, viewer.userId, settings.hotReplyMinutes, 20).catch(() => [])
    ).length;

    const owner = canDirect(viewer.role);
    const nowParts = zonedParts(new Date(), tz);
    const recap = nowParts.hour >= 18 ? await this.recap(orgId, viewer.userId, tz, tasks, dayOf) : undefined;
    // A Morning Brief with the pulse switched off does not compute it.
    const pulse =
      opts.pulse === false
        ? undefined
        : await this.pulse.pulse(orgId, viewer, lang, settings.hotReplyMinutes).catch((err) => {
            this.logger.warn(`Pulse failed: ${String(err)}`);
            return undefined;
          });

    return {
      userName: member?.name || '',
      language: lang,
      canDirect: owner,
      directives: open.map((d, i) => ({
        id: d.id,
        voiceUrl: voiceUrls[i],
        voiceSeconds: d.voiceSeconds,
        progress: d.kind === 'instruction' && d.leadIds.length ? { done: d.touchedLeadIds.length, total: d.leadIds.length } : null,
        kind: d.kind,
        text: d.text,
        fromName: d.fromName,
        createdAt: d.createdAt,
        leads: d.leadIds
          .map((id) => byId.get(id))
          .filter((c): c is NonNullable<typeof c> => !!c)
          .map((c) => ({
            ...c,
            reason: tr(lang, 'assistant.say.fromBoss', { name: d.fromName }),
            done: d.touchedLeadIds.includes(c.id),
          })),
        seen: d.seen,
      })),
      counts: {
        tasksToday: dueToday.length,
        overdue: overdue.length,
        directiveLeads: new Set(leadIds).size,
        unreadChats: unread,
      },
      tasks: top,
      chips: [
        ...(recap ? [tr(lang, 'assistant.recapChip')] : []),
        ...chipsFor(lang, {
          directives: open.length,
          overdue: overdue.length,
          tasks: top.length,
          owner,
          hotWaiting,
        }),
      ].slice(0, 5),
      ...(pulse ? { pulse } : {}),
      ...(recap ? { recap } : {}),
    };
  }

  /** End of day: tasks done today, still pending, and tomorrow's top 3. */
  private async recap(
    orgId: string,
    userId: string,
    tz: string,
    open: TaskCard[],
    dayOf: (d: Date) => string,
  ) {
    const rows = (await this.database.db.execute(sql`
      SELECT count(*)::int AS n FROM tasks
      WHERE organization_id = ${orgId} AND assigned_to_id = ${userId} AND deleted_at IS NULL
        AND status = 'done'
        AND completed_at >= (date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz})
    `)) as unknown as Array<{ n: number }>;
    const tomorrow = dayOf(new Date(Date.now() + 24 * 3600_000));
    const today = dayOf(new Date());
    return {
      done: Number(rows[0]?.n || 0),
      pending: open.filter((t) => t.overdue || (t.dueAt && dayOf(new Date(t.dueAt)) === today)).length,
      tomorrow: open.filter((t) => t.dueAt && dayOf(new Date(t.dueAt)) === tomorrow).slice(0, 3),
    };
  }
}
