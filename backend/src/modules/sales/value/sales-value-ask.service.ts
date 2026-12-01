import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import type { SaleRow } from '../../../core/database/schema/sales.js';
import {
  postInGroup,
  registerGroupAnswerHook,
  type GroupHookMessage,
} from '../../../shared/group-bot/group-bot-hooks.js';
import { profileHasPhoneTail } from '../../../shared/utils/member-phones.util.js';
import { tr } from '../../task-engine/i18n/translate.js';
import {
  SALE_RECORDED_EVENT,
  num,
  type SaleRecordedEvent,
} from '../contracts.js';
import { isUuid, rowsOf } from '../sales-db.util.js';
import { SalesSettingsService } from '../sales-settings.service.js';
import { SalesService } from '../sales.service.js';
import {
  ASK_DELAYS_MS,
  ASK_OPEN_SECONDS,
  ASK_QUOTE_SECONDS,
  type SaleValueMetadata,
} from './contracts.js';
import { SalesValueService } from './sales-value.service.js';
import {
  isAmountOnlyMessage,
  parseAmountAnswer,
  type ParsedAmount,
} from './value-parse.util.js';
import { normalizeUnit } from './value-estimate.util.js';

const jidKey = (jid: string) => (jid || '').trim().toLowerCase();
const phoneTail = (p: string | null | undefined) =>
  (p ?? '').replace(/\D/g, '').slice(-10);

