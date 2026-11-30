import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DatabaseService } from '../../../core/database/database.service.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { closeObjectSchemas } from '../../ai/providers/claude.provider.js';
import { PolicyGateService } from '../../policy/policy-gate.service.js';
import { FollowupRuleGuardService } from '../followup-rule-guard.service.js';
import {
  DEFAULT_DRAFT_MODEL,
  FOLLOWUP_DRAFT_AI_OP,
  type DraftHit,
  type FollowupContextDrafterProvider,
  type FollowupDraft,
  type FollowupDraftInput,
  type KnownSlot,
} from './contracts.js';
import { draftFollowup, type DraftModel } from './followup-drafter.core.js';
import {
  templateFitsTruthfully,
  type TemplatePreviewLite,
} from './followup-context.util.js';
import { claudeCostUsd, recordOnce } from './followups-v3-db.util.js';
import { FollowupsV3SettingsService } from './followups-v3-settings.service.js';
import {
  LeadKnowledgeService,
  type LeadKnowledge,
} from './lead-knowledge.service.js';

/** The org's brain v3 reply model (Settings → AI → Models), else Sonnet 5.5. */
function brainModel(settings: any): string {
  const m = String(settings?.chatBrainV3?.model || '').trim();
  return m.startsWith('claude') ? m : DEFAULT_DRAFT_MODEL;
}

/**
 * P14: writes follow-ups from the customer file (inside the 24-hour window) and picks only truthful
 * templates (outside it). Never sends: the follow-up worker sends, after every don't-disturb, window,
 * cap and rate rule it already applies. Also the provider brain v3 (P6) can call to draft.
 */
