import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { AiCoreService } from './ai-core.service.js';
import { aiBehaviorRules } from '../../../core/database/schema/ai_training.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { escalationRules } from '../../../core/database/schema/business_rules.js';
import { and, eq, or, isNull, sql } from 'drizzle-orm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class RuleAutoHealService implements OnModuleInit {
  private readonly logger = new Logger(RuleAutoHealService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    @InjectQueue('memory-extraction') private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    // The service itself is always registered (controllers and MCP call it for one-off re-tagging);
    // only its scheduled work spends AI budget, so that part follows the background-workers switch.
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') {
      this.logger.log('Rule Auto-Heal scheduling off (DISABLE_BACKGROUND_WORKERS=true)');
      return;
    }
    this.logger.log('Initializing Rule Auto-Heal Service...');

    // Seed default rules initially after a short delay (10 seconds)
    setTimeout(() => {
      this.seedDefaultEscalationRules().catch((err) => {
        this.logger.error(
          `Error seeding default escalation rules: ${err.message}`,
        );
      });
    }, 10000);

    // Register repeatable auto-heal job in BullMQ (every 5 minutes)
    setTimeout(async () => {
      try {
        await this.queue.add(
          'rule-auto-heal-cron',
          {},
          {
            repeat: {
              pattern: '*/5 * * * *', // every 5 minutes
            },
            jobId: 'rule-auto-heal-cron-job',
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        this.logger.log(
          'Successfully registered repeatable rule-auto-heal job in BullMQ.',
        );
      } catch (err: any) {
        this.logger.error(
          `Failed to register repeatable rule-auto-heal job: ${err.message}`,
        );
      }
    }, 5000);
  }

  async autoHealRules() {
    this.logger.log('Scanning for untagged/unembedded rules to auto-heal...');

    // Fetch up to 50 rules missing tags OR missing their embedding (§10k — semantic matching,
    // additive, see ai-orchestration-redesign/06-current-state-and-resume-guide.md §10k). A
    // long-tagged rule that predates the embedding column falls into the second half of this OR and
    // gets backfilled without disturbing its existing (possibly owner-reviewed) tags.
    const rulesNeedingHeal = await this.db.db
      .select()
      .from(aiBehaviorRules)
      .where(
        or(
          isNull(aiBehaviorRules.tags),
          eq(sql`jsonb_array_length(${aiBehaviorRules.tags})`, 0),
          isNull(aiBehaviorRules.embedding),
        ),
      )
      .limit(50);

    if (rulesNeedingHeal.length === 0) {
      this.logger.log('All rules are tagged and embedded. System is healthy.');
      return;
    }

    this.logger.log(
      `Found ${rulesNeedingHeal.length} rules needing tags and/or an embedding. Processing batch...`,
    );

    // Always-on rule budget (aiSettings.maxCoreRules): the tagger may promote a rule to core only
    // while the org has room, so auto-heal never goes around the limit proposals are held to.
    const coreRoom = new Map<string, number>();
    const roomFor = async (organizationId: string) => {
      if (!coreRoom.has(organizationId)) {
        const { maxCoreRules } = await this.aiCore.getRuleImprovementSettings(organizationId);
        const [{ count }] = await this.db.db
          .select({ count: sql<number>`count(*)::int` })
          .from(aiBehaviorRules)
          .where(
            and(
              eq(aiBehaviorRules.organizationId, organizationId),
              eq(aiBehaviorRules.isActive, true),
              eq(aiBehaviorRules.isCoreRule, true),
            ),
          );
        coreRoom.set(organizationId, maxCoreRules - (Number(count) || 0));
      }
      return coreRoom.get(organizationId)!;
    };

    let tagFailures = 0;
    for (const rule of rulesNeedingHeal) {
      try {
        this.logger.log(`Auto-healing rule "${rule.ruleName}" (${rule.id})`);

        const needsTags = !rule.tags || rule.tags.length === 0;
        const update: Record<string, unknown> = { updatedAt: new Date() };

        if (needsTags) {
          const result = await this.generateTags(
            rule.organizationId,
            rule.ruleName,
            rule.content,
          );
          // A failed tagging persists nothing: the rule stays in the needs-heal set (tags null / [])
          // and is retried next run; the core flag is never changed on a failed run.
          if (result.failed || !result.tags.length) {
            tagFailures++;
            this.logger.warn(`Tagging failed for rule ${rule.id} ("${rule.ruleName}"); will retry next run`);
          } else {
            update.tags = result.tags;
          // Editing a rule clears its tags, which brings it back here. An owner-set core rule must stay
          // core: re-tagging may promote a rule to core but never demotes one (before this, every edit
          // silently dropped isCoreRule to false whenever the LLM — or the fallback — said so).
            let promote = !rule.isCoreRule && result.isCoreRule;
            if (promote && rule.isActive) {
              const room = await roomFor(rule.organizationId);
              promote = room > 0;
              if (promote) coreRoom.set(rule.organizationId, room - 1);
              else this.logger.log(`Not promoting "${rule.ruleName}" to core: always-on rule limit reached`);
            }
            update.isCoreRule = rule.isCoreRule || promote; // NEVER touch isGlobal (user-defined scope field)
          }
        }

        if (!rule.embedding) {
          try {
            update.embedding = await this.aiCore.generateEmbedding(
              rule.organizationId,
              `${rule.category}: ${rule.ruleName}\n${rule.content}`,
            );
          } catch (embedErr: any) {
            this.logger.warn(
              `Embedding generation failed for rule "${rule.ruleName}" (${rule.id}), will retry next pass: ${embedErr.message}`,
            );
          }
        }

        if (Object.keys(update).length === 1) continue; // nothing new to write this run

        await this.db.db
          .update(aiBehaviorRules)
          .set(update)
          .where(eq(aiBehaviorRules.id, rule.id));

        this.logger.log(
          `Successfully auto-healed rule "${rule.ruleName}" — tags: ${JSON.stringify(update.tags ?? rule.tags)}, embedding: ${update.embedding ? 'generated' : rule.embedding ? 'already had one' : 'still pending'}`,
        );
      } catch (err: any) {
        this.logger.error(
          `Failed to auto-heal rule "${rule.ruleName}": ${err.message}`,
        );
      }
    }
    if (tagFailures) this.logger.warn(`Auto-heal: ${tagFailures} of ${rulesNeedingHeal.length} rules could not be tagged this run`);
  }

  private async generateTags(
    organizationId: string,
    ruleName: string,
    ruleContent: string,
  ): Promise<{ tags: string[]; isCoreRule: boolean; failed?: boolean }> {
    const prompt = `You are a rule categorization assistant for Leadhood, a multi-tenant AI sales platform.
Analyze the following behavior rule and:
1. Generate 2 to 3 generic, industry-agnostic keyword tags (lowercase, alphanumeric, single words only, no spaces or special characters) that represent the core topics, triggers, or actions of this rule.
2. Determine if this rule is a "core rule" (isCoreRule: true or false).
   - isCoreRule: true  → Rules about conversational style, tone, greeting format, language mirroring, persona, output format (JSON), currency/number formatting, or general security/output constraints.
                         These rules ALWAYS appear in the AI's system prompt on every message.
                         Examples: "Don't sound robotic", "Mirror customer's language", "JSON-Only Output", "Use Customer Name Always".
   - isCoreRule: false → Rules about specific business actions, pricing, contacts, products, scheduling, locations, media.
                         These rules are injected only when the customer's message is relevant.
                         Examples: "Do not give discount > 10%", "Share catalog link on photo request", "Budget match rule".

Example rules, tags, and isCoreRule status:
- Rule: "कारीगर का नंबर देना है" ➡️ tags: ["contacts", "workforce"], isCoreRule: false
- Rule: "Do not give discount of more than 10%" ➡️ tags: ["pricing", "discount"], isCoreRule: false
- Rule: "Don't sound formal or robotic. Use natural conversational Hindi." ➡️ tags: ["tone", "communication"], isCoreRule: true
- Rule: "Always mirror the language of the customer." ➡️ tags: ["language", "communication"], isCoreRule: true
- Rule: "For non +91 numbers, quote prices in USD only." ➡️ tags: ["currency", "international"], isCoreRule: true
- Rule: "JSON-Only Output" ➡️ tags: ["format", "output"], isCoreRule: true

Rule Name: "${ruleName}"
Rule Content: "${ruleContent}"`;

    // Structured output: no JSON-in-prose parsing. A failed or empty answer returns no tags (never
    // the old "general" fallback, which matched nothing) and the rule stays in the needs-heal set.
    try {
      const parsed = await this.aiCore.generateStructured<{ tags: string[]; isCoreRule: boolean }>(
        organizationId,
        'rule_tagging',
        prompt,
        {
          type: 'object',
          properties: {
            tags: { type: 'array', items: { type: 'string' } },
            isCoreRule: { type: 'boolean' },
          },
          required: ['tags', 'isCoreRule'],
        },
        'You tag AI behavior rules with short topic tags so the right rules are picked for each customer message.',
        'low',
      );
      if (!parsed || !Array.isArray(parsed.tags)) return { tags: [], isCoreRule: false, failed: true };
      const tags = [
        ...new Set(
          parsed.tags
            .map((t: unknown) => String(t).toLowerCase().trim().replace(/[^a-z0-9_]/g, ''))
            .filter((t: string) => t && t !== 'general'),
        ),
      ];
      if (!tags.length) return { tags: [], isCoreRule: false, failed: true };
      return { tags, isCoreRule: !!parsed.isCoreRule };
    } catch (e: any) {
      this.logger.warn(`Rule tagging failed for "${ruleName}": ${e?.message || e}`);
      return { tags: [], isCoreRule: false, failed: true };
    }
  }

  /**
   * One-off: rules whose tags are exactly ["general"] (the old failure fallback) never match a
   * customer message. Re-reads each with the tagger and writes real topic tags (+ embedding).
   */
  async retagGeneralOnlyRules(
    organizationId: string,
    opts: { dryRun?: boolean; limit?: number } = {},
  ): Promise<{
    scanned: number;
    retagged: number;
    failed: number;
    dryRun: boolean;
    samples: Array<{ id: string; ruleName: string; tags: string[] }>;
  }> {
    const limit = Math.max(1, Math.min(200, Math.round(Number(opts.limit) || 200)));
    const rows = await this.db.db
      .select({
        id: aiBehaviorRules.id,
        organizationId: aiBehaviorRules.organizationId,
        ruleName: aiBehaviorRules.ruleName,
        content: aiBehaviorRules.content,
        category: aiBehaviorRules.category,
      })
      .from(aiBehaviorRules)
      .where(
        and(
          eq(aiBehaviorRules.organizationId, organizationId),
          sql`${aiBehaviorRules.tags} = '["general"]'::jsonb`,
        ),
      )
      .limit(limit);
    const out = {
      scanned: rows.length,
      retagged: 0,
      failed: 0,
      dryRun: opts.dryRun === true,
      samples: [] as Array<{ id: string; ruleName: string; tags: string[] }>,
    };
    if (out.dryRun) {
      out.samples = rows.slice(0, 20).map((r) => ({ id: r.id, ruleName: r.ruleName, tags: ['general'] }));
      return out;
    }
    for (const rule of rows) {
      const result = await this.generateTags(rule.organizationId, rule.ruleName, rule.content);
      if (result.failed || !result.tags.length) {
        out.failed++;
        continue;
      }
      const update: Record<string, unknown> = { tags: result.tags, updatedAt: new Date() };
      try {
        update.embedding = await this.aiCore.generateEmbedding(
          rule.organizationId,
          `${rule.category}: ${rule.ruleName}\n${rule.content}`,
        );
      } catch (embedErr: any) {
        this.logger.warn(`Embedding after re-tag failed for "${rule.ruleName}" (${rule.id}): ${embedErr?.message}`);
      }
      await this.db.db.update(aiBehaviorRules).set(update).where(eq(aiBehaviorRules.id, rule.id));
      out.retagged++;
      if (out.samples.length < 20) out.samples.push({ id: rule.id, ruleName: rule.ruleName, tags: result.tags });
    }
    this.logger.log(`Re-tagged ${out.retagged} of ${out.scanned} general-only rules (${out.failed} failed)`);
    return out;
  }

  async seedDefaultEscalationRules() {
    this.logger.log(
      'Checking if default escalation rules need to be seeded...',
    );
    const orgs = await this.db.db.select().from(organizations);
    for (const org of orgs) {
      const existingRules = await this.db.db
        .select()
        .from(escalationRules)
        .where(eq(escalationRules.organizationId, org.id));

      if (existingRules.length === 0) {
        await this.db.db.insert(escalationRules).values([
          {
            organizationId: org.id,
            rule: 'A request to talk to a human or agent',
            priority: 'high',
            isActive: true,
          },
          {
            organizationId: org.id,
            rule: 'A demand for a manager or supervisor',
            priority: 'high',
            isActive: true,
          },
          {
            organizationId: org.id,
            rule: 'A severe complaint, abusive language, or extreme anger (Angry Customer)',
            priority: 'urgent',
            isActive: true,
          },
          {
            organizationId: org.id,
            rule: 'Repeated frustration after the AI has already tried to help',
            priority: 'medium',
            isActive: true,
          },
        ]);
      }
    }
  }
}
// reload comment
