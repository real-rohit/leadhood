import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { TaskEngineHelpSlipService } from '../task-engine/task-engine-help-slip.service.js';
import { TaskEngineSettingsService } from '../task-engine/task-engine-settings.service.js';
import { profileHasPhoneTail } from '../../shared/utils/member-phones.util.js';
import { bt } from './group-bot-lang.js';
import type { GroupBotJobPayload } from './block-bot.types.js';
import {
  candidateRefs,
  isHoldText,
  matchItems,
  MAX_ITEMS_PER_MESSAGE,
} from './group-item-update.util.js';

const OPEN = ['todo', 'in_progress', 'blocked', 'on_hold'];

/** One open chain step a group message fills (kept on the draft). */
export type ItemUpdateTarget = {
  templateId: string;
  instanceId: string;
  taskId: string;
  stepId: string;
  stepName: string;
  formId: string;
  itemLabel: string;
  /** The item number as people write it. */
  ref: string;
  /** Step form field that names the item, and the value that links the slip to it. */
  keyField: string;
  keyValue: string;
  /** Who the slip is saved as. */
  actorUserId: string;
  /** Set when an owner / admin / PC closes someone else's step. */
  onBehalfOf: string[] | null;
  messageId: string;
};

export type ItemRoute =
  | { kind: 'handled' }
  | { kind: 'pass' }
  | { kind: 'items'; targets: ItemUpdateTarget[] };

type Chain = {
  id: string;
  name: string;
  subject_label: string | null;
  subject_key_field: string | null;
  start_form_id: string | null;
  alt_key_fields: string[] | null;
  reference_pattern: string | null;
};

type OpenTask = {
  id: string;
  instance_id: string;
  step_id: string;
  step_name: string;
  form_ids: string[] | null;
  assigned_to_id: string | null;
  candidate_user_ids: string[] | null;
};

/**
 * Group step updates (itemUpdates): a message that names an open item of the group's chains
 * fills that item's open step form. Finds the item and the step, checks the sender, and
 * handles help / hold. Filling, asking and saving stay in GroupActionService's draft flow.
 * Nothing here writes to a lead or customer.
 */
@Injectable()
export class GroupItemUpdateService {
  private readonly logger = new Logger(GroupItemUpdateService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly opsForms: OpsFormsService,
    @Inject(forwardRef(() => TaskEngineHelpSlipService))
    private readonly helpSlips: TaskEngineHelpSlipService,
    @Inject(forwardRef(() => TaskEngineSettingsService))
    private readonly settings: TaskEngineSettingsService,
  ) {}

