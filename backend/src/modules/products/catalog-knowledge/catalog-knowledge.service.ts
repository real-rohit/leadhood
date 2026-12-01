import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../../core/auth/rbac/permissions.js';
import type {
  CatalogAliasForm,
  CatalogAliasTargetKind,
  CatalogAnswerMode,
  CatalogFitVerdict,
  CatalogKnowledgeAliasRow,
  CatalogKnowledgeEntryRow,
  CatalogKnowledgeSource,
  CatalogKnowledgeStatus,
} from '../../../core/database/schema/catalog_knowledge.js';
import {
  CatalogKnowledgeRepository,
  isUuid,
  type ItemKind,
} from './catalog-knowledge.repository.js';
import { nameKeys, normalizeKey } from './catalog-knowledge-match.util.js';

export interface CatalogKnowledgeActor {
  userId: string | null;
  role: string;
  grantedPermissions?: string[];
  via: 'web' | 'mcp' | 'job' | 'seed';
}

export const ANSWER_MODES: CatalogAnswerMode[] = [
  'do_not_have',
  'do_not_have_offer_substitute',
  'can_source',
];
export const STATUSES: CatalogKnowledgeStatus[] = [
  'draft',
  'approved',
  'rejected',
];
export const TARGET_KINDS: CatalogAliasTargetKind[] = [
  'product',
  'variety',
  'category',
  'not_stocked',
];
export const ALIAS_FORMS: CatalogAliasForm[] = [
  'spelling',
  'hinglish',
  'sound_alike',
  'trade_name',
  'other',
];
export const FIT_VERDICTS: CatalogFitVerdict[] = [
  'suits',
  'suits_with_care',
  'not_suited',
];
const ITEM_KINDS: ItemKind[] = ['entry', 'alias', 'fit_rule'];

export interface EntryInput {
  name?: string;
  whatItIs?: string | null;
  answerMode?: string;
  substituteProductIds?: string[];
  substituteDescription?: string | null;
  difference?: string | null;
}

export interface AliasInput {
  alias?: string;
  targetKind?: string;
  targetProductId?: string | null;
  targetVarietyKey?: string | null;
  targetVarietyName?: string | null;
  targetCategoryId?: string | null;
  targetEntryId?: string | null;
  form?: string;
  note?: string | null;
}

export interface FitRuleInput {
  productKind?: string;
  categoryId?: string | null;
  useCase?: string;
  verdict?: string;
  thicknessNote?: string | null;
  notes?: string | null;
}

export interface DraftOptions {
  source?: CatalogKnowledgeSource;
  evidence?: Record<string, unknown>;
}

const text = (v: unknown, max: number): string | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};

function oneOf<T extends string>(
  v: unknown,
  allowed: readonly T[],
  message: string,
): T | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (!allowed.includes(v as T)) throw new BadRequestException(message);
  return v as T;
}

/** Strip undefined so a partial update never wipes saved fields. */
function definedOnly<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/** Who may approve or reject: the owner and admins (owner rule: owner-approved knowledge). */
export function canApprove(actor: CatalogKnowledgeActor): boolean {
  return actor.role === 'owner' || actor.role === 'admin';
}

/**
 * Catalog knowledge (package D2): names the business does not stock, what customers call things,
 * and fit rules. Every write is audited; drafts never reach the AI (only approved rows are in the
 * lookup index). Shared by the web controller and the MCP tools, so the permission checks live here.
 */
@Injectable()
export class CatalogKnowledgeService {
  private readonly logger = new Logger(CatalogKnowledgeService.name);
  /** Called after any write so the lookup cache drops the org (set by the lookup service). */
  private onChange: ((organizationId: string) => void) | null = null;

  constructor(private readonly repo: CatalogKnowledgeRepository) {}

  setChangeListener(fn: (organizationId: string) => void) {
    this.onChange = fn;
  }

  private changed(organizationId: string) {
    this.onChange?.(organizationId);
  }

  assertCanRead(actor: CatalogKnowledgeActor) {
    if (actor.via === 'job' || actor.via === 'seed' || actor.role === 'owner')
      return;
    if (
      !hasEffectivePermission(
        actor.role,
        actor.grantedPermissions,
        Permission.READ_PRODUCTS,
      )
    )
      throw new ForbiddenException('You cannot view the product catalog');
  }

