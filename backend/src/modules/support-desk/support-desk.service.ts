import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import type { GroupBotJobPayload } from '../block-bot/block-bot.types.js';
import { normalizeGroupJid } from '../block-bot/block-bot.types.js';
import { quotedMessageId } from '../block-bot/group-entry-change.util.js';
import { bt } from '../block-bot/group-bot-lang.js';
import { GroupBotLanguageService } from '../block-bot/group-bot-language.service.js';
import { phoneKey } from '../evolution/utils/group-action.util.js';
import { profileHasPhoneTail } from '../../shared/utils/member-phones.util.js';
import { ESCALATION_STATUSES, PRIORITIES } from './support-desk.constants.js';
import {
  approvalDecision,
  approvalDmPhoneFor,
  dmCopyOf,
  groupMsgForDmCopy,
  isDmCopySkipped,
  rememberDmCopy,
  skipDmCopy,
  type ApprovalMirrorPost,
  decisionAllowed,
  findDuplicateEscalation,
  forgetApprovalGroup,
  isChatterText,
  rememberSent,
  FIXBOT_CONTROL_KEY,
  FIXBOT_HEARTBEAT_KEY,
  isUuid,
  platformOrgId,
  readPlatformSetting,
  resolveFixbotControl,
  resolveSupportDeskSettings,
  SUPPORT_DESK_SETTINGS_KEY,
  supportDeskSettings,
  supportRequestsCsv,
  writePlatformSetting,
} from './support-desk.util.js';
import { BOT_REVIEW_ACTION_FORMATS, mergeBotReviewWorkspace, resolveBotReviewWorkspaces } from './bot-review.util.js';

export type DeskActor = { userId: string | null; organizationId: string | null; role: string | null; isSuperAdmin: boolean; name?: string | null };

type EscalationRow = {
  id: string;
  platform_org_id: string;
  tenant_org_id: string;
  tenant_name: string | null;
  support_group_id: string | null;
  support_group_name: string | null;
  reporter_name: string | null;
  reporter_phone: string | null;
  source_message_ids: string[];
  title: string;
  summary: string;
  bot_findings: string | null;
  user_impact: string | null;
  suggested_priority: string | null;
  priority: string | null;
  status: string;
  analysis: Record<string, unknown> | null;
  approval_message_id: string | null;
  decided_by_name: string | null;
  decided_via: string | null;
  decision_note: string | null;
  decided_at: string | null;
  fix_job_id: string | null;
  fix_result: string | null;
  fixed_at: string | null;
  created_at: string;
  updated_at: string;
  open_questions?: number;
};

type EscalationFilters = { status?: unknown; tenantOrgId?: unknown; search?: unknown; limit?: unknown };

/** Most rows one CSV export returns. */
const EXPORT_MAX_ROWS = 5000;

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * Leadhood support desk: support groups for tenant workspaces, escalations that need a code change,
 * the owners' approval (WhatsApp approval group or the web desk) and FixBot's job log / controls.
 * Only owners and admins of the Leadhood workspace (or a super admin) use the desk.
 */