  async route(
    job: GroupBotJobPayload,
    senderKey: string,
    text: string,
    reply: (text: string) => Promise<unknown>,
  ): Promise<ItemRoute> {
    const cfg = job.itemUpdates;
    if (!cfg?.templateIds.length) return { kind: 'pass' };
    const org = job.organizationId;
    const isMedia =
      job.type === 'image' || job.type === 'video' || job.type === 'document';
    if (!text && !isMedia) return { kind: 'pass' };
    const sender = await this.userByPhone(org, senderKey);
    const chains = await this.chains(org, cfg.templateIds);
    if (!chains.length) return { kind: 'pass' };
    const chainOf = new Map(chains.map((c) => [c.id, c]));
    const labelOf = (templateId: string) =>
      chainOf.get(templateId)?.subject_label?.trim() ||
      bt('gb.item.defaultLabel');
    const firstLabel = labelOf(chains[0].id);

    const refs = candidateRefs(
      text,
      chains.map((c) => c.reference_pattern),
    );
    const running = refs.length
      ? await this.items(org, cfg.templateIds, 'running')
      : [];
    const matched = matchItems(
      refs,
      running,
      (t) => chainOf.get(t)?.alt_key_fields ?? [],
    );

    if (!matched.length) {
      if (refs.length) {
        // A number that is a finished item: say so, save nothing.
        const done = matchItems(
          refs,
          await this.items(org, cfg.templateIds, 'done'),
          (t) => chainOf.get(t)?.alt_key_fields ?? [],
        );
        if (done.length) {
          await reply(
            bt('gb.item.alreadyDone', {
              label: labelOf(done[0].item.templateId),
              ref: this.shown(done[0].item, done[0].ref),
            }),
          );
          return { kind: 'handled' };
        }
      }
      // No item named: the sender's only open step in these chains, else ask which one.
      if (!sender || !cfg.canUpdate) return { kind: 'pass' };
      const mine = await this.openTasksOf(org, cfg.templateIds, sender.id);
      const looksLikeUpdate = isMedia || refs.length > 0 || isHoldText(text);
      if (
        mine.length === 1 &&
        (looksLikeUpdate || job.memberCanStart === false)
      ) {
        const item = (await this.itemsById(org, [mine[0].instance_id]))[0];
        if (!item) return { kind: 'pass' };
        return this.forItem(
          job,
          text,
          sender,
          chainOf.get(item.templateId)!,
          item,
          item.subjectKey ?? '',
          reply,
          cfg.allowOnBehalf,
        );
      }
      if (
        mine.length > 1 &&
        (looksLikeUpdate || job.memberCanStart === false)
      ) {
        const items = await this.itemsById(
          org,
          [...new Set(mine.map((t) => t.instance_id))].slice(
            0,
            MAX_ITEMS_PER_MESSAGE,
          ),
        );
        await reply(
          bt('gb.item.which', {
            label: firstLabel,
            list: items
              .map((i) => this.shown(i, i.subjectKey ?? ''))
              .join(', '),
          }),
        );
        return { kind: 'handled' };
      }
      if (job.memberCanStart === false && looksLikeUpdate) {
        await reply(bt('gb.item.onlyUpdate', { label: firstLabel }));
        return { kind: 'handled' };
      }
      return { kind: 'pass' };
    }

    // A named item is always an update — never a new item, even in a fill_form group.
    if (!sender || !cfg.canUpdate) {
      await reply(
        bt('gb.item.cannotUpdate', {
          label: labelOf(matched[0].item.templateId),
          ref: this.shown(matched[0].item, matched[0].ref),
        }),
      );
      return { kind: 'handled' };
    }
    const targets: ItemUpdateTarget[] = [];
    for (const { item, ref } of matched) {
      const r = await this.forItem(
        job,
        text,
        sender,
        chainOf.get(item.templateId)!,
        item,
        ref,
        reply,
        cfg.allowOnBehalf,
      );
      if (r.kind === 'items') targets.push(...r.targets);
    }
    return targets.length ? { kind: 'items', targets } : { kind: 'handled' };
  }

