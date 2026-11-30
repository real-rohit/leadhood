import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import {
  opsFormSubmissions,
  opsForms,
} from '../../core/database/schema/operations.js';
import {
  processInstances,
  processSteps,
  processTemplates,
  type TaskEngineLanguage,
} from '../../core/database/schema/task_engine.js';
import { FMS_TASK_TYPE } from './task-engine.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { findSplitStep, pieceOf } from './utils/split-request.util.js';
import { canActOnTask } from './utils/access.util.js';
import { hoursLate } from './utils/sla.util.js';
import { lateLabelIn } from './i18n/translate.js';

const OPEN = ['todo', 'in_progress', 'blocked'] as const;
/** Item-number question of chains made before the owner could name it. */
const DEFAULT_ITEM_KEY = 'block_number';

/** Item number → facts, per item-number question (chains with different questions never mix). */
type ItemMaster = Map<string, Map<string, BlockInfo>>;
/** Chain id → its item-number question. */
type ChainKeys = Map<string, string>;
const MASTER_TTL_MS = 60_000;

/** One of the owner's info questions for an item, labelled as on the start form. */
export interface ItemFact {
  key: string;
  label: string;
  value: string;
}

/**
 * What the org's forms say about one item (any form carrying the chain's item-number
 * question). `details` follows the owner's info questions; the named fields are kept
 * for older apps until every screen reads `details`.
 */
export interface BlockInfo {
  details?: ItemFact[];
  quality?: string;
  marka?: string;
  size?: string;
  weight?: string;
  mines?: string;
  gaadi?: string;
  arrival?: string;
  factory?: string;
  enteredBy?: string;
}

function str(v: unknown): string | undefined {
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string' && v.trim()) return v.trim();
  return undefined;
}

/** "9 / 2446" and "9/2446" are the same; case and spaces never matter. */
export function squash(s: string | null | undefined): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

/** Before the owner picks test accounts, names containing "tester" count as one. */
const looksLikeTester = (name: string | null | undefined) =>
  /tester/i.test(name ?? '');

/** Is this name one of the org's test accounts? */
export type TesterCheck = (name: string | null | undefined) => boolean;

/**
 * FMS search for the mobile FMS tab: any item by number, any of the owner's
 * info answers, stage, holder or "late" — mine first, then everyone else's running
 * blocks, then finished ones by number. Everyone may look; only the holder or
 * a manager may open the task.
 */