  assertCanEdit(actor: CatalogKnowledgeActor) {
    if (actor.via === 'job' || actor.via === 'seed' || actor.role === 'owner')
      return;
    if (
      !hasEffectivePermission(
        actor.role,
        actor.grantedPermissions,
        Permission.MANAGE_PRODUCTS,
      )
    )
      throw new ForbiddenException('You cannot change the product catalog');
  }

  assertCanApprove(actor: CatalogKnowledgeActor) {
    if (!canApprove(actor))
      throw new ForbiddenException(
        'Only the owner or an admin can approve or reject catalog knowledge',
      );
  }

  private kind(k: unknown): ItemKind {
    if (!ITEM_KINDS.includes(k as ItemKind))
      throw new BadRequestException('kind must be entry, alias or fit_rule');
    return k as ItemKind;
  }

  // ---- reads ------------------------------------------------------------------------------------

  async list(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    opts: { kind?: string; status?: string } = {},
  ) {
    this.assertCanRead(actor);
    const status = oneOf(
      opts.status,
      STATUSES,
      'status must be draft, approved or rejected',
    );
    const kinds = opts.kind ? [this.kind(opts.kind)] : ITEM_KINDS;
    const [entries, aliases, fitRules] = await Promise.all([
      kinds.includes('entry')
        ? this.repo.list(organizationId, 'entry', status)
        : Promise.resolve([]),
      kinds.includes('alias')
        ? this.repo.list(organizationId, 'alias', status)
        : Promise.resolve([]),
      kinds.includes('fit_rule')
        ? this.repo.list(organizationId, 'fit_rule', status)
        : Promise.resolve([]),
    ]);
    const productIds = [
      ...entries.flatMap((e) => e.substituteProductIds || []),
      ...aliases.map((a) => a.targetProductId).filter(Boolean),
    ] as string[];
    const live = await this.repo.liveProducts(organizationId, productIds);
    const productNames = Object.fromEntries(live.map((p) => [p.id, p.name]));
    const entryNames = Object.fromEntries(
      (kinds.includes('entry') && !status
        ? entries
        : await this.repo.list(organizationId, 'entry')
      ).map((e) => [e.id, e.name]),
    );
    return {
      entries,
      aliases,
      fitRules,
      productNames,
      entryNames,
      canApprove: canApprove(actor),
    };
  }

  async summary(organizationId: string, actor: CatalogKnowledgeActor) {
    this.assertCanRead(actor);
    const rows = await this.repo.counts(organizationId);
    const count = (kind: ItemKind, status: CatalogKnowledgeStatus) =>
      rows.find((r) => r.kind === kind && r.status === status)?.n ?? 0;
    const entries = await this.repo.list(organizationId, 'entry');
    const aliases = await this.repo.list(organizationId, 'alias');
    const known: Record<string, CatalogKnowledgeStatus> = {};
    for (const e of entries) known[e.nameKey] = e.status;
    for (const a of aliases)
      if (!known[a.aliasKey]) known[a.aliasKey] = a.status;
    return {
      drafts:
        count('entry', 'draft') +
        count('alias', 'draft') +
        count('fit_rule', 'draft'),
      approved: {
        entries: count('entry', 'approved'),
        aliases: count('alias', 'approved'),
        fitRules: count('fit_rule', 'approved'),
      },
      draftsByKind: {
        entries: count('entry', 'draft'),
        aliases: count('alias', 'draft'),
        fitRules: count('fit_rule', 'draft'),
      },
      /** name key → standing, so the missing-demand page can mark names already handled. */
      knownNameKeys: known,
    };
  }

  async history(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    kind: string,
    id: string,
  ) {
    this.assertCanRead(actor);
    return this.repo.history(organizationId, this.kind(kind), id);
  }

  async searchProducts(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    q: string,
  ) {
    this.assertCanRead(actor);
    return this.repo.searchProducts(
      organizationId,
      (q || '').trim().slice(0, 80),
    );
  }

  // ---- entries (names not stocked) --------------------------------------------------------------

