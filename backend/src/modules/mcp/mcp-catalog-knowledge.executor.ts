import { BadRequestException, Injectable } from '@nestjs/common';
import { CatalogKnowledgeLookupService } from '../products/catalog-knowledge/catalog-knowledge-lookup.service.js';
import { CatalogKnowledgeRefreshService } from '../products/catalog-knowledge/catalog-knowledge-refresh.service.js';
import {
  CatalogKnowledgeService,
  type CatalogKnowledgeActor,
} from '../products/catalog-knowledge/catalog-knowledge.service.js';
import { MCP_CATALOG_KNOWLEDGE_TOOLS } from './mcp-catalog-knowledge.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CATALOG_KNOWLEDGE_TOOLS.map((t) => t.name));
const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
/** A field the caller sent: string (trimmed, '' → null), explicit null, or undefined (not sent). */
const opt = (v: unknown): string | null | undefined =>
  v === undefined ? undefined : typeof v === 'string' ? v.trim() || null : null;

function pickDefined(o: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  );
}

/** Catalog knowledge over MCP: the same CatalogKnowledgeService and permission rules as the web page. */
@Injectable()
export class McpCatalogKnowledgeExecutor {
  constructor(
    private readonly knowledge: CatalogKnowledgeService,
    private readonly lookup: CatalogKnowledgeLookupService,
    private readonly refresh: CatalogKnowledgeRefreshService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private actor(a: McpActor): CatalogKnowledgeActor {
    return {
      userId: a.userId || null,
      role: a.role,
      grantedPermissions: a.grantedPermissions,
      via: 'mcp',
    };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const who = this.actor(actor);
    const id = str(args.id);
    switch (name) {
      case 'get_catalog_knowledge': {
        const [list, summary] = await Promise.all([
          this.knowledge.list(org, who, {
            kind: str(args.kind),
            status: str(args.status),
          }),
          this.knowledge.summary(org, who),
        ]);
        const counts = {
          drafts: summary.drafts,
          approved: summary.approved,
          draftsByKind: summary.draftsByKind,
        };
        return { ...list, counts };
      }
      case 'test_catalog_knowledge_phrase': {
        this.knowledge.assertCanRead(who);
        const phrase = str(args.phrase);
        if (!phrase) throw new BadRequestException('phrase is required');
        return this.lookup.lookup(org, phrase, {
          includeDrafts: args.includeDrafts === true,
        });
      }
      case 'save_catalog_knowledge_entry': {
        const input = pickDefined({
          name: opt(args.name) ?? (args.name === undefined ? undefined : ''),
          whatItIs: opt(args.whatItIs),
          answerMode: str(args.answerMode),
          substituteProductIds: Array.isArray(args.substituteProductIds)
            ? args.substituteProductIds.filter(
                (x): x is string => typeof x === 'string',
              )
            : undefined,
          substituteDescription: opt(args.substituteDescription),
          difference: opt(args.difference),
        });
        return id
          ? this.knowledge.updateEntry(org, who, id, input)
          : this.knowledge.createEntry(org, who, input);
      }
      case 'save_catalog_alias': {
        const input = pickDefined({
          alias: opt(args.alias) ?? (args.alias === undefined ? undefined : ''),
          targetKind: str(args.targetKind),
          targetProductId: opt(args.targetProductId),
          targetVarietyKey: opt(args.targetVarietyKey),
          targetVarietyName: opt(args.targetVarietyName),
          targetCategoryId: opt(args.targetCategoryId),
          targetEntryId: opt(args.targetEntryId),
          form: str(args.form),
          note: opt(args.note),
        });
        return id
          ? this.knowledge.updateAlias(org, who, id, input)
          : this.knowledge.createAlias(org, who, input);
      }
      case 'save_catalog_fit_rule': {
        const input = pickDefined({
          productKind: opt(args.productKind),
          categoryId: opt(args.categoryId),
          useCase: opt(args.useCase),
          verdict: str(args.verdict),
          thicknessNote: opt(args.thicknessNote),
          notes: opt(args.notes),
        });
        return id
          ? this.knowledge.updateFitRule(org, who, id, input)
          : this.knowledge.createFitRule(org, who, input);
      }
      case 'review_catalog_knowledge': {
        if (!id) throw new BadRequestException('id is required');
        this.knowledge.assertCanApprove(who);
        requireConfirm(args, name);
        return this.knowledge.review(
          org,
          who,
          str(args.kind) ?? '',
          id,
          str(args.decision) ?? '',
        );
      }
      case 'delete_catalog_knowledge_item': {
        if (!id) throw new BadRequestException('id is required');
        requireConfirm(args, name);
        return this.knowledge.remove(org, who, str(args.kind) ?? '', id);
      }
      case 'draft_catalog_knowledge_from_misses':
        return this.refresh.draftFromMisses(org, who, {
          days: typeof args.days === 'number' ? args.days : undefined,
        });
    }
    throw new BadRequestException('Unknown tool');
  }
}
