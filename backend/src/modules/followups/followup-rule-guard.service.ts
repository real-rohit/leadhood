import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { aiBehaviorRules } from '../../core/database/schema/ai_training.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  bannedTermsFromRules,
  followupFactsPromptBlock,
  followupRewritePrompt,
  followupRuleIssues,
  followupRulesPromptBlock,
  hasIssues,
  type FollowupRuleIssues,
} from './utils/followup-rule-guard.util.js';

export type FollowupGuardResult = {
  text: string;
  /** What the first text broke (empty when it was fine). */
  issues: FollowupRuleIssues;
  outcome: 'ok' | 'rewritten' | 'fallback';
};

/**
 * Last check on automated follow-up text before it goes out (see utils/followup-rule-guard.util.ts):
 * the org's banned words and promises of a later action. A text that breaks them is rewritten once
 * by the AI; if the rewrite still breaks them, the caller's fallback text is sent. A follow-up is
 * never blocked or escalated for this.
 */
@Injectable()
export class FollowupRuleGuardService {
  private readonly logger = new Logger(FollowupRuleGuardService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
  ) {}

  async bannedTerms(organizationId: string): Promise<string[]> {
    try {
      const rules = await this.db.db
        .select({
          ruleName: aiBehaviorRules.ruleName,
          content: aiBehaviorRules.content,
        })
        .from(aiBehaviorRules)
        .where(
          and(
            eq(aiBehaviorRules.organizationId, organizationId),
            eq(aiBehaviorRules.isActive, true),
          ),
        );
      return bannedTermsFromRules(rules);
    } catch (err: any) {
      this.logger.warn(
        `banned words not loaded for ${organizationId}: ${err?.message || err}`,
      );
      return [];
    }
  }

  /** The org's FAQ rules as verified facts (empty when none / on a read error). */
  async factsBlock(organizationId: string): Promise<string> {
    try {
      const rules = await this.db.db
        .select({
          ruleName: aiBehaviorRules.ruleName,
          content: aiBehaviorRules.content,
          category: aiBehaviorRules.category,
        })
        .from(aiBehaviorRules)
        .where(
          and(
            eq(aiBehaviorRules.organizationId, organizationId),
            eq(aiBehaviorRules.isActive, true),
          ),
        );
      return followupFactsPromptBlock(rules);
    } catch (err: any) {
      this.logger.warn(`facts not loaded for ${organizationId}: ${err?.message || err}`);
      return '';
    }
  }

  /** Lines for a follow-up generation prompt: verified facts, banned words + no promises. */
  async promptBlock(organizationId: string): Promise<string> {
    const [facts, terms] = await Promise.all([
      this.factsBlock(organizationId),
      this.bannedTerms(organizationId),
    ]);
    return [facts, followupRulesPromptBlock(terms)].filter(Boolean).join('\n');
  }

  async enforce(params: {
    organizationId: string;
    text: string;
    /** Sent when the rewrite still breaks the rules (checked too; used as-is if it does). */
    fallback: string;
    context: string;
  }): Promise<FollowupGuardResult> {
    const terms = await this.bannedTerms(params.organizationId);
    const issues = followupRuleIssues(params.text, terms);
    if (!hasIssues(issues)) return { text: params.text, issues, outcome: 'ok' };

    let rewritten: string | null = null;
    try {
      const res = await this.aiCore.generateText(
        params.organizationId,
        'followup_rule_rewrite',
        followupRewritePrompt(params.text, issues),
        undefined,
        false,
        'low',
      );
      rewritten = cleanRewrite(res?.text);
    } catch (err: any) {
      this.logger.warn(
        `[FollowupGuard] rewrite failed (${params.context}): ${err?.message || err}`,
      );
    }

    if (rewritten && !hasIssues(followupRuleIssues(rewritten, terms))) {
      this.logger.log(
        `[FollowupGuard] ${params.context}: rewrote (${describe(issues)})`,
      );
      return { text: rewritten, issues, outcome: 'rewritten' };
    }
    this.logger.warn(
      `[FollowupGuard] ${params.context}: rewrite did not fix it (${describe(issues)}) — fallback text sent`,
    );
    return { text: params.fallback, issues, outcome: 'fallback' };
  }
}

function describe(i: FollowupRuleIssues): string {
  return [
    i.bannedTerms.length ? `banned: ${i.bannedTerms.join(', ')}` : '',
    i.promise ? `promise: "${i.promise}"` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/** The model sometimes wraps the text in quotes or a {"message": …} object. */
export function cleanRewrite(raw: unknown): string | null {
  let text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return null;
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed?.message === 'string') text = parsed.message.trim();
    } catch {
      // not JSON
    }
  }
  text = text.replace(/^["“'`]+|["”'`]+$/g, '').trim();
  return text.length >= 2 ? text : null;
}
