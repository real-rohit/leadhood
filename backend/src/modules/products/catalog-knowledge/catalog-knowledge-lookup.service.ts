import { Injectable } from '@nestjs/common';
import type {
  CatalogAliasTargetKind,
  CatalogKnowledgeAliasRow,
  CatalogKnowledgeEntryRow,
} from '../../../core/database/schema/catalog_knowledge.js';
import { CatalogKnowledgeRepository } from './catalog-knowledge.repository.js';
import { CatalogKnowledgeService } from './catalog-knowledge.service.js';
import {
  findInPhrase,
  nameKeys,
  type MatchCandidate,
  type MatchLevel,
} from './catalog-knowledge-match.util.js';
import {
  buildNotStockedReplyParts,
  previewNotStockedReply,
  type NotStockedReplyParts,
  type SubstituteProduct,
} from './catalog-knowledge-reply.util.js';

type Ref =
  | { type: 'entry'; entry: CatalogKnowledgeEntryRow }
  | { type: 'alias'; alias: CatalogKnowledgeAliasRow };

interface OrgIndex {
  at: number;
  entries: Map<string, CatalogKnowledgeEntryRow>;
  candidates: MatchCandidate<Ref>[];
}

export interface NotStockedHit {
  entryId: string;
  name: string;
  matchedText: string;
  level: MatchLevel;
  /** Matched the entry's own name, or one of its aliases. */
  matchedBy: 'name' | 'alias';
  alias: string | null;
  standing: CatalogKnowledgeEntryRow['status'];
  parts: NotStockedReplyParts;
}

export interface AliasHit {
  aliasId: string;
  alias: string;
  matchedText: string;
  level: MatchLevel;
  standing: CatalogKnowledgeAliasRow['status'];
  targetKind: Exclude<CatalogAliasTargetKind, 'not_stocked'>;
  /** What the customer's word means in this catalog. */
  means: {
    label: string;
    productIds: string[];
    products: SubstituteProduct[];
    varietyKey: string | null;
    categoryId: string | null;
  };
}

export interface CatalogKnowledgeLookupResult {
  phrase: string;
  /** not_stocked wins over alias: the honest answer comes first. */
  kind: 'not_stocked' | 'alias' | 'none';
  notStocked: NotStockedHit[];
  aliases: AliasHit[];
  /** The "we do not have X" sentences as one text, for previews; null when nothing is not stocked. */
  preview: string | null;
  /** True only for the owner's preview with drafts; the AI path never sets it. */
  includesDrafts: boolean;
}

const CACHE_MS = 60_000;
const MAX_PHRASE = 600;

/**
 * Lookup for other packages (discovery engine v2, brain v3): given a customer's words, return a
 * known not-stocked name with the honest sentence parts, an alias resolution, or nothing.
 * Deterministic: exact, normalised and sound-alike matching only, no vectors. Only approved rows are
 * in the index the AI path uses; drafts and rejected rows can never reach it.
 */
@Injectable()
export class CatalogKnowledgeLookupService {
  private readonly cache = new Map<string, OrgIndex>();

  constructor(
    private readonly repo: CatalogKnowledgeRepository,
    service: CatalogKnowledgeService,
  ) {
    service.setChangeListener((org) => this.cache.delete(org));
  }

  /** Drop an org's cached index (after a write in another process, or in tests). */
  invalidate(organizationId: string) {
    this.cache.delete(organizationId);
  }

  private buildIndex(
    entries: CatalogKnowledgeEntryRow[],
    aliases: CatalogKnowledgeAliasRow[],
  ): OrgIndex {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const candidates: MatchCandidate<Ref>[] = [];
    for (const entry of entries)
      candidates.push({
        ...nameKeys(entry.name),
        ref: { type: 'entry', entry },
      });
    for (const alias of aliases) {
      // An alias to a not-stocked name counts only while that entry is in the same index.
      if (
        alias.targetKind === 'not_stocked' &&
        !byId.has(alias.targetEntryId ?? '')
      )
        continue;
      candidates.push({
        key: alias.aliasKey,
        looseKey: alias.looseKey,
        soundKey: alias.soundKey,
        ref: { type: 'alias', alias },
      });
    }
    return { at: Date.now(), entries: byId, candidates };
  }

