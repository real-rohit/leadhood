import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import type { TaskEngineLanguage } from '../../core/database/schema/task_engine.js';
import { TaskEngineLanguageService } from '../task-engine/task-engine-language.service.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';
import { normalizeGroupJid } from './block-bot.types.js';
import { runInBotLang } from './group-bot-lang.js';

/** Which language the bot replies in, per group: the group's setting, else the org default. */
@Injectable()
export class GroupBotLanguageService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => TaskEngineLanguageService))
    private readonly languages: TaskEngineLanguageService,
  ) {}

  async forGroup(org: string, where: { groupId?: string | null; groupJid?: string | null }): Promise<TaskEngineLanguage> {
    let raw: unknown = null;
    if (where.groupId) {
      const rows = (await this.db.db.execute(sql`
        SELECT action_config FROM whatsapp_groups WHERE id = ${where.groupId} AND organization_id = ${org} LIMIT 1`)) as unknown as Array<{ action_config: unknown }>;
      raw = rows[0]?.action_config;
    } else if (where.groupJid) {
      const jid = normalizeGroupJid(where.groupJid);
      const rows = (await this.db.db.execute(sql`
        SELECT action_config FROM whatsapp_groups
        WHERE organization_id = ${org} AND (group_jid = ${where.groupJid} OR group_jid = ${jid}) LIMIT 1`)) as unknown as Array<{ action_config: unknown }>;
      raw = rows[0]?.action_config;
    }
    const own = resolveGroupActionConfig(raw).replyLanguage;
    if (own) return own;
    return this.languages.orgDefault(org).catch(() => 'english' as const);
  }

  /** Run one bot job with its group's reply language set. */
  async run<T>(org: string, where: { groupId?: string | null; groupJid?: string | null }, fn: () => Promise<T>): Promise<T> {
    const lang = await this.forGroup(org, where).catch(() => 'english' as const);
    return runInBotLang(lang, fn);
  }
}
