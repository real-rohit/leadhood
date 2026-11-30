import { createHash } from 'node:crypto';
import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { profileHasPhoneTail } from '../../shared/utils/member-phones.util.js';
import {
  resolveOrgTimezone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import type { GroupBotJobPayload } from '../block-bot/block-bot.types.js';
import { bt } from '../block-bot/group-bot-lang.js';
import { GroupBotLanguageService } from '../block-bot/group-bot-language.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import type { MessageKey } from '../task-engine/i18n/translate.js';
import { TaskEngineNotifierService } from '../task-engine/task-engine-notifier.service.js';
import {
  changesSetup,
  cleanGroupCommand,
  EM_GROUP_SCHEMA,
  EM_GROUP_SYSTEM,
  type EmDay,
  memberLines,
  patchForCommand,
  reportLines,
  type Say,
  settingsLines,
} from './morning-em-group.util.js';
import { MorningEmService } from './morning-em.service.js';
import { minutesOf, parseMorningEmSettings } from './morning-em.util.js';

/** AI operation that reads what a group message asks for. */
export const MORNING_EM_GROUP_OP = 'group_em_command';

const CLAIM_TTL = 6 * 3600;
/** How long a text we posted is remembered, so its echo from the group number is not read as a message. */
const SENT_TTL = 15 * 60;
const REPORT_LOCK_TTL = 36 * 3600;
const TICK_MS = 5 * 60_000;
/** The report is still posted this long after its time (server restart, number offline). */
const REPORT_WINDOW_MIN = 180;

const say: Say = (key, params) => bt(key as MessageKey, params);

interface Member {
  id: string;
  name: string;
  role: string;
}

/**
 * The Morning EM in a WhatsApp group: the daily report posted at the set time, and messages typed
 * in a group whose AI action is "Morning EM meeting" — reports for anyone the group lets in, setup
 * changes only from an owner or admin of the organization.
 */
@Injectable()
export class MorningEmGroupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MorningEmGroupService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly em: MorningEmService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit(): void {
    // Like every scheduled job: not on servers started without background workers.
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    this.timer = setInterval(() => {
      void this.postDueReports().catch((err) =>
        this.logger.warn(`EM report run: ${String(err)}`),
      );
    }, TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ── daily report ─────────────────────────────────────────────────────────

  /** Posts today's report in every organization whose report time has come; once a day each. */
  async postDueReports(now = new Date()): Promise<number> {
    const orgs = (await this.db.db.execute(sql`
      SELECT id, settings FROM organizations
      WHERE deleted_at IS NULL
        AND settings->'morningEm'->>'enabled' = 'true'
        AND coalesce(settings->'morningEm'->>'reportGroupId', '') <> ''`)) as unknown as Array<{
      id: string;
      settings: Record<string, any> | null;
    }>;
    let posted = 0;
    for (const org of orgs) {
      try {
        const all = org.settings || {};
        const settings = parseMorningEmSettings(all.morningEm);
        if (!settings.reportGroupId) continue;
        const tz = resolveOrgTimezone(all);
        const parts = zonedParts(now, tz);
        const minute = parts.hour * 60 + parts.minute;
        const due = minutesOf(settings.reportTime);
        if (minute < due || minute >= due + REPORT_WINDOW_MIN) continue;
        const day = zonedDateKey(now, tz);
        const lock = `em-group:report:${org.id}:${day}`;
        if (!(await this.redis.setIfNotExists(lock, '1', REPORT_LOCK_TTL)))
          continue;
        const sent = await this.postReport(org.id, settings.reportGroupId, day);
        if (sent) posted += 1;
        else await this.redis.del(lock).catch(() => undefined);
      } catch (err) {
        this.logger.warn(`EM report for ${org.id}: ${String(err)}`);
      }
    }
    return posted;
  }

  /** Builds the day's report in the group's language and queues it to the group. */
  async postReport(
    organizationId: string,
    groupId: string,
    day?: string,
  ): Promise<boolean> {
    const language = this.moduleRef.get(GroupBotLanguageService, {
      strict: false,
    });
    const notifier = this.moduleRef.get(TaskEngineNotifierService, {
      strict: false,
    });
    const list = (await this.em.dayList(
      organizationId,
      day,
    )) as unknown as EmDay;
    const text = await language.run(organizationId, { groupId }, () =>
      Promise.resolve(reportLines(list, say).join('\n')),
    );
    await this.redis
      .set(this.sentKey(organizationId, text), '1', SENT_TTL)
      .catch(() => undefined);
    const result = await notifier.postToGroup(organizationId, groupId, text);
    if (result !== 'queued')
      this.logger.warn(`EM report for ${organizationId} not sent: ${result}`);
    return result === 'queued';
  }

  // ── messages typed in the group ──────────────────────────────────────────

  /** One message from an allowed member of a "Morning EM meeting" group. */
  async handle(
    job: GroupBotJobPayload,
    input: { senderKey: string; text: string },
  ): Promise<unknown> {
    const text = input.text.trim();
    if (text.length < 3 || !job.messageId) return;
    const org = job.organizationId;
    if (
      !(await this.redis.setIfNotExists(
        `em-group:claim:${org}:${job.messageId}`,
        '1',
        CLAIM_TTL,
      ))
    )
      return;

    // A message from the group number's own phone is either the owner typing on it or one of our
    // own posts coming back: ours are remembered when sent and skipped here.
    if (
      job.fromMe &&
      (await this.redis.get(this.sentKey(org, text)).catch(() => null))
    )
      return;

    const members = await this.members(org);
    const sender =
      (await this.memberByPhone(org, input.senderKey)) ??
      (job.fromMe ? await this.numberOwner(org, job.instanceDbId) : null);
    // People outside the team (a number added to the group by mistake) get no data and no reply.
    if (!sender) return;

    let raw: unknown;
    try {
      const aiCore = this.moduleRef.get(AiCoreService, { strict: false });
      const prompt = [
        `Team list (id | name):\n${members.map((m) => `- ${m.id} | ${m.name}`).join('\n')}`,
        `Message from ${sender.name}:\n${text.slice(0, 2000)}`,
      ].join('\n\n');
      raw = await aiCore.generateStructured(
        org,
        MORNING_EM_GROUP_OP,
        prompt,
        EM_GROUP_SCHEMA,
        EM_GROUP_SYSTEM,
        'low',
      );
    } catch (err) {
      this.logger.warn(`EM group message ${job.messageId}: ${String(err)}`);
      return this.reply(job, bt('gb.em.failed'));
    }
    const cmd = cleanGroupCommand(raw, new Set(members.map((m) => m.id)));
    if (cmd.action === 'none') return;
    const names = new Map(members.map((m) => [m.id, m.name]));
    const admin = sender.role === 'owner' || sender.role === 'admin';
    const viewer = {
      organizationId: org,
      userId: sender.id,
      role: sender.role,
    };

    try {
      if (cmd.action === 'help') {
        return this.reply(
          job,
          [1, 2, 3, 4, 5, 8, 6, 7]
            .map((k) => bt(`gb.em.help${k}` as MessageKey))
            .join('\n'),
        );
      }
      // Reports name every member's numbers and answers: the group's allowed members may read them
      // (the owner chose who is in the group); changing anything stays with owner / admin.
      if (cmd.action === 'report') {
        const list = (await this.em.dayList(
          org,
          cmd.day ?? undefined,
        )) as unknown as EmDay;
        return this.reply(job, reportLines(list, say).join('\n'));
      }
      if (cmd.action === 'member') {
        const list = (await this.em.dayList(
          org,
          cmd.day ?? undefined,
        )) as unknown as EmDay;
        const one = list.sessions.find((s) => s.userId === cmd.memberId);
        const name = names.get(cmd.memberId!) || '—';
        return this.reply(
          job,
          one
            ? memberLines(one, list.day, say).join('\n')
            : bt('gb.em.memberNone', { name, day: list.day }),
        );
      }
      if (cmd.action === 'settings') {
        return this.reply(
          job,
          settingsLines(await this.em.getSettings(viewer), names, say).join(
            '\n',
          ),
        );
      }
      if (changesSetup(cmd.action) && !admin)
        return this.reply(job, bt('gb.em.ownerOnly'));
      if (cmd.action === 'skip_today') {
        await this.em.skipToday(viewer, cmd.memberId!);
        return this.reply(
          job,
          bt('gb.em.skipped', { name: names.get(cmd.memberId!) || '—' }),
        );
      }
      const settings = await this.em.getSettings(viewer);
      const patch = patchForCommand(cmd, settings);
      if (!patch) {
        const needsList =
          cmd.action === 'turn_off' &&
          !!cmd.memberId &&
          settings.enabled &&
          settings.userIds.length === 0;
        return this.reply(
          job,
          bt(needsList ? 'gb.em.offNeedsList' : 'gb.em.nothing'),
        );
      }
      try {
        await this.em.updateSettings(viewer, patch);
      } catch {
        return this.reply(job, bt('gb.em.notValid'));
      }
      return this.reply(
        job,
        cmd.memberId
          ? bt('gb.em.savedFor', { name: names.get(cmd.memberId) || '—' })
          : bt('gb.em.saved'),
      );
    } catch (err) {
      this.logger.warn(
        `EM group command ${cmd.action} (${job.messageId}): ${String(err)}`,
      );
      return this.reply(job, bt('gb.em.failed'));
    }
  }

  private async members(org: string): Promise<Member[]> {
    return (await this.db.db.execute(sql`
      SELECT u.id, u.name, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${org} AND u.deleted_at IS NULL AND u.status = 'active'
      ORDER BY u.name LIMIT 300`)) as unknown as Member[];
  }

  private async memberByPhone(
    org: string,
    phone: string,
  ): Promise<Member | null> {
    if (!phone || !/^\d{10}$/.test(phone)) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT u.id, u.name, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${org} AND u.deleted_at IS NULL AND u.status = 'active'
        AND ${profileHasPhoneTail(sql`u.profile`, phone)}
      LIMIT 1`)) as unknown as Member[];
    return rows[0] ?? null;
  }

  private sentKey(org: string, text: string): string {
    return `em-group:sent:${org}:${createHash('sha1').update(text.trim()).digest('hex')}`;
  }

  /** Who a message typed on the group number's own phone is from: that number's owner, else the org owner. */
  private async numberOwner(
    org: string,
    instanceDbId: string,
  ): Promise<Member | null> {
    const rows = (await this.db.db.execute(sql`
      SELECT u.id, u.name, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${org} AND m.user_id = coalesce(
        (SELECT owned_by_user_id FROM whatsapp_instances WHERE id = ${instanceDbId}),
        (SELECT user_id FROM organization_memberships WHERE organization_id = ${org} AND role = 'owner' LIMIT 1))
      LIMIT 1`)) as unknown as Member[];
    return rows[0] ?? null;
  }

  private async reply(job: GroupBotJobPayload, text: string): Promise<void> {
    await this.redis
      .set(this.sentKey(job.organizationId, text), '1', SENT_TTL)
      .catch(() => undefined);
    const evolution = this.moduleRef.get(EvolutionApiClient, { strict: false });
    const quoted = job.messageId
      ? { id: job.messageId, participant: job.participantJid || undefined }
      : undefined;
    try {
      await evolution.sendText(
        job.providerInstanceId,
        job.groupJid,
        text,
        quoted,
      );
    } catch {
      // A quote WhatsApp refuses must not lose the answer.
      await evolution
        .sendText(job.providerInstanceId, job.groupJid, text)
        .catch((err) => {
          this.logger.warn(`EM group reply ${job.messageId}: ${String(err)}`);
        });
    }
  }
}