  /** One named item: its open step, the sender check, help / hold, and the step form link. */
  private async forItem(
    job: GroupBotJobPayload,
    text: string,
    sender: { id: string; name: string; role: string },
    chain: Chain,
    item: {
      id: string;
      templateId: string;
      subjectKey: string | null;
      subjectSubmissionId: string | null;
      startPayload: Record<string, unknown> | null;
    },
    ref: string,
    reply: (text: string) => Promise<unknown>,
    allowOnBehalf: boolean,
  ): Promise<ItemRoute> {
    const org = job.organizationId;
    const label = chain.subject_label?.trim() || bt('gb.item.defaultLabel');
    const shown = this.shown(item, ref);
    const open = await this.openTasksOfItem(org, item.id);
    if (!open.length) {
      await reply(bt('gb.item.noOpenStep', { label, ref: shown }));
      return { kind: 'handled' };
    }
    const peopleOf = (t: OpenTask) => [
      ...new Set([
        ...(t.candidate_user_ids ?? []),
        ...(t.assigned_to_id ? [t.assigned_to_id] : []),
      ]),
    ];
    const mine = open.filter((t) => peopleOf(t).includes(sender.id));
    let task: OpenTask | undefined;
    let onBehalfOf: string[] | null = null;
    if (mine.length === 1) task = mine[0];
    else if (mine.length > 1) {
      await reply(
        bt('gb.item.severalSteps', {
          label,
          ref: shown,
          list: mine.map((t) => t.step_name).join(', '),
        }),
      );
      return { kind: 'handled' };
    } else if (
      allowOnBehalf &&
      (await this.mayActForOthers(org, sender, chain.id))
    ) {
      if (open.length > 1) {
        await reply(
          bt('gb.item.severalSteps', {
            label,
            ref: shown,
            list: open.map((t) => t.step_name).join(', '),
          }),
        );
        return { kind: 'handled' };
      }
      task = open[0];
      onBehalfOf = peopleOf(task);
    } else {
      const names = await this.names(open.flatMap(peopleOf));
      await reply(
        bt('gb.item.notYours', {
          label,
          ref: shown,
          step: open.map((t) => t.step_name).join(', '),
          person:
            open
              .flatMap(peopleOf)
              .map((id) => names.get(id) ?? '')
              .filter(Boolean)
              .join(' / ') || bt('gb.item.nobody'),
        }),
      );
      return { kind: 'handled' };
    }

    // Help / hold: a help slip with the reason; the step stays open.
    if (text && isHoldText(text)) {
      const problem =
        text.replace(/^\s*(help|madad|मदद)\s*/i, '').trim() || text.trim();
      try {
        await this.helpSlips.raise(org, sender.id, sender.role, task.id, {
          problem: problem.slice(0, 1000),
        });
        await reply(
          bt('gb.item.helpRaised', {
            label,
            ref: shown,
            step: task.step_name,
            problem: problem.slice(0, 200),
          }),
        );
      } catch (err: any) {
        await reply(
          bt('gb.item.helpFailed', {
            label,
            ref: shown,
            error: String(err?.message || err).slice(0, 200),
          }),
        );
      }
      return { kind: 'handled' };
    }

    const formId = (task.form_ids ?? [])[0];
    const link = formId ? await this.keyLink(org, formId, chain, item) : null;
    if (!formId || !link) {
      await reply(
        bt('gb.item.noForm', { label, ref: shown, step: task.step_name }),
      );
      return { kind: 'handled' };
    }
    return {
      kind: 'items',
      targets: [
        {
          templateId: chain.id,
          instanceId: item.id,
          taskId: task.id,
          stepId: task.step_id,
          stepName: task.step_name,
          formId,
          itemLabel: label,
          ref: shown,
          keyField: link.keyField,
          keyValue: link.keyValue,
          actorUserId: sender.id,
          onBehalfOf,
          messageId: job.messageId,
        },
      ],
    };
  }

  /**
   * After the slip is saved the engine closes the step (async event). Wait a little for it,
   * then say what is next: "✅ Order 12: Sourcing done → next: Production (Ganesh)".
   */
  async confirmation(org: string, t: ItemUpdateTarget): Promise<string> {
    for (let i = 0; i < 8; i += 1) {
      const rows = (await this.db.db.execute(sql`
        SELECT status FROM tasks WHERE id = ${t.taskId} AND organization_id = ${org}`)) as unknown as Array<{
        status: string;
      }>;
      if (rows[0] && !OPEN.includes(rows[0].status)) break;
      await new Promise((r) => setTimeout(r, 750));
    }
    const [inst] = (await this.db.db.execute(sql`
      SELECT status FROM process_instances WHERE id = ${t.instanceId} AND organization_id = ${org}`)) as unknown as Array<{
      status: string;
    }>;
    if (inst?.status === 'done')
      return bt('gb.item.completed', { label: t.itemLabel, ref: t.ref });
    const next = (await this.openTasksOfItem(org, t.instanceId)).filter(
      (x) => x.id !== t.taskId,
    );
    if (!next.length)
      return bt('gb.item.doneNoNext', {
        label: t.itemLabel,
        ref: t.ref,
        step: t.stepName,
      });
    const people = [
      ...new Set(
        next.flatMap((x) => [
          ...(x.candidate_user_ids ?? []),
          ...(x.assigned_to_id ? [x.assigned_to_id] : []),
        ]),
      ),
    ];
    const names = await this.names(people);
    const person = people
      .map((id) => names.get(id) ?? '')
      .filter(Boolean)
      .join(' / ');
    return bt(person ? 'gb.item.doneNextPerson' : 'gb.item.doneNext', {
      label: t.itemLabel,
      ref: t.ref,
      step: t.stepName,
      next: [...new Set(next.map((x) => x.step_name))].join(', '),
      person,
    });
  }