@Injectable()
export class FollowupContextDrafterService
  implements FollowupContextDrafterProvider, OnModuleInit
{
  private readonly logger = new Logger(FollowupContextDrafterService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: FollowupsV3SettingsService,
    private readonly knowledge: LeadKnowledgeService,
    private readonly aiCore: AiCoreService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly ruleGuard?: FollowupRuleGuardService,
  ) {}

  /** The drafter as a golden-set reply path ('followup_v3'), for the AI test results page and MCP. */
  async onModuleInit() {
    try {
      const { EvalReplyPathRegistry } =
        await import('../../ai-eval/reply-path.registry.js');
      const { FollowupV3ReplyPath } =
        await import('./eval/followup-v3.reply-path.js');
      const registry = this.moduleRef.get(EvalReplyPathRegistry, {
        strict: false,
      });
      registry.register(
        new FollowupV3ReplyPath((org) =>
          this.modelFor(org, DEFAULT_DRAFT_MODEL, 'eval'),
        ),
      );
    } catch {
      // ai-eval not loaded in this process: nothing to register.
    }
  }

  private policyGate(): PolicyGateService | null {
    try {
      return this.moduleRef.get(PolicyGateService, { strict: false });
    } catch {
      return null;
    }
  }

  /** The model as the core wants it: one Claude call with a forced tool for the structured answer. */
  modelFor(organizationId: string, model: string, leadId: string): DraftModel {
    return {
      model,
      generate: async (system, prompt, schema) => {
        const res = await this.aiCore.callClaudeMessages(
          organizationId,
          FOLLOWUP_DRAFT_AI_OP,
          {
            model,
            // Sonnet 5.5 thinks before it answers; the budget must cover both.
            max_tokens: 2500,
            system,
            messages: [{ role: 'user', content: prompt }],
            // Structured output (a forced tool choice is refused by Sonnet 5.5), as the eval path does.
            output_config: {
              format: {
                type: 'json_schema',
                schema: closeObjectSchemas(schema),
              },
            },
          },
          { timeoutMs: 60_000, metadata: { leadId, p14: true } },
        );
        const text = (res.data?.content || [])
          .filter((c: any) => c?.type === 'text')
          .map((c: any) => String(c.text || ''))
          .join('');
        let parsed: { message?: string; reason_given?: string } | null = null;
        try {
          parsed = JSON.parse(
            text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
          );
        } catch {
          parsed = null;
        }
        if (!parsed)
          this.logger.warn(
            `P14 draft had no JSON for lead ${leadId} (stop: ${String(res.data?.stop_reason)})`,
          );
        return {
          data: parsed,
          costUsd: claudeCostUsd(res.model || model, {
            inputTokens: res.usage?.promptTokens,
            outputTokens: res.usage?.completionTokens,
            cacheReadTokens: res.usage?.cachedTokens,
          }),
        };
      },
    };
  }

  /** Drafter input from what the system knows about the lead. */
  inputFrom(
    k: LeadKnowledge,
    extra: {
      plannedIdea?: string | null;
      trueReason?: string | null;
      productName?: string | null;
      ruleBlock?: string;
    },
  ): FollowupDraftInput & { rawName: string | null } {
    return {
      customerName: k.customerName,
      rawName: k.rawName,
      language: k.language,
      customerFileText: k.customerFileText,
      dealSummary: k.deal?.summary || '',
      preparedText: k.prep?.text || '',
      nextMove: k.prep?.nextMove?.move
        ? `${k.prep.nextMove.move}${k.prep.nextMove.why ? ` (${k.prep.nextMove.why})` : ''}`
        : null,
      known: k.known,
      chat: k.chat,
      unanswered: k.unanswered,
      plannedIdea: extra.plannedIdea ?? null,
      trueReason: extra.trueReason ?? null,
      productName: extra.productName ?? null,
      ruleBlock: extra.ruleBlock || '',
      businessName: k.businessName,
      vocab: k.vocab,
    };
  }

  async draftForLead(
    organizationId: string,
    leadId: string,
    conversationId: string,
    opts: {
      plannedIdea?: string | null;
      trueReason?: string | null;
      productName?: string | null;
      followupId?: string | null;
    } = {},
  ): Promise<
    { ok: true; draft: FollowupDraft } | { ok: false; reason: string }
  > {
    try {
      const k = await this.knowledge.load(
        organizationId,
        leadId,
        conversationId,
      );
      if (!k) return { ok: false, reason: 'lead not found' };
      if (!k.chat.length && !k.customerFileText)
        return { ok: false, reason: 'nothing known about this customer' };
      const orgSettings = await orgSettingsCached(
        this.database.db,
        organizationId,
      ).catch(() => null);
      const model = this.modelFor(
        organizationId,
        brainModel(orgSettings),
        leadId,
      );
      const ruleBlock =
        (await this.ruleGuard?.promptBlock(organizationId).catch(() => '')) ||
        '';
      const gate = this.policyGate();
      const draft = await draftFollowup(
        this.inputFrom(k, { ...opts, ruleBlock }),
        model,
        gate
          ? async (text) => {
              const r = await gate.checkReply({
                organizationId,
                leadId,
                conversationId,
                turnId: opts.followupId ? `followup:${opts.followupId}` : null,
                reply: text,
                products: [],
                mode: 'enforce',
              });
              return r.verdict === 'block'
                ? r.hits.map<DraftHit>((h: any) => ({
                    kind: 'policy',
                    detail: String(h.fix || h.check || 'policy').slice(0, 160),
                  }))
                : [];
            }
          : undefined,
      );
      await recordOnce(this.database.db, {
        organizationId,
        kind: 'draft',
        dedupeKey: `draft:${opts.followupId || leadId}:${Date.now()}`,
        leadId,
        conversationId,
        costUsd: draft.costUsd,
        payload: {
          followupId: opts.followupId ?? null,
          passed: !draft.hits.length,
          hits: draft.hits,
          attempts: draft.attempts,
          model: draft.model,
          language: draft.language,
          reasonGiven: draft.reasonGiven.slice(0, 200),
          usedCustomerFile: !!k.customerFileText,
          usedPrep: !!k.prep,
          knownSlots: Object.keys(k.known),
        },
      }).catch(() => undefined);
      if (!draft.message)
        return { ok: false, reason: 'the model wrote nothing' };
      return { ok: true, draft };
    } catch (err) {
      const msg = String((err as Error)?.message || err);
      this.logger.warn(`P14 draft failed for lead ${leadId}: ${msg}`);
      return { ok: false, reason: msg.slice(0, 200) };
    }
  }

  /**
   * Window-closed templates: keep only those that can be filled truthfully for this customer. `preview`
   * renders one template with overrides (the worker passes WhatsappTemplateSendService.preview). Name
   * variables get the real name or are dropped, never a handle.
   */
  async truthfulTemplates<T extends { id: string; name: string }>(
    organizationId: string,
    leadId: string,
    conversationId: string,
    candidates: T[],
    preview: (
      t: T,
      overrides: Record<string, string>,
    ) => Promise<TemplatePreviewLite & { nameVariables: string[] }>,
    dropped: string,
  ): Promise<{
    allowed: T[];
    overrides: Map<string, Record<string, string>>;
    rejected: { name: string; reason: string }[];
  }> {
    const k = await this.knowledge.load(organizationId, leadId, conversationId);
    const known: Partial<Record<KnownSlot, string>> = k?.known || {};
    const allowed: T[] = [];
    const overrides = new Map<string, Record<string, string>>();
    const rejected: { name: string; reason: string }[] = [];
    for (const t of candidates) {
      try {
        const first = await preview(t, {});
        const o: Record<string, string> = {};
        for (const v of first.nameVariables)
          o[v] = k?.customerName ? k.customerName.split(' ')[0] : dropped;
        const p = Object.keys(o).length ? await preview(t, o) : first;
        const fit = templateFitsTruthfully(p, known, dropped);
        if (fit.ok) {
          allowed.push(t);
          overrides.set(t.id, o);
        } else rejected.push({ name: t.name, reason: fit.reason });
      } catch (err) {
        rejected.push({
          name: t.name,
          reason: String((err as Error)?.message || err).slice(0, 120),
        });
      }
    }
    await recordOnce(this.database.db, {
      organizationId,
      kind: 'template_pick',
      dedupeKey: `template_pick:${leadId}:${Date.now()}`,
      leadId,
      conversationId,
      payload: { allowed: allowed.map((a) => a.name), rejected },
    }).catch(() => undefined);
    return { allowed, overrides, rejected };
  }

  /** P7's best follow-up time for this lead, when it is ahead and before `latest`; else null (keep today's). */
  async bestTime(
    organizationId: string,
    leadId: string,
    latest: Date,
  ): Promise<Date | null> {
    if (!(await this.settings.on(organizationId, 'bestTime'))) return null;
    const k = await this.knowledge
      .load(organizationId, leadId)
      .catch(() => null);
    const at = k?.prep?.followUpAt ? new Date(k.prep.followUpAt) : null;
    if (!at || Number.isNaN(at.getTime())) return null;
    if (
      at.getTime() < Date.now() + 30 * 60_000 ||
      at.getTime() > latest.getTime()
    )
      return null;
    return at;
  }
}