@Injectable()
export class SupportDeskService {
  private readonly logger = new Logger(SupportDeskService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly evolution: EvolutionApiClient,
    private readonly botLanguage: GroupBotLanguageService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private rows<T>(q: ReturnType<typeof sql>): Promise<T[]> {
    return this.db.execute(q) as unknown as Promise<T[]>;
  }

  // ── Access ──────────────────────────────────────────────────────────────────────────────────

  async canUseDesk(actor: DeskActor): Promise<boolean> {
    if (actor.isSuperAdmin) return true;
    if (!actor.organizationId || !['owner', 'admin'].includes(String(actor.role || '').toLowerCase())) return false;
    return (await platformOrgId(this.database)) === actor.organizationId;
  }

  async assertDesk(actor: DeskActor) {
    if (!(await this.canUseDesk(actor))) {
      throw new ForbiddenException('Only owners and admins of the Leadhood workspace can use the support desk.');
    }
  }

  private async platform(): Promise<string> {
    const id = await platformOrgId(this.database);
    if (!id) throw new BadRequestException('Set the Leadhood workspace in System Console first.');
    return id;
  }

  private async actorName(actor: DeskActor): Promise<string> {
    if (actor.name) return actor.name;
    if (!actor.userId) return 'Owner';
    const [u] = await this.rows<{ name: string }>(sql`SELECT name FROM users WHERE id = ${actor.userId}`);
    return u?.name || 'Owner';
  }

  // ── Escalations ─────────────────────────────────────────────────────────────────────────────

  async createEscalation(input: {
    platformOrgId: string;
    tenantOrgId: string;
    supportGroupId: string | null;
    reporterName: string | null;
    reporterPhone: string | null;
    sourceMessageIds: string[];
    title: string;
    summary: string;
    botFindings: string | null;
    userImpact: string | null;
    suggestedPriority: string;
  }): Promise<string> {
    return (await this.createOrJoinEscalation(input)).id;
  }

  /**
   * Same as createEscalation, but a problem that is already open for this workspace (a close title)
   * is not raised again: the new messages join the open escalation, so the approval group gets one
   * request and FixBot researches it once (owner 2026-11-25: two posts for the same signup issue).
   */
  async createOrJoinEscalation(input: Parameters<SupportDeskService['createEscalation']>[0]): Promise<{ id: string; joined: boolean; status: string }> {
    const open = await this.rows<{ id: string; title: string; status: string }>(sql`
      SELECT id, title, status FROM support_escalations
      WHERE tenant_org_id = ${input.tenantOrgId}
        AND status IN ('researching', 'awaiting_approval', 'approved', 'fixing')
        AND created_at > now() - interval '14 days'
      ORDER BY created_at DESC LIMIT 50`);
    const dup = findDuplicateEscalation(input.title, open);
    if (dup) {
      await this.db.execute(sql`
        UPDATE support_escalations
        SET source_message_ids = coalesce(source_message_ids, '[]'::jsonb) || ${JSON.stringify(input.sourceMessageIds)}::jsonb,
            updated_at = now()
        WHERE id = ${dup.id}`);
      await this.note(dup.id, 'event', 'bot', null, 'Support AI',
        `Reported again (joined, no new request): ${input.title}${input.summary ? `\n${input.summary.slice(0, 1500)}` : ''}`);
      return { id: dup.id, joined: true, status: dup.status };
    }
    const id = await this.insertEscalation(input);
    const [st] = await this.rows<{ status: string }>(sql`SELECT status FROM support_escalations WHERE id = ${id}`);
    return { id, joined: false, status: st?.status ?? 'researching' };
  }

  private async insertEscalation(input: Parameters<SupportDeskService['createEscalation']>[0]): Promise<string> {
    const [row] = await this.rows<{ id: string }>(sql`
      INSERT INTO support_escalations (platform_org_id, tenant_org_id, support_group_id, reporter_name, reporter_phone,
        source_message_ids, title, summary, bot_findings, user_impact, suggested_priority, priority, status)
      VALUES (${input.platformOrgId}, ${input.tenantOrgId}, ${input.supportGroupId}, ${input.reporterName}, ${input.reporterPhone},
        ${JSON.stringify(input.sourceMessageIds)}::jsonb, ${input.title}, ${input.summary}, ${input.botFindings}, ${input.userImpact},
        ${input.suggestedPriority}, ${input.suggestedPriority}, 'researching')
      RETURNING id`);
    await this.note(row.id, 'event', 'bot', null, 'Support AI', `Escalated: ${input.title}`);
    // Tell the owners right away; FixBot posts its full report (with the YES / NO question) next.
    const approval = await this.approvalGroup();
    if (approval) {
      const tenant = await this.orgName(input.tenantOrgId);
      const sent = await this.botLanguage.run(input.platformOrgId, { groupId: approval.id, groupJid: approval.group_jid }, () =>
        this.post(approval.provider_instance_id, approval.group_jid, bt('sd.newEscalation', {
          org: tenant,
          title: input.title,
          reporter: input.reporterName || input.reporterPhone || '—',
          priority: input.suggestedPriority,
        })),
      );
      const waId = sent?.key?.id;
      if (waId) {
        await this.db.execute(sql`UPDATE support_escalations SET approval_message_id = ${waId} WHERE id = ${row.id}`);
        await this.note(row.id, 'event', 'bot', null, 'Support AI', 'Posted in the approval group', waId);
      }
    }
    // An approver (owner) who reports the problem in a support group has already said yes: FixBot
    // starts the fix at once, like in the Problem & Solution group (owner 2026-11-22).
    const reporter = input.reporterPhone ? await this.approver(input.platformOrgId, input.reporterPhone, input.reporterName) : null;
    if (reporter) {
      await this.db.execute(sql`
        UPDATE support_escalations SET status = 'approved', decided_by_user_id = ${reporter.id}, decided_by_name = ${reporter.name},
          decided_via = 'whatsapp', decision_note = 'Reported by an approver in the support group', decided_at = now(), updated_at = now()
        WHERE id = ${row.id} AND status = 'researching'`);
      await this.note(row.id, 'event', 'whatsapp', reporter.id, reporter.name, 'Approved: reported by an approver in the support group');
      const fresh = await this.escalation(row.id);
      if (approval) {
        await this.botLanguage.run(input.platformOrgId, { groupId: approval.id, groupJid: approval.group_jid }, () =>
          this.post(approval.provider_instance_id, approval.group_jid, bt('sd.approvedBy', { name: reporter.name, title: input.title }),
            fresh.approval_message_id ? { id: fresh.approval_message_id, fromMe: true } : undefined),
        );
      }
      await this.tellTenant(fresh, bt('sd.tenantApproved'), '');
    }
    return row.id;
  }

  async list(actor: DeskActor, q: EscalationFilters) {
    await this.assertDesk(actor);
    const rows = await this.queryEscalations(q, Math.min(200, Math.max(1, Number(q.limit) || 100)));
    return { escalations: rows.map((r) => this.toItem(r)) };
  }

  /** The Requests list (same filters as list()) as a CSV file, for reports and offline follow-up. */
  async exportCsv(actor: DeskActor, q: EscalationFilters) {
    await this.assertDesk(actor);
    const rows = (await this.queryEscalations(q, EXPORT_MAX_ROWS)).map((r) => this.toItem(r));
    const csv = supportRequestsCsv(rows);
    return { csv, filename: `support-requests-${new Date().toISOString().slice(0, 10)}.csv`, count: rows.length };
  }

  private queryEscalations(q: EscalationFilters, limit: number) {
    const status = typeof q.status === 'string' && (ESCALATION_STATUSES as readonly string[]).includes(q.status) ? q.status : null;
    const open = q.status === 'open';
    const tenant = isUuid(q.tenantOrgId) ? q.tenantOrgId : null;
    const search = typeof q.search === 'string' && q.search.trim() ? `%${q.search.trim().slice(0, 80)}%` : null;
    return this.rows<EscalationRow>(sql`
      SELECT e.*, coalesce(nullif(trim(bp.company_name), ''), o.slug) AS tenant_name, g.subject AS support_group_name,
        (SELECT count(*)::int FROM support_escalation_notes n WHERE n.escalation_id = e.id AND n.kind = 'question' AND NOT n.answered) AS open_questions
      FROM support_escalations e
      JOIN organizations o ON o.id = e.tenant_org_id
      LEFT JOIN business_profiles bp ON bp.organization_id = e.tenant_org_id
      LEFT JOIN whatsapp_groups g ON g.id = e.support_group_id
      WHERE ${status ? sql`e.status = ${status}` : open ? sql`e.status IN ('researching','awaiting_approval','approved','fixing')` : sql`true`}
        AND ${tenant ? sql`e.tenant_org_id = ${tenant}` : sql`true`}
        AND ${search ? sql`(e.title ILIKE ${search} OR e.summary ILIKE ${search})` : sql`true`}
      ORDER BY CASE e.status WHEN 'awaiting_approval' THEN 0 WHEN 'researching' THEN 1 WHEN 'approved' THEN 2 WHEN 'fixing' THEN 3 ELSE 4 END,
        e.created_at DESC
      LIMIT ${limit}`);
  }

  async detail(actor: DeskActor, id: string) {
    await this.assertDesk(actor);
    const row = await this.escalation(id);
    const [notes, jobs] = await Promise.all([
      this.rows<any>(sql`SELECT id, kind, via, author_name, body, answered, created_at FROM support_escalation_notes WHERE escalation_id = ${id} ORDER BY created_at`),
      this.rows<any>(sql`SELECT * FROM fixbot_jobs WHERE escalation_id = ${id} ORDER BY started_at DESC LIMIT 20`),
    ]);
    return {
      escalation: this.toItem(row),
      notes: notes.map((n) => ({ id: n.id, kind: n.kind, via: n.via, authorName: n.author_name, body: n.body, answered: n.answered, createdAt: iso(n.created_at) })),
      jobs: jobs.map((j) => this.toJob(j)),
    };
  }

  /** Approve or reject (web desk, MCP or a YES / NO in the approval group). */
  async decide(actor: DeskActor, id: string, rawDecision: unknown, note: unknown, via: 'web' | 'whatsapp' | 'mcp' = 'web') {
    await this.assertDesk(actor);
    const decision = (['approve', 'reject', 'done'] as const).find((d) => d === rawDecision);
    if (!decision) throw new BadRequestException('Decision must be approve, reject or done.');
    const row = await this.escalation(id);
    if (!decisionAllowed(row.status, decision)) {
      throw new BadRequestException('This request is already decided.');
    }
    const name = await this.actorName(actor);
    const text = typeof note === 'string' ? note.trim().slice(0, 2000) : '';
    // done = the owners handled it outside FixBot (or it is already live): close it so FixBot never
    // works on it and the tenant is told it is done (owner 2026-11-25).
    const status = decision === 'approve' ? 'approved' : decision === 'done' ? 'fixed' : 'rejected';
    const label = decision === 'approve' ? 'Approved' : decision === 'done' ? 'Marked done (handled outside FixBot)' : 'Rejected';
    await this.db.execute(sql`
      UPDATE support_escalations SET status = ${status}, decided_by_user_id = ${actor.userId}, decided_by_name = ${name},
        decided_via = ${via}, decision_note = ${text || null}, decided_at = now(), updated_at = now(),
        fixed_at = CASE WHEN ${status} = 'fixed' THEN now() ELSE fixed_at END
      WHERE id = ${id}`);
    await this.note(id, 'event', via, actor.userId, name, `${label}${text ? `: ${text}` : ''}`);
    const approval = await this.approvalGroup();
    if (approval) {
      await this.botLanguage.run(row.platform_org_id, { groupId: approval.id, groupJid: approval.group_jid }, () =>
        this.post(
          approval.provider_instance_id,
          approval.group_jid,
          bt(decision === 'approve' ? 'sd.approvedBy' : decision === 'done' ? 'sd.doneBy' : 'sd.rejectedBy', { name, title: row.title }),
          row.approval_message_id ? { id: row.approval_message_id, fromMe: true } : undefined,
        ),
      );
    }
    await this.tellTenant(
      row,
      decision === 'approve' ? bt('sd.tenantApproved') : decision === 'done' ? bt('sd.tenantDone') : bt('sd.tenantRejected'),
      text && decision !== 'approve' ? text : '',
    );
    return this.detail(actor, id);
  }

  /** A question for FixBot before deciding; FixBot answers in the approval group and on the desk. */
  async ask(actor: DeskActor, id: string, question: unknown, via: 'web' | 'whatsapp' | 'mcp' = 'web', waMessageId: string | null = null) {
    await this.assertDesk(actor);
    const q = typeof question === 'string' ? question.trim().slice(0, 2000) : '';
    if (!q) throw new BadRequestException('Write a question.');
    const row = await this.escalation(id);
    const name = await this.actorName(actor);
    await this.note(row.id, 'question', via, actor.userId, name, q, waMessageId);
    if (via !== 'whatsapp') {
      const approval = await this.approvalGroup();
      if (approval) {
        await this.botLanguage.run(row.platform_org_id, { groupId: approval.id, groupJid: approval.group_jid }, () =>
          this.post(
            approval.provider_instance_id,
            approval.group_jid,
            bt('sd.questionFromDesk', { name, question: q }),
            row.approval_message_id ? { id: row.approval_message_id, fromMe: true } : undefined,
          ),
        );
      }
    }
    return this.detail(actor, id);
  }

  /** A message in the approval group: a YES / NO / question that replies to an escalation post. */
  async onApprovalMessage(job: GroupBotJobPayload, groupId: string) {
    if (job.fromMe) return;
    const text = (job.content || '').trim();
    if (!text) return;
    const platform = await this.platform();
    const approver = await this.approver(platform, job.participantPhone || job.participantJid, job.rawMessage?.pushName || null);
    if (!approver) return; // only the owners decide or ask
    const quoted = quotedMessageId(job.rawMessage);
    const actor: DeskActor = { userId: approver.id, organizationId: platform, role: approver.role, isSuperAdmin: approver.byPhone, name: approver.name };
    await this.botLanguage.run(platform, { groupId, groupJid: job.groupJid }, async () => {
      let row = quoted ? await this.escalationByMessage(quoted) : null;
      // "done" closes a request only as a reply to its post: a lone "done" between owners is chatter.
      const parsed = approvalDecision(text);
      const decision = parsed === 'done' && !row ? null : parsed;
      if (!row) {
        // Not a reply: with exactly one request waiting, a YES / NO / question is about that one.
        const waiting = await this.rows<{ id: string; title: string; tenant_name: string | null }>(sql`
          SELECT e.id, e.title, coalesce(nullif(trim(bp.company_name), ''), o.slug) AS tenant_name
          FROM support_escalations e JOIN organizations o ON o.id = e.tenant_org_id
          LEFT JOIN business_profiles bp ON bp.organization_id = e.tenant_org_id
          WHERE e.status IN ('researching', 'awaiting_approval') ORDER BY e.created_at`);
        if (waiting.length === 1) {
          // "ok" / "thanks" between owners is not a question for FixBot.
          if (!decision && isChatterText(text)) return;
          row = await this.escalation(waiting[0].id);
        } else if (decision) {
          const quote = { id: job.messageId, participant: job.participantJid, text };
          if (!waiting.length) await this.post(job.providerInstanceId, job.groupJid, bt('sd.nothingWaiting'), quote);
          else {
            const list = waiting.slice(0, 10).map((w, i) => `${i + 1}. ${w.title} (${w.tenant_name || '-'})`).join('\n');
            await this.post(job.providerInstanceId, job.groupJid, bt('sd.whichOne', { list }), quote);
          }
          return;
        } else return; // owners talking to each other
      }
      if (decision) {
        if (!decisionAllowed(row.status, decision)) {
          await this.post(job.providerInstanceId, job.groupJid, bt('sd.alreadyDecided', { status: row.status.replace('_', ' ') }), {
            id: job.messageId,
            participant: job.participantJid,
            text,
          });
          return;
        }
        // The rest of a "yes, but …" reply is the decision note FixBot follows.
        const note = text.replace(/^\S+\s*[,:-]?\s*/, '');
        await this.decide(actor, row.id, decision, note === text ? '' : note, 'whatsapp');
        return;
      }
      await this.ask(actor, row.id, text, 'whatsapp', job.messageId);
      await this.post(job.providerInstanceId, job.groupJid, bt('sd.questionNoted'), { id: job.messageId, participant: job.participantJid, text });
    });
  }

  // ── Personal copies of the approval group (Support desk → Settings → approvalDmPhones) ──────

  /** A post the group number sent into the approval group: send it to each listed number too. */
  async mirrorApprovalPost(job: ApprovalMirrorPost & { providerInstanceId: string; groupId: string }) {
    const settings = await supportDeskSettings(this.database);
    if (!settings.approvalDmPhones.length || settings.approvalGroupId !== job.groupId) return;
    if (await isDmCopySkipped(this.redis, job.messageId)) return;
    const platform = await this.platform();
    const text = await this.botLanguage.run(platform, { groupId: job.groupId, groupJid: job.groupJid }, async () =>
      job.type === 'text' ? job.text : `${job.text ? `${job.text}\n\n` : ''}${bt('sd.dmMediaInGroup', { type: job.type })}`,
    );
    if (!text.trim()) return;
    for (const phone of settings.approvalDmPhones) {
      const quotedCopy = await dmCopyOf(this.redis, job.quotedId, phone);
      const res = await this.sendDm(job.providerInstanceId, phone, text, quotedCopy ? { id: quotedCopy, fromMe: true } : undefined);
      await rememberDmCopy(this.redis, res?.key?.id, job.messageId, phone);
    }
  }

  /**
   * A personal message from a listed number that quotes a copy of an approval post: YES / NO / done
   * decides that request, anything else is a question for FixBot. Other messages never come here.
   */
  async onApprovalDm(job: { providerInstanceId: string; phone: string; name: string | null; messageId: string; text: string; groupMsgId: string }) {
    const settings = await supportDeskSettings(this.database);
    const listed = approvalDmPhoneFor(settings, job.phone);
    const approval = await this.approvalGroup();
    const text = (job.text || '').trim();
    if (!listed || !approval || !text) return;
    const platform = await this.platform();
    const approver = await this.approver(platform, listed, job.name);
    if (!approver) return;
    const actor: DeskActor = { userId: approver.id, organizationId: platform, role: approver.role, isSuperAdmin: approver.byPhone, name: approver.name };
    const reply = (t: string) => this.sendDm(job.providerInstanceId, listed, t, { id: job.messageId });
    await this.botLanguage.run(platform, { groupId: approval.id, groupJid: approval.group_jid }, async () => {
      const row = await this.escalationByMessage(job.groupMsgId);
      if (!row) {
        await reply(bt('sd.dmNotARequest'));
        return;
      }
      const decision = approvalDecision(text);
      if (decision) {
        if (!decisionAllowed(row.status, decision)) {
          await reply(bt('sd.alreadyDecided', { status: row.status.replace('_', ' ') }));
          return;
        }
        const note = text.replace(/^\S+\s*[,:-]?\s*/, '');
        // The decision post in the approval group comes back here as a copy: that is the confirmation.
        await this.decide(actor, row.id, decision, note === text ? '' : note, 'whatsapp');
        return;
      }
      if (isChatterText(text)) return;
      await this.ask(actor, row.id, text, 'whatsapp', job.messageId);
      // FixBot reads questions in the approval group: put it there (no copy back to this chat).
      const posted = await this.post(
        approval.provider_instance_id,
        approval.group_jid,
        bt('sd.questionFromDm', { name: approver.name, question: text }),
        row.approval_message_id ? { id: row.approval_message_id, fromMe: true } : undefined,
      );
      await skipDmCopy(this.redis, posted?.key?.id);
      await reply(bt('sd.questionNoted'));
    });
  }

  /** The DM copy that a personal message quotes, as the approval-group message it stands for. */
  async approvalDmTarget(phone: string, quotedId: string | null): Promise<string | null> {
    if (!quotedId) return null;
    const settings = await supportDeskSettings(this.database);
    if (!approvalDmPhoneFor(settings, phone)) return null;
    return groupMsgForDmCopy(this.redis, quotedId);
  }

  private async sendDm(instance: string, phone: string, text: string, quoted?: { id: string; fromMe?: boolean }): Promise<any> {
    try {
      return await this.evolution.sendText(instance, phone, text, quoted);
    } catch {
      return this.evolution.sendText(instance, phone, text).catch((err) => {
        this.logger.warn(`approval copy to ${phone.slice(-4)} failed: ${err?.message || err}`);
        return null;
      });
    }
  }

  // ── Groups & settings ─────────────────────────────────────────────────────────────────────

  /** Every WhatsApp group of the Leadhood workspace, with its support target (for pickers and the list). */
  async groups(actor: DeskActor) {
    await this.assertDesk(actor);
    const platform = await this.platform();
    const rows = await this.rows<any>(sql`
      SELECT g.id, g.subject, g.group_jid, g.last_message_at, g.action_config->>'type' AS action_type,
        g.action_config->>'supportOrgId' AS support_org_id,
        coalesce(nullif(trim(bp.company_name), ''), o.slug) AS support_org_name,
        (SELECT count(*)::int FROM support_escalations e WHERE e.support_group_id = g.id AND e.status IN ('researching','awaiting_approval','approved','fixing')) AS open_escalations,
        (SELECT max(r.created_at) FROM group_action_runs r WHERE r.group_id = g.id AND r.action_type = 'provide_support') AS last_answer_at
      FROM whatsapp_groups g
      LEFT JOIN organizations o ON o.id::text = g.action_config->>'supportOrgId'
      LEFT JOIN business_profiles bp ON bp.organization_id = o.id
      WHERE g.organization_id = ${platform}
      ORDER BY (g.action_config->>'type' = 'provide_support') DESC NULLS LAST, g.last_message_at DESC NULLS LAST
      LIMIT 500`);
    return {
      platformOrgId: platform,
      groups: rows.map((g) => ({
        id: g.id,
        subject: g.subject,
        actionType: g.action_type || 'none',
        supportOrgId: g.action_type === 'provide_support' ? g.support_org_id : null,
        supportOrgName: g.action_type === 'provide_support' ? g.support_org_name : null,
        openEscalations: Number(g.open_escalations || 0),
        lastMessageAt: iso(g.last_message_at),
        lastAnswerAt: iso(g.last_answer_at),
      })),
    };
  }

  async getSettings(actor: DeskActor) {
    await this.assertDesk(actor);
    const platform = await this.platform();
    const settings = await supportDeskSettings(this.database);
    const members = await this.rows<{ id: string; name: string; role: string }>(sql`
      SELECT u.id, u.name, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
      WHERE m.organization_id = ${platform} AND m.role IN ('owner', 'admin', 'manager') ORDER BY m.role, u.name`);
    return { settings, members };
  }

  async updateSettings(actor: DeskActor, input: Record<string, unknown>) {
    await this.assertDesk(actor);
    const platform = await this.platform();
    const current = await supportDeskSettings(this.database);
    // botReviewWorkspaces merges by workspace id (only the sent workspaces change); use
    // updateBotReviewWorkspace for one workspace's fields.
    const sent = Object.fromEntries(Object.entries(input || {}).filter(([, v]) => v !== undefined));
    if (sent.botReviewWorkspaces && typeof sent.botReviewWorkspaces === 'object') {
      sent.botReviewWorkspaces = { ...current.botReviewWorkspaces, ...resolveBotReviewWorkspaces(sent.botReviewWorkspaces) };
    }
    const next = resolveSupportDeskSettings({ ...current, ...sent });
    for (const gid of [next.approvalGroupId, next.fixGroupId]) {
      if (!gid) continue;
      const [g] = await this.rows<{ id: string }>(sql`SELECT id FROM whatsapp_groups WHERE id = ${gid} AND organization_id = ${platform}`);
      if (!g) throw new BadRequestException('Group not found in the Leadhood workspace.');
    }
    for (const gid of next.botReviewGroupIds) {
      const [g] = await this.rows<{ id: string }>(sql`
        SELECT id FROM whatsapp_groups WHERE id = ${gid} AND organization_id = ${platform} AND action_config->>'type' = 'provide_support'`);
      if (!g) throw new BadRequestException('Bot review needs a support group of the Leadhood workspace.');
    }
    if (next.approvalGroupId && next.approvalGroupId === next.fixGroupId) {
      throw new BadRequestException('Use different groups for approvals and fixes.');
    }
    await writePlatformSetting(this.database, SUPPORT_DESK_SETTINGS_KEY, next as unknown as Record<string, unknown>, actor.userId);
    forgetApprovalGroup();
    return this.getSettings(actor);
  }

  /**
   * F3: one supported workspace's bot review options (only the sent fields change; reset = back to
   * the defaults). Same people as the rest of the desk settings.
   */
  async updateBotReviewWorkspace(
    actor: DeskActor,
    input: {
      tenantOrgId?: unknown;
      actionFormat?: unknown;
      dailySummary?: unknown;
      dailySummaryHour?: unknown;
      screenshot?: unknown;
      screenshotMessages?: unknown;
      knowBox?: unknown;
      reasons?: unknown;
      perHour?: unknown;
      reset?: unknown;
    },
  ) {
    await this.assertDesk(actor);
    const tenant = typeof input.tenantOrgId === 'string' ? input.tenantOrgId.trim() : '';
    if (!isUuid(tenant)) throw new BadRequestException('Pick the workspace (tenantOrgId from list_support_groups).');
    const [org] = await this.rows<{ id: string }>(sql`SELECT id FROM organizations WHERE id = ${tenant} AND deleted_at IS NULL`);
    if (!org) throw new BadRequestException('Workspace not found.');
    if (input.actionFormat !== undefined && !(BOT_REVIEW_ACTION_FORMATS as readonly string[]).includes(String(input.actionFormat))) {
      throw new BadRequestException('Card actions must be numbered, poll or buttons.');
    }
    if (input.screenshotMessages !== undefined) {
      const n = Number(input.screenshotMessages);
      if (!Number.isInteger(n) || n < 6 || n > 30) throw new BadRequestException('Messages on the chat picture must be a whole number from 6 to 30.');
    }
    if (input.perHour !== undefined) {
      const n = Number(input.perHour);
      if (!Number.isInteger(n) || n < 1 || n > 60) throw new BadRequestException('Cards per hour must be a whole number from 1 to 60.');
    }
    if (input.dailySummaryHour !== undefined) {
      const h = Number(input.dailySummaryHour);
      if (!Number.isInteger(h) || h < 0 || h > 23) throw new BadRequestException('The summary hour must be a whole number from 0 to 23.');
    }
    const current = await supportDeskSettings(this.database);
    const workspaces = mergeBotReviewWorkspace(
      current.botReviewWorkspaces,
      tenant,
      input.reset === true
        ? null
        : {
            actionFormat: input.actionFormat as any,
            dailySummary: typeof input.dailySummary === 'boolean' ? input.dailySummary : undefined,
            dailySummaryHour: input.dailySummaryHour !== undefined ? Number(input.dailySummaryHour) : undefined,
            screenshot: typeof input.screenshot === 'boolean' ? input.screenshot : undefined,
            screenshotMessages: input.screenshotMessages !== undefined ? Number(input.screenshotMessages) : undefined,
            knowBox: typeof input.knowBox === 'boolean' ? input.knowBox : undefined,
            reasons: Array.isArray(input.reasons) ? (input.reasons as any) : undefined,
            perHour: input.perHour !== undefined ? Number(input.perHour) : undefined,
          },
    );
    const next = resolveSupportDeskSettings({ ...current, botReviewWorkspaces: workspaces });
    await writePlatformSetting(this.database, SUPPORT_DESK_SETTINGS_KEY, next as unknown as Record<string, unknown>, actor.userId);
    return this.getSettings(actor);
  }

  /** F3: only the Leadhood workspace's owner or a super admin may post a test card to a real group. */
  async canSendTestCard(actor: DeskActor): Promise<boolean> {
    if (actor.isSuperAdmin) return true;
    if (String(actor.role || '').toLowerCase() !== 'owner') return false;
    return (await platformOrgId(this.database)) === actor.organizationId;
  }

  // ── FixBot ──────────────────────────────────────────────────────────────────────────────────

  async overview(actor: DeskActor) {
    await this.assertDesk(actor);
    const [counts, heartbeat, control, jobs, groups, settings] = await Promise.all([
      this.rows<{ status: string; n: number }>(sql`SELECT status, count(*)::int AS n FROM support_escalations GROUP BY status`),
      readPlatformSetting(this.database, FIXBOT_HEARTBEAT_KEY),
      readPlatformSetting(this.database, FIXBOT_CONTROL_KEY),
      this.rows<any>(sql`SELECT * FROM fixbot_jobs ORDER BY started_at DESC LIMIT 15`),
      this.rows<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM whatsapp_groups WHERE organization_id = ${await this.platform()} AND action_config->>'type' = 'provide_support'`),
      supportDeskSettings(this.database),
    ]);
    const byStatus = Object.fromEntries(counts.map((c) => [c.status, Number(c.n)]));
    const [week] = await this.rows<{ fixed: number; new: number }>(sql`
      SELECT count(*) FILTER (WHERE status = 'fixed' AND fixed_at > now() - interval '7 days')::int AS fixed,
             count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new
      FROM support_escalations`);
    const at = typeof heartbeat.at === 'string' ? heartbeat.at : null;
    return {
      counts: byStatus,
      week: { fixed: Number(week?.fixed || 0), new: Number(week?.new || 0) },
      supportGroups: Number(groups[0]?.n || 0),
      configured: { approvalGroup: !!settings.approvalGroupId, fixGroup: !!settings.fixGroupId },
      supportPaused: settings.supportPaused,
      fixbot: {
        online: !!at && Date.now() - Date.parse(at) < 3 * 60 * 1000,
        lastSeenAt: at,
        running: Array.isArray(heartbeat.running) ? heartbeat.running : [],
        control: resolveFixbotControl(control),
      },
      recentJobs: jobs.map((j) => this.toJob(j)),
    };
  }

  async jobs(actor: DeskActor, q: { limit?: unknown; status?: unknown }) {
    await this.assertDesk(actor);
    const limit = Math.min(300, Math.max(1, Number(q.limit) || 100));
    const status = typeof q.status === 'string' && /^[a-z]{3,16}$/.test(q.status) ? q.status : null;
    const rows = await this.rows<any>(sql`
      SELECT j.*, e.title AS escalation_title FROM fixbot_jobs j LEFT JOIN support_escalations e ON e.id = j.escalation_id
      WHERE ${status ? sql`j.status = ${status}` : sql`true`}
      ORDER BY j.started_at DESC LIMIT ${limit}`);
    return { jobs: rows.map((j) => this.toJob(j)) };
  }

  async setControl(actor: DeskActor, input: { paused?: unknown; stopJobId?: unknown }) {
    await this.assertDesk(actor);
    const current = resolveFixbotControl(await readPlatformSetting(this.database, FIXBOT_CONTROL_KEY));
    const next = { ...current, updatedAt: new Date().toISOString(), updatedBy: await this.actorName(actor) };
    if (typeof input.paused === 'boolean') next.paused = input.paused;
    if (typeof input.stopJobId === 'string' && /^[\w-]{1,64}$/.test(input.stopJobId)) {
      next.stopJobIds = [...current.stopJobIds.filter((x) => x !== input.stopJobId), input.stopJobId].slice(-50);
    }
    await writePlatformSetting(this.database, FIXBOT_CONTROL_KEY, next as unknown as Record<string, unknown>, actor.userId);
    return { control: resolveFixbotControl(next) };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

  private toItem(r: EscalationRow) {
    return {
      id: r.id,
      tenantOrgId: r.tenant_org_id,
      tenantName: r.tenant_name ?? null,
      supportGroupId: r.support_group_id,
      supportGroupName: r.support_group_name ?? null,
      reporterName: r.reporter_name,
      reporterPhone: r.reporter_phone,
      title: r.title,
      summary: r.summary,
      botFindings: r.bot_findings,
      userImpact: r.user_impact,
      suggestedPriority: r.suggested_priority,
      priority: r.priority || r.suggested_priority,
      status: r.status,
      analysis: r.analysis,
      decidedByName: r.decided_by_name,
      decidedVia: r.decided_via,
      decisionNote: r.decision_note,
      decidedAt: iso(r.decided_at),
      fixJobId: r.fix_job_id,
      fixResult: r.fix_result,
      fixedAt: iso(r.fixed_at),
      openQuestions: Number(r.open_questions || 0),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    };
  }

  private toJob(j: any) {
    return {
      id: j.id,
      root: j.root,
      kind: j.kind,
      status: j.status,
      topic: j.topic,
      result: j.result,
      escalationId: j.escalation_id,
      escalationTitle: j.escalation_title ?? null,
      messageCount: Number(j.message_count || 0),
      startedAt: iso(j.started_at),
      endedAt: iso(j.ended_at),
    };
  }

  private async escalation(id: string): Promise<EscalationRow> {
    if (!isUuid(id)) throw new NotFoundException('Request not found.');
    const [row] = await this.rows<EscalationRow>(sql`
      SELECT e.*, coalesce(nullif(trim(bp.company_name), ''), o.slug) AS tenant_name, g.subject AS support_group_name,
        (SELECT count(*)::int FROM support_escalation_notes n WHERE n.escalation_id = e.id AND n.kind = 'question' AND NOT n.answered) AS open_questions
      FROM support_escalations e JOIN organizations o ON o.id = e.tenant_org_id
      LEFT JOIN business_profiles bp ON bp.organization_id = e.tenant_org_id
      LEFT JOIN whatsapp_groups g ON g.id = e.support_group_id
      WHERE e.id = ${id}`);
    if (!row) throw new NotFoundException('Request not found.');
    return row;
  }

  /** The escalation a reply in the approval group points at (its notice, report, answer or decision post). */
  private async escalationByMessage(waId: string): Promise<EscalationRow | null> {
    const [hit] = await this.rows<{ id: string }>(sql`
      SELECT id FROM support_escalations WHERE approval_message_id = ${waId}
      UNION SELECT escalation_id FROM support_escalation_notes WHERE wa_message_id = ${waId}
      LIMIT 1`);
    return hit ? this.escalation(hit.id) : null;
  }

  private async note(id: string, kind: string, via: string, userId: string | null, name: string | null, body: string, waId: string | null = null) {
    await this.db.execute(sql`
      INSERT INTO support_escalation_notes (escalation_id, kind, via, author_user_id, author_name, body, wa_message_id)
      VALUES (${id}, ${kind}, ${via}, ${userId}, ${name}, ${body.slice(0, 8000)}, ${waId})`);
  }

  private async approvalGroup() {
    const settings = await supportDeskSettings(this.database);
    if (!settings.approvalGroupId) return null;
    const [g] = await this.rows<{ id: string; group_jid: string; provider_instance_id: string }>(sql`
      SELECT id, group_jid, provider_instance_id FROM whatsapp_groups WHERE id = ${settings.approvalGroupId}`);
    return g ?? null;
  }


  /** A Leadhood member allowed to approve: on the approver list, or (empty list) an owner / admin. */
  private async approver(
    platform: string,
    phoneOrJid: string,
    senderName: string | null,
  ): Promise<{ id: string | null; name: string; role: string; byPhone: boolean } | null> {
    const tail = phoneKey(phoneOrJid);
    if (!tail || tail.length < 10) return null;
    const settings = await supportDeskSettings(this.database);
    const [m] = await this.rows<{ id: string; name: string; role: string }>(sql`
      SELECT u.id, u.name, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
      WHERE m.organization_id = ${platform} AND ${profileHasPhoneTail(sql`u.profile`, tail)} LIMIT 1`);
    if (m) {
      const listed = settings.approverUserIds.length
        ? settings.approverUserIds.includes(m.id)
        : ['owner', 'admin'].includes(String(m.role).toLowerCase());
      if (listed) return { ...m, byPhone: false };
    }
    // A founder who is not a Leadhood member: approved by WhatsApp number (Support desk → Settings).
    if ([...settings.approverPhones, ...settings.approvalDmPhones].some((p) => phoneKey(p) === tail)) {
      return { id: m?.id ?? null, name: m?.name || senderName || `+${tail}`, role: 'owner', byPhone: true };
    }
    return null;
  }

  private async tellTenant(row: EscalationRow, text: string, extra: string) {
    if (!row.support_group_id) return;
    const [g] = await this.rows<{ id: string; group_jid: string; provider_instance_id: string }>(sql`
      SELECT id, group_jid, provider_instance_id FROM whatsapp_groups WHERE id = ${row.support_group_id}`);
    if (!g) return;
    const firstMsg = (row.source_message_ids || [])[0];
    await this.botLanguage.run(row.platform_org_id, { groupId: g.id, groupJid: g.group_jid }, () =>
      this.post(g.provider_instance_id, g.group_jid, `${text}${extra ? `\n${extra}` : ''}`, firstMsg ? { id: firstMsg } : undefined),
    );
  }

  private async orgName(org: string): Promise<string> {
    const [r] = await this.rows<{ name: string }>(sql`
      SELECT coalesce(nullif(trim(bp.company_name), ''), o.slug) AS name
      FROM organizations o LEFT JOIN business_profiles bp ON bp.organization_id = o.id WHERE o.id = ${org}`);
    return r?.name || '—';
  }

  private async post(instance: string, groupJid: string, text: string, quoted?: { id: string; participant?: string; fromMe?: boolean; text?: string }): Promise<any> {
    let res: any = null;
    try {
      res = await this.evolution.sendText(instance, groupJid, text, quoted);
    } catch {
      res = await this.evolution.sendText(instance, groupJid, text).catch((err) => {
        this.logger.warn(`support desk post failed: ${err?.message || err}`);
        return null;
      });
    }
    await rememberSent(this.redis, res?.key?.id);
    return res;
  }
}

export { PRIORITIES };