  private async entryValues(
    organizationId: string,
    input: EntryInput,
    creating: boolean,
  ) {
    const name = text(input.name, 120);
    if (creating && !name) throw new BadRequestException('name is required');
    if (name === null) throw new BadRequestException('name cannot be empty');
    const answerMode = oneOf(
      input.answerMode,
      ANSWER_MODES,
      'answerMode must be do_not_have, do_not_have_offer_substitute or can_source',
    );
    let substituteProductIds: string[] | undefined;
    if (input.substituteProductIds !== undefined) {
      if (!Array.isArray(input.substituteProductIds))
        throw new BadRequestException('substituteProductIds must be a list');
      const ids = [...new Set(input.substituteProductIds.filter(isUuid))];
      if (ids.length > 5)
        throw new BadRequestException('At most 5 substitute products');
      const live = await this.repo.liveProducts(organizationId, ids);
      if (live.length !== ids.length)
        throw new BadRequestException(
          'Every substitute must be a live product of this business',
        );
      substituteProductIds = ids;
    }
    return definedOnly({
      name: name ?? undefined,
      nameKey: name ? nameKeys(name).key : undefined,
      whatItIs: text(input.whatItIs, 600),
      answerMode,
      substituteProductIds,
      substituteDescription: text(input.substituteDescription, 300),
      difference: text(input.difference, 400),
    });
  }

  async createEntry(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    input: EntryInput,
    opts: DraftOptions = {},
  ): Promise<CatalogKnowledgeEntryRow> {
    this.assertCanEdit(actor);
    const values = await this.entryValues(organizationId, input, true);
    if (!values.nameKey) throw new BadRequestException('name is required');
    await this.assertNameFree(organizationId, values.nameKey, null, null);
    const row = await this.repo.insert(
      organizationId,
      'entry',
      {
        ...values,
        status: 'draft',
        source: opts.source ?? (actor.via === 'job' ? 'learned' : 'person'),
        evidence: opts.evidence ?? {},
        createdById: actor.userId,
      },
      { actorId: actor.userId, via: actor.via },
    );
    this.changed(organizationId);
    return row;
  }

  async updateEntry(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    id: string,
    input: EntryInput,
  ) {
    this.assertCanEdit(actor);
    const current = await this.repo.get(organizationId, 'entry', id);
    if (!current) throw new NotFoundException('Entry not found');
    const values = await this.entryValues(organizationId, input, false);
    if (values.nameKey && values.nameKey !== current.nameKey)
      await this.assertNameFree(organizationId, values.nameKey, id, null);
    const patch = this.editPatch(actor, current.status, values);
    const row = await this.repo.update(organizationId, 'entry', id, patch, {
      action: 'update',
      actorId: actor.userId,
      via: actor.via,
    });
    this.changed(organizationId);
    return row;
  }

  // ---- aliases ----------------------------------------------------------------------------------

