import { BadRequestException, Injectable } from '@nestjs/common';
import { TruthCardExtractionService } from '../products/truth-card/truth-card-extraction.service.js';
import { TruthCardService } from '../products/truth-card/truth-card.service.js';
import type { TruthActor } from '../products/truth-card/truth-card.types.js';
import { MCP_TRUTH_CARD_TOOLS } from './mcp-truth-card.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_TRUTH_CARD_TOOLS.map((t) => t.name));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
const objOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : undefined);

/** Truth cards over MCP: the same services and owner / admin rules as the web pages. */
@Injectable()
export class McpTruthCardExecutor {
  constructor(
    private readonly cards: TruthCardService,
    private readonly runs: TruthCardExtractionService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private actor(a: McpActor): TruthActor {
    return { userId: a.userId || null, role: a.role, via: 'mcp' };
  }

  private scope(args: Record<string, unknown>) {
    return {
      productIds: strs(args.productIds),
      categoryId: str(args.categoryId),
      onlyMissing: bool(args.onlyMissing),
      feedOnly: bool(args.feedOnly),
      limit: num(args.limit),
    };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const who = this.actor(actor);
    const need = (k: string) => {
      const v = str(args[k]);
      if (!v) throw new BadRequestException('A required field is missing (see the tool description).');
      return v;
    };
    switch (name) {
      case 'get_truth_card_overview':
        return this.cards.overview(org, who);
      case 'get_product_truth_card':
        return this.cards.getCard(org, need('productId'), who);
      case 'get_truth_card_index':
        return this.cards.getIndex(org);
      case 'filter_products_by_truth_card':
        return this.cards.filterProducts(org, {
          facets: objOf(args.facets),
          priceMax: num(args.priceMax),
          priceMin: num(args.priceMin),
          includePriceOnRequest: bool(args.includePriceOnRequest),
          inStock: bool(args.inStock),
          measures: objOf(args.measures),
          categoryId: str(args.categoryId),
          limit: num(args.limit),
        });
      case 'set_product_truth_value': {
        const r = await this.cards.setValue(org, who, need('productId'), need('key'), args.value, str(args.note));
        return { confirmed: r.confirmed, suggested: r.suggested, card: r.card };
      }
      case 'confirm_product_truth_values': {
        const items = Array.isArray(args.items) ? (args.items as any[]) : [];
        return this.cards.confirm(
          org,
          who,
          items.map((i) => ({ productId: String(i?.productId || ''), key: String(i?.key || ''), useSuggestion: i?.useSuggestion === true })),
        );
      }
      case 'get_truth_card_review_queue':
        return this.cards.reviewQueue(org, { reason: str(args.reason), key: str(args.key), limit: num(args.limit), offset: num(args.offset) });
      case 'bulk_confirm_truth_values':
        return this.cards.bulkConfirm(org, who, { minConfidence: num(args.minConfidence), productIds: strs(args.productIds), keys: strs(args.keys) });
      case 'dismiss_truth_review':
        return this.cards.dismissReview(org, who, need('productId'), need('key'));
      case 'estimate_truth_card_extraction':
        return this.runs.estimate(org, this.scope(args));
      case 'start_truth_card_extraction':
        if (args.dryRun !== true) requireConfirm(args, name);
        return this.runs.start(org, who, { ...this.scope(args), dryRun: args.dryRun === true, budgetUsd: num(args.budgetUsd) });
      case 'get_truth_card_extraction': {
        const id = str(args.id);
        return id ? this.runs.get(org, id) : { runs: await this.runs.list(org) };
      }
      case 'control_truth_card_extraction': {
        const id = need('id');
        const action = need('action');
        if (action === 'pause') return this.runs.pause(org, who, id);
        if (action === 'resume') return this.runs.resume(org, who, id);
        if (action === 'cancel') return this.runs.cancel(org, who, id);
        throw new BadRequestException('action must be pause, resume or cancel');
      }
      case 'update_truth_card_settings':
        return this.cards.updateSettings(org, who, {
          enabled: bool(args.enabled),
          extractionModel: typeof args.extractionModel === 'string' ? args.extractionModel : undefined,
          maxPhotosPerLot: num(args.maxPhotosPerLot),
          reviewBelow: num(args.reviewBelow),
          useInSearchText: bool(args.useInSearchText),
          defaultBudgetUsd: num(args.defaultBudgetUsd),
        });
      case 'update_truth_card_attributes': {
        const preset = str(args.preset);
        if (preset) return this.cards.installPreset(org, who, preset);
        return this.cards.updateDef(org, who, need('id'), {
          label: str(args.label),
          allowedValues: strs(args.allowedValues),
          synonyms: objOf(args.synonyms) as Record<string, string> | undefined,
          unit: typeof args.unit === 'string' ? args.unit : undefined,
          visionHint: typeof args.visionHint === 'string' ? args.visionHint : undefined,
          useAsFilter: bool(args.useAsFilter),
          useInSearchText: bool(args.useInSearchText),
          useInIndex: bool(args.useInIndex),
          isActive: bool(args.isActive),
        });
      }
    }
    throw new BadRequestException('Unknown tool');
  }
}