  // ── Lookups ────────────────────────────────────────────────────────────────────────────────

  /** The item number as written on its start form (keys are stored lower-cased). */
  private shown(
    item: {
      subjectKey: string | null;
      startPayload: Record<string, unknown> | null;
    },
    ref: string,
  ) {
    const raw = Object.values(item.startPayload ?? {}).find(
      (v) =>
        (typeof v === 'string' || typeof v === 'number') &&
        String(v).trim().toLowerCase() === (ref || item.subjectKey),
    );
    return typeof raw === 'string' || typeof raw === 'number'
      ? String(raw).trim()
      : ref || item.subjectKey || '';
  }

  private async chains(org: string, ids: string[]): Promise<Chain[]> {
    if (!ids.length) return [];
    return (await this.db.db.execute(sql`
      SELECT id, name, subject_label, subject_key_field, start_form_id, alt_key_fields, reference_pattern
      FROM process_templates
      WHERE organization_id = ${org} AND deleted_at IS NULL AND active = true
        AND id IN (${sql.join(
          ids.map((x) => sql`${x}::uuid`),
          sql`, `,
        )})`)) as unknown as Chain[];
  }

  private async items(
    org: string,
    templateIds: string[],
    status: 'running' | 'done',
  ) {
    const rows = (await this.db.db.execute(sql`
      SELECT i.id, i.template_id, i.subject_key, i.subject_submission_id, s.payload
      FROM process_instances i
      LEFT JOIN ops_form_submissions s ON s.id = i.subject_submission_id
      WHERE i.organization_id = ${org} AND i.status = ${status}
        AND i.template_id IN (${sql.join(
          templateIds.map((x) => sql`${x}::uuid`),
          sql`, `,
        )})
      ORDER BY i.started_at DESC
      LIMIT 5000`)) as unknown as Array<{
      id: string;
      template_id: string;
      subject_key: string | null;
      subject_submission_id: string | null;
      payload: Record<string, unknown> | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      templateId: r.template_id,
      subjectKey: r.subject_key,
      subjectSubmissionId: r.subject_submission_id,
      startPayload: r.payload,
    }));
  }

  private async itemsById(org: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = (await this.db.db.execute(sql`
      SELECT i.id, i.template_id, i.subject_key, i.subject_submission_id, s.payload
      FROM process_instances i
      LEFT JOIN ops_form_submissions s ON s.id = i.subject_submission_id
      WHERE i.organization_id = ${org} AND i.id IN (${sql.join(
        ids.map((x) => sql`${x}::uuid`),
        sql`, `,
      )})`)) as unknown as Array<{
      id: string;
      template_id: string;
      subject_key: string | null;
      subject_submission_id: string | null;
      payload: Record<string, unknown> | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      templateId: r.template_id,
      subjectKey: r.subject_key,
      subjectSubmissionId: r.subject_submission_id,
      startPayload: r.payload,
    }));
  }

  private openTaskSql = (org: string) => sql`
    SELECT t.id, t.process_instance_id AS instance_id, t.process_step_id AS step_id, st.name AS step_name,
      st.form_ids, t.assigned_to_id, t.candidate_user_ids
    FROM tasks t JOIN process_steps st ON st.id = t.process_step_id
    WHERE t.organization_id = ${org} AND t.deleted_at IS NULL
      AND t.status IN (${sql.join(
        OPEN.map((s) => sql`${s}`),
        sql`, `,
      )})`;

  private async openTasksOfItem(
    org: string,
    instanceId: string,
  ): Promise<OpenTask[]> {
    return (await this.db.db
      .execute(sql`${this.openTaskSql(org)} AND t.process_instance_id = ${instanceId}
      ORDER BY st.seq`)) as unknown as OpenTask[];
  }

  private async openTasksOf(
    org: string,
    templateIds: string[],
    userId: string,
  ): Promise<OpenTask[]> {
    return (await this.db.db.execute(sql`${this.openTaskSql(org)}
      AND st.template_id IN (${sql.join(
        templateIds.map((x) => sql`${x}::uuid`),
        sql`, `,
      )})
      AND (t.assigned_to_id = ${userId} OR coalesce(t.candidate_user_ids, '[]'::jsonb) ? ${userId})
      LIMIT 50`)) as unknown as OpenTask[];
  }

  /**
   * Which step-form field names the item, and the value that links the slip to it: a lookup
   * into the start form gets the start entry's id, a plain field named like the chain's item
   * key gets the item number (the same rules the engine reads slips by).
   */
  private async keyLink(
    org: string,
    formId: string,
    chain: Chain,
    item: {
      subjectKey: string | null;
      subjectSubmissionId: string | null;
      startPayload: Record<string, unknown> | null;
    },
  ): Promise<{ keyField: string; keyValue: string } | null> {
    const form = await this.opsForms.getForm(org, formId).catch(() => null);
    const fields = (form?.fields || []) as Array<{
      key: string;
      type?: string;
      referenceFormId?: string | null;
    }>;
    const lookup = chain.start_form_id
      ? fields.find(
          (f) =>
            f.type !== 'subform' && f.referenceFormId === chain.start_form_id,
        )
      : undefined;
    if (lookup && item.subjectSubmissionId)
      return { keyField: lookup.key, keyValue: item.subjectSubmissionId };
    const plain = chain.subject_key_field
      ? fields.find((f) => f.key === chain.subject_key_field)
      : undefined;
    if (plain && item.subjectKey) {
      const original = item.startPayload?.[chain.subject_key_field!];
      return {
        keyField: plain.key,
        keyValue:
          typeof original === 'string' || typeof original === 'number'
            ? String(original)
            : item.subjectKey,
      };
    }
    return null;
  }

  /** Owner / admin, or a PC of this chain's settings. */
  private async mayActForOthers(
    org: string,
    sender: { id: string; role: string },
    templateId: string,
  ) {
    if (sender.role === 'owner' || sender.role === 'admin') return true;
    try {
      const { settings } = await this.settings.settingsFor(org, { templateId });
      return settings.roles.pcUserIds.includes(sender.id);
    } catch (err: any) {
      this.logger.warn(
        `settings for on-behalf check failed: ${err?.message || err}`,
      );
      return false;
    }
  }

  private async userByPhone(org: string, phone: string) {
    if (!phone) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT u.id, u.name, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${org} AND ${profileHasPhoneTail(sql`u.profile`, phone)}
      LIMIT 1`)) as unknown as Array<{
      id: string;
      name: string;
      role: string;
    }>;
    return rows[0] ?? null;
  }

  private async names(ids: string[]): Promise<Map<string, string>> {
    const uniq = [...new Set(ids)];
    if (!uniq.length) return new Map();
    const rows = (await this.db.db.execute(sql`
      SELECT id, name FROM users WHERE id IN (${sql.join(
        uniq.map((x) => sql`${x}::uuid`),
        sql`, `,
      )})`)) as unknown as Array<{ id: string; name: string }>;
    return new Map(rows.map((r) => [r.id, r.name]));
  }
}
