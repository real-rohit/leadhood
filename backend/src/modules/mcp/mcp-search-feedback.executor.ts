import { BadRequestException, Injectable } from '@nestjs/common';
import {
  DiscoveryFeedbackService,
  type FeedbackActor,
} from '../products/discovery-v2/feedback/discovery-feedback.service.js';
import { MCP_SEARCH_FEEDBACK_TOOLS } from './mcp-search-feedback.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SEARCH_FEEDBACK_TOOLS.map((t) => t.name));
const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
const ids = (v: unknown) =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string')
    : undefined;

/** Teach product search over MCP: the same DiscoveryFeedbackService and permission rules as the app. */
@Injectable()
export class McpSearchFeedbackExecutor {
  constructor(private readonly feedback: DiscoveryFeedbackService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private actor(a: McpActor): FeedbackActor {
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
    switch (name) {
      case 'get_product_search_feedback': {
        const c = str(args.conversationId);
        if (!c) throw new BadRequestException('conversationId is required');
        return this.feedback.suggestions(org, who, c);
      }
      case 'give_product_search_feedback': {
        const fix =
          args.attributeFix && typeof args.attributeFix === 'object'
            ? (args.attributeFix as any)
            : null;
        return this.feedback.give(org, who, {
          searchId: str(args.searchId),
          verdict: str(args.verdict) ?? '',
          correctProductId: str(args.correctProductId) ?? null,
          wrongProductIds: ids(args.wrongProductIds),
          note: str(args.note) ?? null,
          attributeFix: fix
            ? {
                productId: str(fix.productId),
                key: str(fix.key),
                value: fix.value,
              }
            : null,
        });
      }
      case 'undo_product_search_feedback': {
        const id = str(args.feedbackId);
        if (!id) throw new BadRequestException('feedbackId is required');
        return this.feedback.undo(org, who, id);
      }
      case 'list_product_search_corrections':
        return this.feedback.listProposals(org, who, {
          status: str(args.status),
          kind: str(args.kind),
          origin: str(args.origin),
          limit: Number(args.limit) || undefined,
          offset: Number(args.offset) || undefined,
        });
      case 'decide_product_search_correction': {
        requireConfirm(args, 'Decide search corrections');
        const decision = str(args.decision) ?? '';
        const many = ids(args.ids);
        if (many?.length)
          return this.feedback.decideMany(org, who, many, decision);
        const id = str(args.id);
        if (!id) throw new BadRequestException('id or ids is required');
        const edit =
          args.edit && typeof args.edit === 'object'
            ? (args.edit as any)
            : null;
        return this.feedback.decide(org, who, id, {
          decision,
          note: str(args.note) ?? null,
          edit,
        });
      }
      case 'teach_product_search':
        return this.feedback.teach(org, who, {
          mode: str(args.mode) ?? '',
          request: str(args.request) ?? '',
          productIds: ids(args.productIds) ?? [],
          note: str(args.note) ?? null,
        });
      case 'get_product_search_learning':
        return this.feedback.summary(org, who, Number(args.days) || 7);
      case 'get_product_search_feedback_settings':
        return this.feedback.getSettings(org, who);
      case 'update_product_search_feedback_settings': {
        requireConfirm(args, 'Change search teaching settings');
        const patch = { ...args };
        delete patch.confirm;
        return this.feedback.updateSettings(org, who, patch);
      }
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
