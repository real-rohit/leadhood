import type { Logger } from '@nestjs/common';
import type { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import type { EasyStoneProgress } from './easystone-block.client.js';
import { bt } from './group-bot-lang.js';

const MIN_EDIT_GAP_MS = 2500;

const mb = (bytes: number) =>
  (bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0);

/** Progress line for the EasyStone upload, in the group's Hinglish. */
export function easyStoneProgressText(
  p: EasyStoneProgress,
  mediaCount: number,
): string {
  if (p.phase === 'upload') {
    const pct = p.totalBytes
      ? Math.min(100, Math.floor((p.sentBytes / p.totalBytes) * 10) * 10)
      : 100;
    const bar = '▓'.repeat(pct / 10) + '░'.repeat(10 - pct / 10);
    return bt('gb.progress.uploading', { bar, pct, count: mediaCount, sent: mb(p.sentBytes), total: mb(p.totalBytes) });
  }
  const s = Math.round(p.waitedMs / 1000);
  return bt('gb.progress.uploaded', { wait: `${s >= 15 ? ` (${s >= 60 ? `${Math.floor(s / 60)} min ${s % 60}s` : `${s}s`})` : ''}` });
}

/**
 * One progress message in the group that is edited in place. If WhatsApp refuses the edit, only
 * milestone updates are sent as new messages so the group is not flooded.
 */
export class GroupProgressMessage {
  private messageId: string | null = null;
  private lastText = '';
  private lastAt = 0;
  private canEdit = true;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly evolution: EvolutionApiClient,
    private readonly instance: string,
    private readonly groupJid: string,
    private readonly logger: Logger,
  ) {}

  async start(text: string): Promise<void> {
    try {
      const res = await this.evolution.sendText(
        this.instance,
        this.groupJid,
        text,
      );
      this.messageId = res?.key?.id || null;
    } catch (err: any) {
      this.logger.warn(`progress message failed: ${err?.message || err}`);
    }
    this.lastText = text;
    this.lastAt = Date.now();
  }

  /** Queue an update; skipped when unchanged or too soon after the last one (unless `milestone`). */
  update(text: string, milestone = false): void {
    this.chain = this.chain
      .then(() => this.apply(text, milestone))
      .catch(() => undefined);
  }

  flush(): Promise<void> {
    return this.chain;
  }

  private async apply(text: string, milestone: boolean): Promise<void> {
    if (text === this.lastText) return;
    if (!milestone && Date.now() - this.lastAt < MIN_EDIT_GAP_MS) return;
    if (this.messageId && this.canEdit) {
      try {
        await this.evolution.editText(
          this.instance,
          this.groupJid,
          this.messageId,
          text,
        );
        this.lastText = text;
        this.lastAt = Date.now();
        return;
      } catch (err: any) {
        this.canEdit = false;
        this.logger.warn(
          `progress edit not supported, falling back to milestones: ${err?.message || err}`,
        );
      }
    }
    if (!milestone) return;
    try {
      await this.evolution.sendText(this.instance, this.groupJid, text);
    } catch {
      /* progress is best-effort */
    }
    this.lastText = text;
    this.lastAt = Date.now();
  }
}
