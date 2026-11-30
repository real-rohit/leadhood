import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { phrasePrompt, safeRewrite } from './trade-phrase.util.js';

/**
 * Writes the wording of a message the engine already decided, in the chat's language. Only the English
 * text and the other person's last words go to the AI (never floors, targets or margins); a rewrite that
 * changes or adds a number is thrown away (trade-phrase.util.ts). Any AI failure → the English text.
 */
@Injectable()
export class TradePhraseService {
  private readonly logger = new Logger(TradePhraseService.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  async phrase(orgId: string, english: string, lastMessage?: string | null): Promise<string> {
    const text = String(english ?? '').trim();
    // Plain English chats (or no chat yet) get the template as written: no AI spend.
    if (!text || !lastMessage || !/[^\x00-\x7F]|\b(hai|kya|bhai|ji|kar|nahi|haan|rate|kitna)\b/i.test(lastMessage)) return text;
    try {
      const ai = this.moduleRef.get(AiCoreService, { strict: false });
      const res = await ai.generateText(orgId, 'trade_message_phrase', phrasePrompt(text, lastMessage), undefined, false, 'low');
      return safeRewrite(text, res?.text);
    } catch (err) {
      this.logger.warn(`trade phrasing skipped: ${String((err as Error)?.message || err)}`);
      return text;
    }
  }
}