  private async aliasValues(
    organizationId: string,
    input: AliasInput,
    current: CatalogKnowledgeAliasRow | null,
  ) {
    const alias = text(input.alias, 120);
    if (!current && !alias) throw new BadRequestException('alias is required');
    if (alias === null) throw new BadRequestException('alias cannot be empty');
    const targetKind =
      oneOf(
        input.targetKind,
        TARGET_KINDS,
        'targetKind must be product, variety, category or not_stocked',
      ) ?? current?.targetKind;
    if (!targetKind) throw new BadRequestException('targetKind is required');
    const form = oneOf(
      input.form,
      ALIAS_FORMS,
      'form must be spelling, hinglish, sound_alike, trade_name or other',
    );
    const pick = <K extends keyof AliasInput>(k: K) =>
      input[k] !== undefined ? input[k] : (current as any)?.[k];
    const target = {
      targetProductId: null as string | null,
      targetVarietyKey: null as string | null,
      targetVarietyName: null as string | null,
      targetCategoryId: null as string | null,
      targetEntryId: null as string | null,
    };
    if (targetKind === 'product') {
      const id = pick('targetProductId');
      if (!isUuid(id) || !(await this.repo.productInOrg(organizationId, id)))
        throw new BadRequestException(
          'targetProductId must be a live product of this business',
        );
      target.targetProductId = id;
    } else if (targetKind === 'variety') {
      const name = text(
        pick('targetVarietyName') ?? pick('targetVarietyKey'),
        160,
      );
      const key = normalizeKey(pick('targetVarietyKey') ?? name).replace(
        /\s+/g,
        '',
      );
      if (!key) throw new BadRequestException('targetVarietyKey is required');
      const items = await this.repo.varietyProducts(organizationId, key, 1);
      if (!items.length)
        throw new BadRequestException(
          'No live product of this business has that variety',
        );
      target.targetVarietyKey = key;
      target.targetVarietyName = name ?? key;
    } else if (targetKind === 'category') {
      const id = pick('targetCategoryId');
      if (!isUuid(id) || !(await this.repo.category(organizationId, id)))
        throw new BadRequestException(
          'targetCategoryId must be a category of this business',
        );
      target.targetCategoryId = id;
    } else {
      const id = pick('targetEntryId');
      if (!isUuid(id) || !(await this.repo.get(organizationId, 'entry', id)))
        throw new BadRequestException(
          'targetEntryId must be a not-stocked entry of this business',
        );
      target.targetEntryId = id;
    }
    const keys = alias ? nameKeys(alias) : null;
    return definedOnly({
      alias: alias ?? undefined,
      aliasKey: keys?.key,
      looseKey: keys?.looseKey,
      soundKey: keys?.soundKey,
      targetKind,
      ...target,
      form,
      note: text(input.note, 300),
    });
  }

  async createAlias(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    input: AliasInput,
    opts: DraftOptions = {},
  ): Promise<CatalogKnowledgeAliasRow> {
    this.assertCanEdit(actor);
    const values = await this.aliasValues(organizationId, input, null);
    await this.assertNameFree(organizationId, values.aliasKey!, null, null);
    const row = await this.repo.insert(
      organizationId,
      'alias',
      {
        ...values,
        status: 'draft',
        source: opts.source ?? (actor.via === 'job' ? 'learned' : 'person'),
        evidence: opts.evidence ?? {},
        createdById: actor.userId,
      },
      { actorId: actor.userId, via: actor.via },
    );
    this.changed(organizationId);
    return row;
  }

  async updateAlias(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    id: string,
    input: AliasInput,
  ) {
    this.assertCanEdit(actor);
    const current = await this.repo.get(organizationId, 'alias', id);
    if (!current) throw new NotFoundException('Alias not found');
    const values = await this.aliasValues(organizationId, input, current);
    if (values.aliasKey && values.aliasKey !== current.aliasKey)
      await this.assertNameFree(organizationId, values.aliasKey, null, id);
    const patch = this.editPatch(actor, current.status, values);
    const row = await this.repo.update(organizationId, 'alias', id, patch, {
      action: 'update',
      actorId: actor.userId,
      via: actor.via,
    });
    this.changed(organizationId);
    return row;
  }

  // ---- fit rules --------------------------------------------------------------------------------

  private async fitValues(
    organizationId: string,
    input: FitRuleInput,
    creating: boolean,
  ) {
    const productKind = text(input.productKind, 120);
    const useCase = text(input.useCase, 120);
    if (creating && (!productKind || !useCase))
      throw new BadRequestException('productKind and useCase are required');
    if (productKind === null || useCase === null)
      throw new BadRequestException('productKind and useCase cannot be empty');
    let categoryId: string | null | undefined = undefined;
    if (input.categoryId !== undefined) {
      categoryId = input.categoryId || null;
      if (
        categoryId &&
        (!isUuid(categoryId) ||
          !(await this.repo.category(organizationId, categoryId)))
      )
        throw new BadRequestException(
          'categoryId must be a category of this business',
        );
    }
    return definedOnly({
      productKind: productKind ?? undefined,
      useCase: useCase ?? undefined,
      categoryId,
      verdict: oneOf(
        input.verdict,
        FIT_VERDICTS,
        'verdict must be suits, suits_with_care or not_suited',
      ),
      thicknessNote: text(input.thicknessNote, 120),
      notes: text(input.notes, 600),
    });
  }