  private async index(
    organizationId: string,
    includeDrafts: boolean,
  ): Promise<OrgIndex> {
    if (includeDrafts) {
      const { entries, aliases } = await this.repo.previewIndex(organizationId);
      return this.buildIndex(entries, aliases);
    }
    const hit = this.cache.get(organizationId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit;
    const { entries, aliases } = await this.repo.approvedIndex(organizationId);
    // Second wall: whatever the query returned, only approved rows enter the AI index.
    const index = this.buildIndex(
      entries.filter((e) => e.status === 'approved'),
      aliases.filter((a) => a.status === 'approved'),
    );
    this.cache.set(organizationId, index);
    return index;
  }

  /**
   * The AI path. `includeDrafts` is for the owner's "test a phrase" preview only (labelled in the
   * result); callers that build a customer reply must leave it off.
   */
  async lookup(
    organizationId: string,
    phrase: string,
    opts: { includeDrafts?: boolean } = {},
  ): Promise<CatalogKnowledgeLookupResult> {
    const text = String(phrase ?? '').slice(0, MAX_PHRASE);
    const includeDrafts = !!opts.includeDrafts;
    const empty: CatalogKnowledgeLookupResult = {
      phrase: text,
      kind: 'none',
      notStocked: [],
      aliases: [],
      preview: null,
      includesDrafts: includeDrafts,
    };
    if (!text.trim()) return empty;
    const index = await this.index(organizationId, includeDrafts);
    if (!index.candidates.length) return empty;
    const matches = findInPhrase(text, index.candidates);
    if (!matches.length) return empty;

    const notStocked: NotStockedHit[] = [];
    const aliases: AliasHit[] = [];
    const seenEntries = new Set<string>();
    const seenAliases = new Set<string>();

    for (const m of matches) {
      const ref = m.ref;
      if (ref.type === 'entry' || ref.alias.targetKind === 'not_stocked') {
        const entry =
          ref.type === 'entry'
            ? ref.entry
            : index.entries.get(ref.alias.targetEntryId as string);
        if (!entry || seenEntries.has(entry.id)) continue;
        seenEntries.add(entry.id);
        const live = await this.repo.liveProducts(
          organizationId,
          entry.substituteProductIds || [],
        );
        // Keep the order the owner picked.
        const order = entry.substituteProductIds || [];
        live.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        notStocked.push({
          entryId: entry.id,
          name: entry.name,
          matchedText: m.matchedText,
          level: m.level,
          matchedBy: ref.type === 'entry' ? 'name' : 'alias',
          alias: ref.type === 'alias' ? ref.alias.alias : null,
          standing: entry.status,
          parts: buildNotStockedReplyParts(
            entry,
            live.map((p) => ({ id: p.id, name: p.name })),
          ),
        });
        continue;
      }
      const alias = ref.alias;
      if (seenAliases.has(alias.id)) continue;
      seenAliases.add(alias.id);
      const resolved = await this.resolveAlias(organizationId, alias);
      if (!resolved) continue; // target gone (product deleted, variety sold out, category removed)
      aliases.push({
        aliasId: alias.id,
        alias: alias.alias,
        matchedText: m.matchedText,
        level: m.level,
        standing: alias.status,
        targetKind: alias.targetKind as AliasHit['targetKind'],
        means: resolved,
      });
    }

    const kind = notStocked.length
      ? 'not_stocked'
      : aliases.length
        ? 'alias'
        : 'none';
    return {
      phrase: text,
      kind,
      notStocked,
      aliases,
      preview: notStocked.length
        ? notStocked.map((n) => previewNotStockedReply(n.parts)).join(' ')
        : null,
      includesDrafts: includeDrafts,
    };
  }

  /** Approved fit rules (which product kinds suit which use), for the reply brain's context. */
  async fitRules(organizationId: string) {
    const rows = await this.repo.list(organizationId, 'fit_rule', 'approved');
    return rows
      .filter((r) => r.status === 'approved')
      .map((r) => ({
        id: r.id,
        productKind: r.productKind,
        categoryId: r.categoryId,
        useCase: r.useCase,
        verdict: r.verdict,
        thicknessNote: r.thicknessNote,
        notes: r.notes,
      }));
  }

  private async resolveAlias(
    organizationId: string,
    alias: CatalogKnowledgeAliasRow,
  ): Promise<AliasHit['means'] | null> {
    if (alias.targetKind === 'product' && alias.targetProductId) {
      const [p] = await this.repo.liveProducts(organizationId, [
        alias.targetProductId,
      ]);
      if (!p) return null;
      return {
        label: p.name,
        productIds: [p.id],
        products: [{ id: p.id, name: p.name }],
        varietyKey: p.varietyKey,
        categoryId: null,
      };
    }
    if (alias.targetKind === 'variety' && alias.targetVarietyKey) {
      const items = await this.repo.varietyProducts(
        organizationId,
        alias.targetVarietyKey,
      );
      if (!items.length) return null;
      return {
        label: alias.targetVarietyName || alias.targetVarietyKey,
        productIds: items.map((p) => p.id),
        products: items.map((p) => ({ id: p.id, name: p.name })),
        varietyKey: alias.targetVarietyKey,
        categoryId: null,
      };
    }
    if (alias.targetKind === 'category' && alias.targetCategoryId) {
      const c = await this.repo.category(
        organizationId,
        alias.targetCategoryId,
      );
      if (!c) return null;
      return {
        label: c.name,
        productIds: [],
        products: [],
        varietyKey: null,
        categoryId: c.id,
      };
    }
    return null;
  }
}