/** "₹1,83,750" — the amount as the group reads it. */
export function formatMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
      minimumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency} ${value}`;
  }
}

/** Should this sale get the group question? Pure, for tests. */
export function shouldAsk(
  sale: Pick<
    SaleRow,
    'source' | 'status' | 'valueStanding' | 'metadata'
  > | null,
  askOn: boolean,
): boolean {
  if (!askOn || !sale) return false;
  if (sale.source !== 'form_entry' || sale.status === 'cancelled') return false;
  if (sale.valueStanding === 'exact') return false;
  return !(sale.metadata as SaleValueMetadata | undefined)?.valueAsk;
}

/**
 * The group bot asks once for a sale's rate or total (package S3, setting `askInGroup`). A sale entry
 * filed by the group bot with no value gets one short question in that group, quoting the post; the
 * salesperson (or anyone) answers by replying to it ("210 rate", "3.5 lakh"), or the poster answers
 * with a message that is only an amount within a day. The answer is saved as the sale's exact value,
 * locked, with who gave it. Nothing is sent in a silent (shadow) group.
 */
@Injectable()
export class SalesValueAskService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SalesValueAskService.name);
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly sales: SalesService,
    private readonly settings: SalesSettingsService,
    private readonly value: SalesValueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    registerGroupAnswerHook((m) => this.onGroupMessage(m));
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  // ───────────────────────────── Asking ─────────────────────────────

  @OnEvent(SALE_RECORDED_EVENT, { async: true })
  async onSaleRecorded(e: SaleRecordedEvent) {
    if (e?.change !== 'created' || !isUuid(e.saleId)) return;
    try {
      if (!(await this.settings.moduleOn(e.organizationId))) return;
      if (!(await this.settings.valueSettings(e.organizationId)).askInGroup)
        return;
    } catch {
      return;
    }
    // The bot's own "saved" reply and run log come first; then the question (two tries).
    this.later(ASK_DELAYS_MS[0], () =>
      this.tryAsk(e.organizationId, e.saleId, 0),
    );
  }

  private later(ms: number, fn: () => Promise<unknown>) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      void fn().catch((err) =>
        this.logger.warn(
          `sale value ask failed: ${String(err?.message || err)}`,
        ),
      );
    }, ms);
    t.unref?.();
    this.timers.add(t);
  }

  private async tryAsk(org: string, saleId: string, attempt: number) {
    const r = await this.ask(org, saleId);
    if (r === 'no_group' && attempt + 1 < ASK_DELAYS_MS.length)
      this.later(ASK_DELAYS_MS[attempt + 1] - ASK_DELAYS_MS[attempt], () =>
        this.tryAsk(org, saleId, attempt + 1),
      );
  }

  /** Ask once in the group that filed this sale's entry. */
  async ask(
    org: string,
    saleId: string,
  ): Promise<'asked' | 'silent' | 'failed' | 'skip' | 'no_group'> {
    const vs = await this.settings.valueSettings(org);
    const sale = await this.sales.getRaw(org, saleId);
    if (!shouldAsk(sale, vs.askInGroup) || !sale) return 'skip';
    const [run] = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select r.group_id, r.sender_phone, r.sender_name, r.message_ids, r.fields->'draft'->>'senderJid' as sender_jid,
          r.fields->'texts'->>0 as first_text, g.group_jid, g.provider_instance_id, f.name as form_name
        from group_action_runs r
        join whatsapp_groups g on g.id = r.group_id and g.organization_id = r.organization_id
        left join ops_forms f on f.id = r.form_id
        where r.organization_id = ${org} and r.status = 'saved' and r.result->>'submissionId' = ${sale.sourceId}
        order by r.updated_at desc limit 1`),
    );
    if (!run?.group_jid || !run?.provider_instance_id) return 'no_group';
    const it = sale.items?.[0];
    const q = num(it?.quantity);
    const label =
      [
        it?.lotRef || it?.name || sale.customerName,
        q ? `${q}${it?.unit ? ` ${it.unit}` : ''}` : null,
      ]
        .filter(Boolean)
        .join(' · ') || String(run.form_name || '').trim();
    const name = String(run.sender_name || '').trim() || 'Ji';
    const ids: string[] = Array.isArray(run.message_ids) ? run.message_ids : [];
    const posted = await postInGroup({
      organizationId: org,
      providerInstanceId: run.provider_instance_id,
      groupJid: run.group_jid,
      compose: (lang) => tr(lang, 'gb.saleValue.ask', { name, label }),
      quoted: ids[0]
        ? {
            id: ids[0],
            participant: run.sender_jid || undefined,
            text: String(run.first_text || '').slice(0, 100),
          }
        : undefined,
    });
    const state: 'sent' | 'silent' | 'failed' = posted.messageId
      ? 'sent'
      : posted.silent
        ? 'silent'
        : 'failed';
    const valueAsk: SaleValueMetadata['valueAsk'] = {
      askedAt: new Date().toISOString(),
      groupId: run.group_id ?? null,
      groupJid: run.group_jid,
      instance: run.provider_instance_id,
      messageId: posted.messageId,
      askedPhone: run.sender_phone ?? null,
      askedName: run.sender_name ?? null,
      state,
    };
    await this.sales.patchInternal(org, sale.id, { metadata: { valueAsk } });
    if (posted.messageId) {
      const g = jidKey(run.group_jid);
      await this.redis.set(
        `sales-value:ask-open:${org}:${g}`,
        '1',
        ASK_QUOTE_SECONDS,
      );
      await this.redis.set(
        `sales-value:ask-q:${org}:${g}:${posted.messageId}`,
        sale.id,
        ASK_QUOTE_SECONDS,
      );
      if (run.sender_phone)
        await this.redis.set(
          `sales-value:ask-by:${org}:${g}:${phoneTail(run.sender_phone)}`,
          sale.id,
          ASK_OPEN_SECONDS,
        );
    }
    return state === 'sent' ? 'asked' : state;
  }

  // ───────────────────────────── Answers ─────────────────────────────

  /** The bot hands every group text here first; true = it was the answer to our question. */
  async onGroupMessage(m: GroupHookMessage): Promise<boolean> {
    const g = jidKey(m.groupJid);
    const open = await this.redis
      .get(`sales-value:ask-open:${m.organizationId}:${g}`)
      .catch(() => null);
    if (!open) return false;
    let saleId: string | null = null;
    if (m.quotedId)
      saleId = await this.redis
        .get(`sales-value:ask-q:${m.organizationId}:${g}:${m.quotedId}`)
        .catch(() => null);
    const quoted = !!saleId;
    if (!saleId && isAmountOnlyMessage(m.text))
      saleId = await this.redis
        .get(
          `sales-value:ask-by:${m.organizationId}:${g}:${phoneTail(m.senderKey)}`,
        )
        .catch(() => null);
    if (!saleId) return false;
    const sale = await this.sales.getRaw(m.organizationId, saleId);
    if (!sale || sale.status === 'cancelled') return false;
    const reply = (text: (lang: any) => string) =>
      postInGroup({
        organizationId: m.organizationId,
        providerInstanceId: m.providerInstanceId,
        groupJid: m.groupJid,
        compose: text,
        quoted: { id: m.messageId },
      });
    const lockedValue = (
      (sale.metadata?.lockedFields as string[]) ?? []
    ).includes('value');
    const given = sale.metadata
      ?.valueGivenBy as SaleValueMetadata['valueGivenBy'];
    // A value a person set in Leadhood is not overwritten from the group (the same giver may correct it).
    if (
      lockedValue &&
      sale.valueStanding === 'exact' &&
      given?.via !== 'whatsapp_group'
    ) {
      await reply((lang) =>
        tr(lang, 'gb.saleValue.alreadySet', {
          value: formatMoney(Number(sale.value ?? 0), sale.currency),
        }),
      );
      return true;
    }
    const it = sale.items?.[0];
    const basis = (
      sale.metadata?.valueBasis as
        { lines?: Array<{ rate?: number }> } | undefined
    )?.lines?.[0];
    const parsed: ParsedAmount | null = parseAmountAnswer(m.text, {
      quantity: sale.items?.length === 1 ? num(it?.quantity) : null,
      unitPrice: num(basis?.rate ?? it?.rate),
    });
    if (!parsed || (parsed.kind === 'rate' && (sale.items?.length ?? 0) > 1)) {
      if (!quoted) return false;
      await reply((lang) => tr(lang, 'gb.saleValue.unclear'));
      return true;
    }
    const member = await this.memberByPhone(m.organizationId, m.senderKey);
    const saved = await this.value.recordGiven(
      m.organizationId,
      sale.id,
      parsed,
      {
        userId: member?.id ?? null,
        name: member?.name ?? m.senderName,
        phone: phoneTail(m.senderKey) || null,
        via: 'whatsapp_group',
        text: m.text,
      },
    );
    if (!saved) return false;
    await this.redis
      .del(
        `sales-value:ask-by:${m.organizationId}:${jidKey(m.groupJid)}:${phoneTail(m.senderKey)}`,
      )
      .catch(() => undefined);
    if (saved.value === null && saved.rate !== null) {
      await reply((lang) =>
        tr(lang, 'gb.saleValue.rateNoQuantity', {
          rate: formatMoney(saved.rate!, saved.currency),
        }),
      );
      return true;
    }
    const how =
      parsed.kind === 'rate' && saved.quantity && saved.rate
        ? ` (${saved.quantity}${saved.unit ? ` ${normalizeUnit(saved.unit) ?? saved.unit}` : ''} × ${formatMoney(saved.rate, saved.currency)})`
        : '';
    await reply((lang) =>
      tr(lang, 'gb.saleValue.saved', {
        value: formatMoney(saved.value ?? 0, saved.currency),
        how,
      }),
    );
    return true;
  }

  private async memberByPhone(
    org: string,
    phone: string,
  ): Promise<{ id: string; name: string } | null> {
    const tail = phoneTail(phone);
    if (tail.length < 10) return null;
    const rows = rowsOf<{ id: string; name: string }>(
      await this.db.execute(sql`
        select u.id, u.name from organization_memberships m join users u on u.id = m.user_id
        where m.organization_id = ${org} and ${profileHasPhoneTail(sql`u.profile`, tail)} limit 1`),
    );
    return rows[0] ?? null;
  }
}
