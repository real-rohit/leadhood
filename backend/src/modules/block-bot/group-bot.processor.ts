import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { GroupActionService, type EvaluateJob } from './group-action.service.js';
import { GroupCallRecordingService, type CallRecordingAskJob } from './group-call-recording.service.js';
import type { GroupBotJobPayload } from './block-bot.types.js';
import { GroupBotLanguageService } from './group-bot-language.service.js';
import { GROUP_BOT_QUEUE } from './block-bot.constants.js';

/** Group actions: incoming group messages and the delayed "read the draft now" step. */
@Injectable()
@Processor(GROUP_BOT_QUEUE)
export class GroupBotProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(GroupBotProcessor.name);

  constructor(
    private readonly groupActions: GroupActionService,
    private readonly callRecordings: GroupCallRecordingService,
    private readonly botLanguage: GroupBotLanguageService,
    @InjectQueue(GROUP_BOT_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  /** Form groups: a reminder about entries still missing answers, twice a day (11:00 and 17:00 India time). */
  async onModuleInit() {
    await this.queue
      .add('missing-reminders', {}, {
        repeat: { pattern: '0 11,17 * * *', tz: 'Asia/Kolkata' },
        jobId: 'group-missing-reminders',
        removeOnComplete: true,
        removeOnFail: 20,
      })
      .catch((err) => this.logger.warn(`missing reminder schedule failed: ${err?.message || err}`));
    // Saves cut off by a restart (every deploy) are finished a minute or two after the new server is up.
    await this.queue
      .add('recover-saves', {}, {
        repeat: { every: 60_000 },
        jobId: 'group-recover-saves',
        removeOnComplete: true,
        removeOnFail: 20,
      })
      .catch((err) => this.logger.warn(`save recovery schedule failed: ${err?.message || err}`));
  }

  private async recoverSaves() {
    for (const d of await this.groupActions.interruptedSaves()) {
      try {
        const outcome = await this.botLanguage.run(d.organizationId, { groupJid: d.groupJid }, () => this.groupActions.recoverInterruptedSave(d.key));
        this.logger.log(`interrupted save ${d.key}: ${outcome}`);
      } catch (err: any) {
        this.logger.warn(`interrupted save ${d.key} recovery failed: ${err?.message || err}`);
      }
    }
  }

  private async missingReminders(job: Job) {
    const at = new Date(job.timestamp || Date.now());
    const slot = `${at.toISOString().slice(0, 13)}`; // one per group per hour slot
    for (const g of await this.groupActions.reminderGroups()) {
      try {
        await this.botLanguage.run(g.organizationId, { groupJid: g.groupJid }, () => this.groupActions.remindGroup(g, slot));
      } catch (err: any) {
        this.logger.warn(`missing reminder for group ${g.id} failed: ${err?.message || err}`);
      }
    }
  }

  async process(job: Job<GroupBotJobPayload | EvaluateJob | CallRecordingAskJob>) {
    if (job.name === 'missing-reminders') return this.missingReminders(job);
    if (job.name === 'recover-saves') return this.recoverSaves();
    const { org, groupJid } = jobGroup(job.name, job.data);
    if (!org) return this.run(job);
    return this.botLanguage.run(org, { groupJid }, () => this.run(job));
  }

  private async run(job: Job<GroupBotJobPayload | EvaluateJob | CallRecordingAskJob>) {
    try {
      if (job.name === 'call-recording-ask') {
        await this.callRecordings.askForNumber(job.data as CallRecordingAskJob);
        return;
      }
      if (job.name === 'evaluate-draft') {
        await this.groupActions.evaluate(job.data as EvaluateJob);
        return;
      }
      await this.groupActions.handleMessage(job.data as GroupBotJobPayload);
    } catch (err: any) {
      this.logger.error(`group-bot job ${job.id} failed: ${err?.message}`, err?.stack);
      throw err;
    }
  }
}

/** Org + group of a bot job (evaluate jobs carry them in the draft key). */
function jobGroup(name: string, data: unknown): { org: string | null; groupJid: string | null } {
  const d = data as Record<string, unknown>;
  if (name === 'evaluate-draft') {
    // group-action:draft:{org}:{groupJid}:{sender}
    const parts = String(d.draftKey ?? '').split(':');
    return { org: parts[2] || null, groupJid: parts[3] || null };
  }
  return {
    org: typeof d.organizationId === 'string' ? d.organizationId : null,
    groupJid: typeof d.groupJid === 'string' ? d.groupJid : null,
  };
}