  async createFitRule(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    input: FitRuleInput,
    opts: DraftOptions = {},
  ) {
    this.assertCanEdit(actor);
    const values = await this.fitValues(organizationId, input, true);
    const row = await this.repo.insert(
      organizationId,
      'fit_rule',
      {
        ...values,
        status: 'draft',
        source: opts.source ?? (actor.via === 'job' ? 'learned' : 'person'),
        createdById: actor.userId,
      },
      { actorId: actor.userId, via: actor.via },
    );
    this.changed(organizationId);
    return row;
  }

  async updateFitRule(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    id: string,
    input: FitRuleInput,
  ) {
    this.assertCanEdit(actor);
    const current = await this.repo.get(organizationId, 'fit_rule', id);
    if (!current) throw new NotFoundException('Fit rule not found');
    const values = await this.fitValues(organizationId, input, false);
    const patch = this.editPatch(actor, current.status, values);
    const row = await this.repo.update(organizationId, 'fit_rule', id, patch, {
      action: 'update',
      actorId: actor.userId,
      via: actor.via,
    });
    this.changed(organizationId);
    return row;
  }

  // ---- standing ---------------------------------------------------------------------------------

  /**
   * An edit to an approved row by someone who cannot approve sends it back to draft, so nothing
   * the owner did not see reaches the AI. The owner / an admin keeps it approved.
   */
  private editPatch(
    actor: CatalogKnowledgeActor,
    status: CatalogKnowledgeStatus,
    values: Record<string, unknown>,
  ): Record<string, unknown> {
    if (status === 'approved' && !canApprove(actor))
      return {
        ...values,
        status: 'draft',
        approvedById: null,
        approvedAt: null,
      };
    return values;
  }

  async review(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    kind: string,
    id: string,
    decision: string,
  ) {
    this.assertCanApprove(actor);
    const k = this.kind(kind);
    const d = oneOf(
      decision,
      ['approve', 'reject', 'draft'] as const,
      'decision must be approve, reject or draft',
    );
    if (!d) throw new BadRequestException('decision is required');
    const current = await this.repo.get(organizationId, k, id);
    if (!current) throw new NotFoundException('Item not found');
    if (d === 'approve' && k === 'alias') {
      const a = current as CatalogKnowledgeAliasRow;
      if (a.targetKind === 'not_stocked' && a.targetEntryId) {
        const e = await this.repo.get(organizationId, 'entry', a.targetEntryId);
        if (e?.status !== 'approved')
          throw new BadRequestException(
            'Approve the not-stocked entry this alias points to first',
          );
      }
    }
    const status: CatalogKnowledgeStatus =
      d === 'approve' ? 'approved' : d === 'reject' ? 'rejected' : 'draft';
    const row = await this.repo.update(
      organizationId,
      k,
      id,
      {
        status,
        approvedById: status === 'approved' ? actor.userId : null,
        approvedAt: status === 'approved' ? new Date() : null,
      },
      { action: d, actorId: actor.userId, via: actor.via },
    );
    this.changed(organizationId);
    return row;
  }

  async remove(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    kind: string,
    id: string,
  ) {
    const k = this.kind(kind);
    const current = await this.repo.get(organizationId, k, id);
    if (!current) throw new NotFoundException('Item not found');
    // Deleting approved knowledge changes what the AI says: owner / admin only.
    if (current.status === 'approved') this.assertCanApprove(actor);
    else this.assertCanEdit(actor);
    await this.repo.remove(organizationId, k, id, {
      actorId: actor.userId,
      via: actor.via,
    });
    this.changed(organizationId);
    return { deleted: true, kind: k, id };
  }

  /** One meaning per name: an entry name and an alias may not share a key. */
  private async assertNameFree(
    organizationId: string,
    key: string,
    exceptEntryId: string | null,
    exceptAliasId: string | null,
  ) {
    const [entries, aliases] = await Promise.all([
      this.repo.list(organizationId, 'entry'),
      this.repo.list(organizationId, 'alias'),
    ]);
    const e = entries.find((x) => x.nameKey === key && x.id !== exceptEntryId);
    if (e)
      throw new ConflictException('This name is already a not-stocked entry');
    const a = aliases.find((x) => x.aliasKey === key && x.id !== exceptAliasId);
    if (a) throw new ConflictException('This name is already an alias');
  }
}