@Injectable()
export class TaskEngineFmsSearchService {
  private master = new Map<
    string,
    { at: number; map: ItemMaster; keys: ChainKeys }
  >();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settings: TaskEngineSettingsService,
  ) {}

  /** The owner's test accounts (Rules → Test accounts), as a name check. */
  async testerCheck(orgId: string): Promise<TesterCheck> {
    const ids = (await this.settings.get(orgId)).roles.testUserIds;
    if (ids == null) return looksLikeTester;
    if (!ids.length) return () => false;
    const rows = await this.db
      .select({ name: users.name })
      .from(users)
      .where(inArray(users.id, ids));
    const names = new Set(rows.map((r) => (r.name ?? '').trim().toLowerCase()));
    return (name) => Boolean(name) && names.has(name!.trim().toLowerCase());
  }

  private get db() {
    return this.dbService.db;
  }

  /**
   * Item number → form facts. Reads every submission carrying one of the org's
   * item-number questions (each chain's own, top level or in a subform), and picks
   * up that chain's info questions from any of those forms.
   */
  async blockMaster(
    orgId: string,
  ): Promise<{ map: ItemMaster; keys: ChainKeys }> {
    const hit = this.master.get(orgId);
    if (hit && Date.now() - hit.at < MASTER_TTL_MS) return hit;
    const isTester = await this.testerCheck(orgId);

    const chains = await this.db
      .select({
        id: processTemplates.id,
        keyField: processTemplates.subjectKeyField,
        infoFields: processTemplates.infoFields,
        startFormId: processTemplates.startFormId,
      })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          isNull(processTemplates.deletedAt),
        ),
      );
    const keys: ChainKeys = new Map(
      chains.map((c) => [c.id, c.keyField?.trim() || DEFAULT_ITEM_KEY]),
    );
    const formIds = [
      ...new Set(chains.map((c) => c.startFormId).filter(Boolean)),
    ] as string[];
    const forms = formIds.length
      ? await this.db
          .select({ id: opsForms.id, fields: opsForms.fields })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      : [];
    const labelsByForm = new Map(
      forms.map((f) => [
        f.id,
        new Map((f.fields ?? []).map((x) => [x.key, x.label || x.key])),
      ]),
    );
    // Per item-number question: the info questions (in the owner's order) and their labels.
    const infoByKey = new Map<string, { key: string; label: string }[]>();
    for (const c of chains) {
      const itemKey = keys.get(c.id)!;
      const list = infoByKey.get(itemKey) ?? [];
      const labels = labelsByForm.get(c.startFormId ?? '');
      for (const k of c.infoFields ?? []) {
        if (k === itemKey || list.some((x) => x.key === k)) continue;
        list.push({ key: k, label: labels?.get(k) ?? k });
      }
      infoByKey.set(itemKey, list);
    }
    if (!infoByKey.size) infoByKey.set(DEFAULT_ITEM_KEY, []);
    const itemKeys = [...infoByKey.keys()];

    const subs = await this.db
      .select({
        payload: opsFormSubmissions.payload,
        by: users.name,
      })
      .from(opsFormSubmissions)
      .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          or(
            ...itemKeys.map(
              (k) =>
                sql`${opsFormSubmissions.payload}::text LIKE ${`%"${k}"%`}`,
            ),
          ),
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt));
    const map: ItemMaster = new Map(itemKeys.map((k) => [k, new Map()]));
    const put = (p: Record<string, unknown>, by: string | null) => {
      for (const itemKey of itemKeys) {
        const no = squash(str(p[itemKey]));
        if (!no) continue;
        const items = map.get(itemKey)!;
        const m = items.get(no) ?? {};
        const set = (k: Exclude<keyof BlockInfo, 'details'>, v: unknown) => {
          const s = str(v);
          if (s && !m[k]) m[k] = s;
        };
        // Older apps' named fields (first chain's questions); `details` is the owner's list.
        set('quality', p.block_quality ?? p.quality);
        set('marka', p.marka ?? p.marka_no);
        set('arrival', p.block_arrival_date ?? p.gadi_kab_aayi);
        set('mines', p.mines_number);
        set('factory', p.factory_name);
        set('weight', p.weight);
        set('gaadi', p.gaadi_no);
        if (str(p.length) && str(p.height) && str(p.width))
          set('size', `${str(p.length)} × ${str(p.height)} × ${str(p.width)}`);
        if (by && !isTester(by)) set('enteredBy', by);
        const details = m.details ?? [];
        for (const q of infoByKey.get(itemKey)!) {
          const v = str(p[q.key]);
          if (v && !details.some((d) => d.key === q.key))
            details.push({ ...q, value: v });
        }
        m.details = details;
        items.set(no, m);
      }
    };
    for (const s of subs) {
      const p = s.payload ?? {};
      put(p, s.by);
      // Subform rows (e.g. an arrival form's item list): parent fields fill the gaps.
      for (const v of Object.values(p)) {
        if (!Array.isArray(v)) continue;
        for (const item of v) {
          if (!item || typeof item !== 'object') continue;
          const row = (item as Record<string, unknown>).payload ?? item;
          if (row && typeof row === 'object')
            put({ ...p, ...(row as Record<string, unknown>) }, s.by);
        }
      }
    }
    // Keep the owner's question order, not the order answers were found in.
    for (const [itemKey, items] of map) {
      const order = infoByKey.get(itemKey)!.map((q) => q.key);
      for (const m of items.values())
        m.details?.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    }
    const out = { at: Date.now(), map, keys };
    this.master.set(orgId, out);
    return out;
  }

  /**
   * What the search box can find: the item word and first info questions of the
   * chain with the most running work (the owner's names, never field keys).
   */
  private async searchHint(
    orgId: string,
  ): Promise<{ item: string | null; fields: string[] }> {
    const [top] = await this.db
      .select({
        label: processTemplates.subjectLabel,
        infoFields: processTemplates.infoFields,
        keyField: processTemplates.subjectKeyField,
        startFormId: processTemplates.startFormId,
        n: sql<number>`count(*)::int`,
      })
      .from(processInstances)
      .innerJoin(
        processTemplates,
        eq(processTemplates.id, processInstances.templateId),
      )
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.status, 'running'),
        ),
      )
      .groupBy(
        processTemplates.id,
        processTemplates.subjectLabel,
        processTemplates.infoFields,
        processTemplates.subjectKeyField,
        processTemplates.startFormId,
      )
      .orderBy(desc(sql`count(*)`))
      .limit(1);
    if (!top) return { item: null, fields: [] };
    const [form] = top.startFormId
      ? await this.db
          .select({ fields: opsForms.fields })
          .from(opsForms)
          .where(eq(opsForms.id, top.startFormId))
          .limit(1)
      : [];
    const labels = new Map(
      (form?.fields ?? []).map((f) => [f.key, f.label || f.key]),
    );
    return {
      item: top.label?.trim() || null,
      fields: (top.infoFields ?? [])
        .filter((k) => k !== top.keyField)
        .slice(0, 3)
        .map((k) => labels.get(k) ?? k),
    };
  }

  /** Facts for one item of one chain (chain unknown = the default item question). */
  private infoOf(
    master: { map: ItemMaster; keys: ChainKeys },
    templateId: string | null | undefined,
    number: string | null | undefined,
  ): BlockInfo {
    const itemKey =
      (templateId && master.keys.get(templateId)) || DEFAULT_ITEM_KEY;
    return master.map.get(itemKey)?.get(squash(number)) ?? {};
  }

  async search(
    orgId: string,
    userId: string,
    role: string,
    q: string,
    lang: TaskEngineLanguage = 'english',
  ) {
    const words = q.toLowerCase().split(/\s+/).map(squash).filter(Boolean);
    const hint = await this.searchHint(orgId);
    if (!words.length) return { mine: [], others: [], finished: [], hint };
    const now = new Date();

    const open = await this.db
      .select({
        task: tasks,
        stepName: processSteps.name,
        subjectKey: processInstances.subjectKey,
        instanceMeta: processInstances.metadata,
        templateId: processInstances.templateId,
      })
      .from(tasks)
      .leftJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .leftJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
        ),
      );
    const ids = [
      ...new Set(
        open.flatMap(({ task: t }) => [
          t.assignedToId,
          ...(t.candidateUserIds ?? []),
        ]),
      ),
    ].filter((x): x is string => Boolean(x));
    const people = new Map(
      ids.length
        ? (
            await this.db
              .select({ id: users.id, name: users.name })
              .from(users)
              .where(inArray(users.id, ids))
          ).map((r) => [r.id, r.name])
        : [],
    );
    const master = await this.blockMaster(orgId);
    const isTester = await this.testerCheck(orgId);

    const cards = open.map(
      ({ task: t, stepName, subjectKey, instanceMeta, templateId }) => {
        const meta = (t.metadata as Record<string, unknown>) ?? {};
        const blockNumber =
          str(meta.blockNumber) ??
          str(instanceMeta?.blockNumber) ??
          subjectKey ??
          t.title;
        const holderIds = t.assignedToId
          ? [t.assignedToId]
          : (t.candidateUserIds ?? []);
        const holders = holderIds
          .map((id) => people.get(id))
          .filter((n): n is string => Boolean(n) && !isTester(n));
        const late = Boolean(t.dueAt && t.dueAt < now);
        const info = this.infoOf(master, templateId, blockNumber);
        const mine = holderIds.includes(userId);
        const hay = squash(
          [
            blockNumber,
            info.quality,
            info.marka,
            info.gaadi,
            info.mines,
            info.factory,
            ...(info.details ?? []).map((d) => d.value),
            stepName,
            holders.join(' '),
            late ? 'late' : '',
          ].join(' '),
        );
        return {
          hay,
          lateHours: late ? hoursLate(t.dueAt, now) : 0,
          card: {
            taskId: t.id,
            instanceId: t.processInstanceId,
            blockNumber,
            quality: info.quality ?? null,
            marka: info.marka ?? null,
            details: info.details ?? [],
            stage: stepName ?? t.title.split(' · ')[0],
            status: t.status,
            blocked: t.status === 'blocked',
            dueAt: t.dueAt,
            isLate: late,
            lateLabel: late ? lateLabelIn(lang, hoursLate(t.dueAt, now)) : null,
            holders,
            mine,
            canOpen: canActOnTask(t, userId, role),
          },
        };
      },
    );

    const hits = cards
      .filter((c) => words.every((w) => c.hay.includes(w)))
      .sort(
        (a, b) =>
          Number(b.card.isLate) - Number(a.card.isLate) ||
          String(a.card.blockNumber).localeCompare(
            String(b.card.blockNumber),
            undefined,
            { numeric: true },
          ),
      )
      .map((c) => c.card);

    // Finished blocks: only a number search reaches them.
    let finished: {
      instanceId: string;
      blockNumber: string;
      status: string;
      startedAt: Date;
      quality: string | null;
    }[] = [];
    if (/\d/.test(q)) {
      const running = new Set(hits.map((h) => h.instanceId));
      const rows = await this.db
        .select({
          id: processInstances.id,
          subjectKey: processInstances.subjectKey,
          metadata: processInstances.metadata,
          status: processInstances.status,
          startedAt: processInstances.startedAt,
          templateId: processInstances.templateId,
        })
        .from(processInstances)
        .where(
          and(
            eq(processInstances.organizationId, orgId),
            ne(processInstances.status, 'running'),
            sql`regexp_replace(lower(coalesce(${processInstances.metadata}->>'blockNumber', ${processInstances.subjectKey})), '\\s', '', 'g') LIKE ${`%${squash(q)}%`}`,
          ),
        )
        .orderBy(desc(processInstances.startedAt))
        .limit(20);
      finished = rows
        .filter((r) => !running.has(r.id))
        .map((r) => {
          const bn = str(r.metadata?.blockNumber) ?? r.subjectKey ?? '';
          return {
            instanceId: r.id,
            blockNumber: bn,
            status: r.status,
            startedAt: r.startedAt,
            quality: this.infoOf(master, r.templateId, bn).quality ?? null,
          };
        });
    }

    const splitOffer = await this.splitOffer(orgId, q, hits, finished);

    return {
      hint,
      splitOffer,
      mine: hits.filter((h) => h.mine),
      others: hits.filter((h) => !h.mine).slice(0, 100),
      othersTotal: hits.filter((h) => !h.mine).length,
      finished,
    };
  }

  /**
   * A search for a piece ("11/2020-B") that does not exist yet, while its block
   * ("11/2020") is running: offer to send the block to its chain's split step.
   */
  private async splitOffer(
    orgId: string,
    q: string,
    hits: { blockNumber: string }[],
    finished: { blockNumber: string }[],
  ) {
    const piece = pieceOf(q);
    if (!piece) return null;
    const want = squash(q);
    if ([...hits, ...finished].some((h) => squash(h.blockNumber) === want))
      return null;
    const [inst] = await this.db
      .select({
        id: processInstances.id,
        templateId: processInstances.templateId,
        subjectKey: processInstances.subjectKey,
        metadata: processInstances.metadata,
        currentStepId: processInstances.currentStepId,
      })
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.status, 'running'),
          sql`regexp_replace(lower(coalesce(${processInstances.metadata}->>'blockNumber', ${processInstances.subjectKey})), '\\s', '', 'g') = ${squash(piece.parent)}`,
        ),
      )
      .limit(1);
    if (!inst) return null;
    const [template] = await this.db
      .select({ startFormId: processTemplates.startFormId })
      .from(processTemplates)
      .where(eq(processTemplates.id, inst.templateId))
      .limit(1);
    const steps = await this.db
      .select({
        id: processSteps.id,
        key: processSteps.key,
        name: processSteps.name,
        active: processSteps.active,
        formIds: processSteps.formIds,
      })
      .from(processSteps)
      .where(eq(processSteps.templateId, inst.templateId));
    const formIds = [...new Set(steps.flatMap((s) => s.formIds ?? []))];
    const forms = formIds.length
      ? await this.db
          .select({ id: opsForms.id, fields: opsForms.fields })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      : [];
    const step = findSplitStep(steps, forms, template?.startFormId);
    if (!step) return null;
    const [open] = await this.db
      .select({ stepId: tasks.processStepId })
      .from(tasks)
      .where(
        and(
          eq(tasks.processInstanceId, inst.id),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    const atStepId = open?.stepId ?? inst.currentStepId;
    return {
      instanceId: inst.id,
      blockNumber: str(inst.metadata?.blockNumber) ?? inst.subjectKey ?? piece.parent,
      piece: `${piece.parent}-${piece.letter}`,
      splitStepName: step.name,
      currentStage: steps.find((s) => s.id === atStepId)?.name ?? null,
      alreadyRequested: atStepId === step.id,
    };
  }

  /** Extras for the journey screen: form facts and which open tasks this person may open. */
  async journeyExtras(
    orgId: string,
    userId: string,
    role: string,
    blockNumber: string | null,
    taskIds: string[],
    templateId?: string | null,
  ) {
    const info = blockNumber
      ? this.infoOf(await this.blockMaster(orgId), templateId, blockNumber)
      : {};
    const rows = taskIds.length
      ? await this.db
          .select({
            id: tasks.id,
            assignedToId: tasks.assignedToId,
            candidateUserIds: tasks.candidateUserIds,
          })
          .from(tasks)
          .where(
            and(eq(tasks.organizationId, orgId), inArray(tasks.id, taskIds)),
          )
      : [];
    return {
      info,
      canOpen: new Set(
        rows.filter((t) => canActOnTask(t, userId, role)).map((t) => t.id),
      ),
    };
  }
}

/** Drops test accounts from a "A / B" holder string. */
export function withoutTesters(
  by: string | null | undefined,
  isTester: TesterCheck = looksLikeTester,
): string | null {
  if (!by) return null;
  const kept = by
    .split('/')
    .map((x) => x.trim())
    .filter((x) => x && !isTester(x));
  return kept.length ? kept.join(' / ') : null;
}
