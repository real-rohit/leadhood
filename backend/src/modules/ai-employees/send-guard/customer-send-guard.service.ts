import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import { resolveOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { isModuleOn } from '../../admin/org-modules.registry.js';
import { resolveFollowupPolicy } from '../../followups/utils/resolve-followup-policy.util.js';
import { cleanStopLabels } from '../../inbox/ai-stop-labels/ai-stop-labels.service.js';
import {
  AGENT_SEND_GUARD_FLAG,
  textRef,
  type CustomerSendCheck,
  type CustomerSendGuard,
  type CustomerSendResult,
} from '../contracts.js';
import { NumberHealthService } from './number-health.service.js';
import {
  actorCounterId,
  phoneKey,
  SendGuardCountersService,
  type CounterScope,
} from './send-guard-counters.service.js';
import {
  SendGuardFactsService,
  type ResolvedRecipient,
} from './send-guard-facts.service.js';
import {
  COUNTED_SEND_TOOLS,
  extractSendChecks,
} from './send-guard-recipients.util.js';
import {
  combineSendResults,
  decideMcpKey,
  decideSend,
  isIntroSend,
  isNotOptedIn,
  effectiveChannel,
  GUARDED_ACTOR_KINDS,
  windowOpen,
  type NumberFacts,
  type RecipientFacts,
  type SendFacts,
} from './send-guard-rules.util.js';
import {
  orgDayKey,
  resolveSendGuardSettings,
  type SendGuardSettings,
} from './send-guard-settings.util.js';

const WA_NUMBER_CHANNELS = new Set([
  'whatsapp',
  'whatsapp_template',
  'vendor_outreach',
  'broadcast',
]);

export interface SendGuardCheckOptions {
  /** Count an allowed send toward the daily caps (default true). A shadow "would do" passes false. */
  count?: boolean;
  /** Clock for specs. */
  now?: Date;
}

/**
 * One voice per customer (plan §4 "Customer send guard", decisions D2, D3, D5, D8, D13): every
 * AI send (T3 / T4) is checked here before it leaves. The rules live in send-guard-rules.util.ts;
 * this service loads the facts, picks the number and keeps the counters.
 *
 * Who is checked:
 *  - `ai_employee`: always, in full (the kind exists only under the `aiEmployeesV2` switch);
 *  - `assistant`, `webmcp`, `dashboard`: in full when the org's `agentSendGuard` switch is on;
 *  - `mcp_key`: the 24 h window only (D13 setting `mcpKeyWindowCheck`), when `agentSendGuard` is on;
 *  - `human`, `super_admin`, `system`, `extension`: never (people and server jobs have their own rules).
 *
 * Wiring into the policy gate is WS1's: it calls `checkTool` (or `check` per extracted check).
 */
@Injectable()
export class CustomerSendGuardService implements CustomerSendGuard {
  private readonly logger = new Logger(CustomerSendGuardService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly facts: SendGuardFactsService,
    private readonly counters: SendGuardCountersService,
    private readonly numbers: NumberHealthService,
  ) {}

  /** Is the P0 Agent / WebMCP / dashboard / MCP-key guard on for this org? Fails closed (off). */
  async agentGuardOn(organizationId: string): Promise<boolean> {
    try {
      return isModuleOn(
        await orgSettingsCached(this.database.db, organizationId),
        AGENT_SEND_GUARD_FLAG,
      );
    } catch {
      return false;
    }
  }

  /** Extract the recipients of one tool call and check each output; deny > hold > allow. */
  async checkTool(
    base: Omit<
      CustomerSendCheck,
      'tool' | 'channel' | 'recipients' | 'text' | 'templateId' | 'instanceId'
    >,
    tool: string,
    args: Record<string, unknown>,
    opts: SendGuardCheckOptions = {},
  ): Promise<CustomerSendResult> {
    const checks = extractSendChecks(tool, args);
    if (!checks.length) return { outcome: 'allow' };
    const results: CustomerSendResult[] = [];
    for (const c of checks) {
      let recipients = c.recipients;
      if (!recipients.length && c.lookup) {
        const found = await this.facts.lookup(
          base.organizationId,
          c.lookup.kind,
          c.lookup.id,
        );
        recipients = found ? [found] : [];
      }
      const rest = { ...c };
      delete rest.lookup;
      results.push(await this.check({ ...base, ...rest, recipients }, opts));
    }
    return combineSendResults(results);
  }

  async check(
    input: CustomerSendCheck,
    opts: SendGuardCheckOptions = {},
  ): Promise<CustomerSendResult> {
    const kind = input.actorKind;
    const full = GUARDED_ACTOR_KINDS.includes(kind);
    if (!full && kind !== 'mcp_key') return { outcome: 'allow' };
    if (
      kind !== 'ai_employee' &&
      !(await this.agentGuardOn(input.organizationId))
    ) {
      return { outcome: 'allow' };
    }
    try {
      const facts = await this.loadFacts(
        input,
        kind === 'mcp_key',
        opts.now ?? new Date(),
      );
      let result =
        kind === 'mcp_key'
          ? decideMcpKey(input, facts)
          : decideSend(input, facts);
      // The one intro to a contact that never opted in: claim it in Postgres before it goes.
      if (
        result.outcome === 'allow' &&
        kind !== 'mcp_key' &&
        opts.count !== false &&
        isIntroSend(input, facts)
      ) {
        const r = facts.recipients[0];
        const claimed = await this.facts.claimIntro({
          organizationId: input.organizationId,
          phoneKey: r.phoneKey!,
          leadId: r.lead?.id ?? null,
          templateId: input.templateId ?? null,
          actorKind: kind,
          employeeId: input.employeeId,
          userId: input.userId,
        });
        if (!claimed) {
          result = {
            outcome: 'deny',
            reason: textRef('refusal.not_opted_in', {
              leadName: r.lead?.name ?? 'this customer',
            }),
          };
        }
      }
      if (
        result.outcome === 'allow' &&
        kind !== 'mcp_key' &&
        opts.count !== false
      ) {
        await this.count(input, facts, result.instanceId ?? null);
      }
      if (result.outcome !== 'allow') {
        this.logger.log(
          `send guard ${result.outcome} ${input.tool} (${kind}) org ${input.organizationId}: ${result.reason.kind}`,
        );
      }
      return result;
    } catch (err: any) {
      this.logger.error(
        `send guard failed for ${input.tool} (${kind}): ${err?.message || err}`,
      );
      // An employee's send waits for a person; the Agent's own sends keep working while P0 settles.
      return kind === 'ai_employee'
        ? {
            outcome: 'hold',
            reason: textRef('hold.customer_send', {
              leadName: '',
              channel: input.channel,
            }),
          }
        : { outcome: 'allow' };
    }
  }

  /** Resume AI sends on a number a quality drop or flag paused (a person's action, WS5 UI). */
  resumeNumber(organizationId: string, instanceId: string): Promise<boolean> {
    return this.numbers.resume(organizationId, instanceId);
  }

  /** Effective settings for the Budget tab / `get_ai_send_guard_settings` (WS5). */
  async settings(organizationId: string): Promise<SendGuardSettings> {
    return resolveSendGuardSettings(
      await orgSettingsCached(this.database.db, organizationId),
    );
  }

  private async loadFacts(
    input: CustomerSendCheck,
    windowOnly: boolean,
    now: Date,
  ): Promise<SendFacts> {
    const org = input.organizationId;
    const orgSettings = await orgSettingsCached(this.database.db, org);
    const settings = resolveSendGuardSettings(orgSettings);
    const timeZone = resolveOrgTimezone(orgSettings as Record<string, any>);
    const day = orgDayKey(now, timeZone);

    const resolved: ResolvedRecipient[] = [];
    // A broadcast is checked as a whole (number, org cap); a 1:1 send reaches at most a few people.
    const toResolve =
      input.channel === 'broadcast' ? [] : input.recipients.slice(0, 50);
    for (const r of toResolve)
      resolved.push(await this.facts.recipient(org, r));

    const actorId = actorCounterId(input);
    const recipients: RecipientFacts[] = [];
    for (const r of resolved) {
      recipients.push({
        recipient: r.recipient,
        lead: r.lead,
        conversation: r.conversation,
        messages: r.messages,
        storedEmails: r.storedEmails,
        vendor: r.vendor,
        sentTodayLead:
          windowOnly || !r.lead
            ? 0
            : await this.counters.get(org, day, timeZone, {
                kind: 'lead',
                id: r.lead.id,
              }),
        sentTodayVendor:
          windowOnly || !r.vendor
            ? 0
            : await this.counters.get(org, day, timeZone, {
                kind: 'vendor',
                id: r.vendor.id,
              }),
        phoneKey: phoneKey(r.phone),
        // Only a contact that never opted in needs its intro history.
        introSent: isNotOptedIn(r.lead, r.messages)
          ? await this.facts.introSent(org, phoneKey(r.phone))
          : false,
      });
    }

    const base: SendFacts = {
      now,
      timeZone,
      settings,
      stopLabels: cleanStopLabels(orgSettings.aiStopLabels),
      bannedTerms: [],
      products: [],
      backedText: '',
      agentContactPauseHours:
        resolveFollowupPolicy(orgSettings).agentContactPauseHours,
      actorSentToday: 0,
      actorSentTodayEvolution: 0,
      orgRecipients24h: 0,
      orgRecipientPhonesCounted: [],
      number: null,
      recipients,
    };
    if (windowOnly) return base;

    const template = input.templateId
      ? await this.facts.template(org, input.templateId)
      : null;
    const broadcastNotOptedIn =
      input.channel === 'broadcast'
        ? await this.facts.notOptedInCount(
            org,
            input.recipients
              .map((r) => r.leadId)
              .filter((id): id is string => !!id),
          )
        : 0;

    const text = (input.text ?? '').trim();
    const rules = text
      ? await this.facts.rules(org)
      : { bannedTerms: [], backedText: '' };
    const products = text ? await this.facts.priceFloors(org, text) : [];

    const waSend =
      input.channel === 'broadcast' ||
      recipients.some((r) =>
        WA_NUMBER_CHANNELS.has(effectiveChannel(input.channel, r)),
      );
    let number: NumberFacts | null = null;
    if (waSend) {
      number = await this.numbers.pick(org, {
        requestedId: input.instanceId ?? null,
        lastUsedProviderId: resolved[0]?.lastUsedProviderId ?? null,
      });
    }

    // Templates, broadcasts and any send outside the window are business-initiated (Meta tier).
    const businessInitiated =
      !!input.templateId ||
      input.channel === 'whatsapp_template' ||
      input.channel === 'broadcast' ||
      recipients.some(
        (r) =>
          WA_NUMBER_CHANNELS.has(effectiveChannel(input.channel, r)) &&
          !windowOpen(r.messages, now),
      );
    let orgRecipients = { count: 0, counted: [] as string[] };
    if (waSend && businessInitiated) {
      orgRecipients = await this.counters.orgRecipients24h(
        org,
        recipients.map((r) => r.phoneKey).filter((p): p is string => !!p),
      );
    }

    return {
      ...base,
      bannedTerms: rules.bannedTerms,
      backedText: rules.backedText,
      products,
      actorSentToday: await this.counters.get(org, day, timeZone, {
        kind: 'actor',
        id: actorId,
      }),
      actorSentTodayEvolution: await this.counters.get(org, day, timeZone, {
        kind: 'actor_evolution',
        id: actorId,
      }),
      orgRecipients24h: orgRecipients.count,
      orgRecipientPhonesCounted: orgRecipients.counted,
      number,
      template,
      broadcastNotOptedIn,
    };
  }

  private async count(
    input: CustomerSendCheck,
    facts: SendFacts,
    instanceId: string | null,
  ): Promise<void> {
    if (!COUNTED_SEND_TOOLS.includes(input.tool)) return;
    const actorId = actorCounterId(input);
    const scopes: CounterScope[] = [{ kind: 'actor', id: actorId }];
    if (
      instanceId &&
      facts.number?.instanceId === instanceId &&
      facts.number.provider === 'evolution'
    ) {
      scopes.push({ kind: 'actor_evolution', id: actorId });
    }
    for (const r of facts.recipients) {
      if (r.lead) scopes.push({ kind: 'lead', id: r.lead.id });
      if (r.vendor && input.channel === 'vendor_outreach')
        scopes.push({ kind: 'vendor', id: r.vendor.id });
    }
    await this.counters.add(
      input.organizationId,
      orgDayKey(facts.now, facts.timeZone),
      facts.timeZone,
      scopes,
    );
  }
}
