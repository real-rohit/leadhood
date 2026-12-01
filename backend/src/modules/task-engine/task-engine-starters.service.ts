import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsFormSubmissions,
  opsForms,
} from '../../core/database/schema/operations.js';
import {
  processInstances,
  processTemplates,
} from '../../core/database/schema/task_engine.js';
import {
  STARTER_TEMPLATES,
  resolveFormRefs,
  type StarterTemplate,
} from './seeds/order-to-dispatch.starter.js';
import {
  checkBlueprint,
  describeBlueprint,
  type FlowBlueprint,
} from './utils/flow-blueprint.util.js';
import {
  TaskEngineTemplatesService,
  type ChangeActor,
} from './task-engine-templates.service.js';

/**
 * Copyable starters: forms + chains made only of generic pieces. Installing
 * writes ordinary forms (published) and chains (off until the owner turns them
 * on); after that they are the owner's to change like any other.
 */
@Injectable()
export class TaskEngineStartersService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly templates: TaskEngineTemplatesService,
  ) {}

  list() {
    return STARTER_TEMPLATES.map((t) => ({
      key: t.key,
      name: t.name,
      description: t.description,
      forms: t.forms.map((f) => f.name),
      chains: t.chains.map((c) => ({
        name: c.name,
        steps: c.steps.map((s) => s.name),
      })),
    }));
  }

  private starter(key: string): StarterTemplate {
    const t = STARTER_TEMPLATES.find((x) => x.key === key);
    if (!t) throw new NotFoundException(`No starter "${key}"`);
    return t;
  }

  /** Names already taken by this org (forms and chains), so nothing is overwritten. */
  async clashes(orgId: string, key: string | FlowBlueprint) {
    const t = typeof key === 'string' ? this.starter(key) : key;
    const db = this.dbService.db;
    const forms = await db
      .select({ name: opsForms.name })
      .from(opsForms)
      .where(
        and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt)),
      );
    const chains = await db
      .select({ name: processTemplates.name })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          isNull(processTemplates.deletedAt),
        ),
      );
    const formNames = new Set(forms.map((f) => f.name.trim().toLowerCase()));
    const chainNames = new Set(chains.map((c) => c.name.trim().toLowerCase()));
    return {
      forms: t.forms
        .filter((f) => formNames.has(String(f.name).trim().toLowerCase()))
        .map((f) => f.name),
      chains: t.chains
        .filter((c) => chainNames.has(String(c.name).trim().toLowerCase()))
        .map((c) => c.name),
    };
  }

  /**
   * apply=false: what would be made and any name clashes. apply=true: make it.
   * `suffix` is added to every name (e.g. " (copy)") to install next to old ones.
   */
  async install(
    orgId: string,
    userId: string,
    key: string,
    opts: { apply?: boolean; suffix?: string } = {},
    actor: ChangeActor = { userId, via: 'web' },
  ) {
    const t = this.starter(key);
    const res = await this.installBlueprint(orgId, userId, t, opts, actor);
    return { ...res, starter: t.name };
  }

  /** A starter as an editable blueprint (change it, then apply it with installBlueprint). */
  blueprintOf(key: string): FlowBlueprint {
    return JSON.parse(JSON.stringify(this.starter(key))) as FlowBlueprint;
  }

  /** Existing form ids (uuid refs) the blueprint links to, that are not this org's. */
  private async missingOutsideForms(orgId: string, bp: FlowBlueprint) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const want = new Set<string>();
    const walk = (fields: any[]) => {
      for (const f of fields ?? []) {
        if (uuid.test(f?.referenceFormId ?? '')) want.add(f.referenceFormId);
        if (uuid.test(f?.rollup?.formId ?? '')) want.add(f.rollup.formId);
        if (Array.isArray(f?.fields)) walk(f.fields);
      }
    };
    for (const f of bp.forms ?? []) walk(f.fields);
    for (const c of bp.chains ?? [])
      for (const st of c.steps ?? [])
        for (const r of [st.formRef, ...(st.extraFormRefs ?? [])]) if (uuid.test(r ?? '')) want.add(r);
    if (!want.size) return [];
    const rows = await this.dbService.db
      .select({ id: opsForms.id })
      .from(opsForms)
      .where(and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt), inArray(opsForms.id, [...want])));
    const have = new Set(rows.map((r) => r.id));
    return [...want].filter((id) => !have.has(id));
  }

  /**
   * apply=false: every problem and what would be made. apply=true: make it all
   * (forms published, chains off), or nothing if any part fails.
   */
  async installBlueprint(
    orgId: string,
    userId: string,
    t: FlowBlueprint,
    opts: { apply?: boolean; suffix?: string } = {},
    actor: ChangeActor = { userId, via: 'web' },
  ) {
    const problems = checkBlueprint(t);
    if (!problems.length) {
      for (const id of await this.missingOutsideForms(orgId, t))
        problems.push({ where: 'blueprint', problem: `Form id ${id} is not a form of this organization`, fix: 'Use list_ops_forms for ids, or a form ref from the blueprint' });
    }
    const suffix = String(opts.suffix ?? '').slice(0, 40);
    const named = (n: string) => `${n}${suffix}`;
    const preview = {
      flow: t.name,
      ok: problems.length === 0,
      problems,
      ...describeBlueprint(t, named),
      clashes: suffix || problems.length
        ? { forms: [], chains: [] }
        : await this.clashes(orgId, t),
    };
    if (!opts.apply) return { ...preview, applied: false };
    if (problems.length) {
      throw new BadRequestException(
        `The blueprint has ${problems.length} problem(s): ${problems.slice(0, 5).map((p) => `${p.where}: ${p.problem}`).join('; ')}. Preview it to see all with fixes.`,
      );
    }
    if (preview.clashes.forms.length || preview.clashes.chains.length) {
      throw new BadRequestException(
        `These names are taken: ${[...preview.clashes.forms, ...preview.clashes.chains].join(', ')}. Install with a suffix such as " (copy)".`,
      );
    }

    // 1. Forms (ids first, then cross-links: rollups and lookups point at each other).
    const db = this.dbService.db;
    const ids = new Map<string, string>();
    const chainIds = new Map<string, string>();
    try {
      for (const f of t.forms) {
        const [row] = await db
          .insert(opsForms)
          .values({
            organizationId: orgId,
            name: named(f.name),
            description: f.description,
            fields: [],
            settings: {
              autoTimestamp: true,
              ...(f.ownerFieldKey ? { ownerFieldKey: f.ownerFieldKey } : {}),
            },
            status: 'published',
            createdBy: userId,
            publishedAt: new Date(),
          })
          .returning({ id: opsForms.id });
        ids.set(f.ref, row.id);
      }
      // Existing forms named by id resolve to themselves.
      const own = (r: string) => ids.get(r) ?? r;
      for (const f of t.forms) {
        await db
          .update(opsForms)
          .set({
            fields: resolveFormRefs(f.fields, ids),
            updatedAt: new Date(),
          })
          .where(eq(opsForms.id, ids.get(f.ref)!));
      }

      // 2. Chains (children first so a parent can name them), all off. Steps first,
      // then their rules, since a rule may only name a step that exists.
      const ordered = [...t.chains].sort(
        (a, b) => (a.childChains?.length ?? 0) - (b.childChains?.length ?? 0),
      );
      for (const c of ordered) {
        const made = await this.templates.createTemplate(
          orgId,
          {
            name: named(c.name),
            startFormId: ids.get(c.startFormRef) ?? null,
            subjectKeyField: c.subjectKeyField,
            subjectLabel: c.subjectLabel,
            infoFields: c.infoFields ?? [],
          },
          actor,
        );
        chainIds.set(c.ref, made.id);
        const stepIds = new Map<string, string>();
        for (const [i, s] of c.steps.entries()) {
          const after = await this.templates.createStep(
            orgId,
            made.id,
            {
              key: s.key,
              name: s.name,
              seq: i + 1,
              formIds: [s.formRef, ...(s.extraFormRefs ?? [])].map(own),
              instructions: s.instructions,
              ...(s.assigneeMode ? { assigneeMode: s.assigneeMode } : {}),
              ...(s.assigneeUserIds ? { assigneeUserIds: s.assigneeUserIds } : {}),
              ...(s.slaHours !== undefined ? { slaHours: s.slaHours } : {}),
              ...(s.proof ? { proof: s.proof } : {}),
              ...(s.gate ? { gate: s.gate } : {}),
              ...(s.verify ? { verify: s.verify } : {}),
            },
            actor,
          );
          const made2 = after.steps.find((x) => x.key === s.key);
          if (made2) stepIds.set(s.key, made2.id);
        }
        for (const s of c.steps) {
          await this.templates.updateStep(
            orgId,
            made.id,
            stepIds.get(s.key)!,
            {
              nextRules: s.nextRules?.length
                ? (s.nextRules.map((r) => ({
                    ...r,
                    when: r.when ? { ...r.when, formId: own(s.formRef) } : null,
                  })) as any)
                : [{ when: null, go: s.next! }],
            },
            { actor },
          );
        }
        await this.templates.updateTemplate(
          orgId,
          made.id,
          {
            boardColumns: c.boardColumns ?? [],
            childChains: (c.childChains ?? []).map((cc) => ({
              formId: ids.get(cc.formRef)!,
              templateId: chainIds.get(cc.chainRef)!,
            })),
          },
          actor,
        );
      }
    } catch (err) {
      // Leave nothing half made: remove what this install created.
      const now = new Date();
      if (chainIds.size) {
        await db
          .update(processTemplates)
          .set({ deletedAt: now, active: false })
          .where(inArray(processTemplates.id, [...chainIds.values()]));
      }
      if (ids.size) {
        await db
          .update(opsForms)
          .set({ deletedAt: now })
          .where(inArray(opsForms.id, [...ids.values()]));
      }
      throw err;
    }
    return {
      ...preview,
      applied: true,
      formIds: Object.fromEntries(
        t.forms.map((f) => [named(f.name), ids.get(f.ref)]),
      ),
      chainIds: Object.fromEntries(
        t.chains.map((c) => [named(c.name), chainIds.get(c.ref)]),
      ),
      note: 'Chains are off. Check people on each step, then turn them on. To take it all back while nothing has been filled, use the undo with these ids.',
    };
  }

  /** Remove a just-applied flow (forms + chains) while no entry or item exists in it. */
  async undoBlueprint(orgId: string, formIds: string[], chainIds: string[], apply = false) {
    const db = this.dbService.db;
    const forms = formIds.length
      ? await db.select({ id: opsForms.id, name: opsForms.name }).from(opsForms)
          .where(and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt), inArray(opsForms.id, formIds)))
      : [];
    const chains = chainIds.length
      ? await db.select({ id: processTemplates.id, name: processTemplates.name }).from(processTemplates)
          .where(and(eq(processTemplates.organizationId, orgId), isNull(processTemplates.deletedAt), inArray(processTemplates.id, chainIds)))
      : [];
    const entries = forms.length
      ? await db.select({ id: opsFormSubmissions.id }).from(opsFormSubmissions)
          .where(inArray(opsFormSubmissions.formId, forms.map((f) => f.id))).limit(1)
      : [];
    const items = chains.length
      ? await db.select({ id: processInstances.id }).from(processInstances)
          .where(inArray(processInstances.templateId, chains.map((c) => c.id))).limit(1)
      : [];
    const blocked = entries.length > 0 || items.length > 0;
    const preview = {
      forms: forms.map((f) => f.name),
      chains: chains.map((c) => c.name),
      blocked,
      reason: blocked ? 'Entries or items already exist in this flow. Archive or change it instead.' : null,
    };
    if (!apply || blocked) return { ...preview, removed: false };
    const now = new Date();
    if (chains.length)
      await db.update(processTemplates).set({ deletedAt: now, active: false })
        .where(inArray(processTemplates.id, chains.map((c) => c.id)));
    if (forms.length)
      await db.update(opsForms).set({ deletedAt: now })
        .where(inArray(opsForms.id, forms.map((f) => f.id)));
    return { ...preview, removed: true };
  }
}
