import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { previewFromPolicy } from '../policy/negotiation-preview.util.js';
import { policyPromptSummary } from '../policy/policy-resolve.util.js';
import { isPolicyKind } from '../policy/policy-values.util.js';
import {
  assertCanReadPolicies,
  PolicyService,
  type PolicyActor,
} from '../policy/policy.service.js';
import { MCP_POLICY_TOOLS } from './mcp-policy.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_POLICY_TOOLS.map((t) => t.name));
const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
const numOrNull = (v: unknown) =>
  v === null
    ? null
    : typeof v === 'number'
      ? v
      : typeof v === 'string' && v.trim()
        ? Number(v)
        : undefined;
const numList = (v: unknown) =>
  Array.isArray(v) ? v.map((x) => Number(x)) : undefined;
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);

/**
 * Sales limits over MCP: the same PolicyService as the REST API (policy.controller.ts). Reached through
 * ModuleRef (strict: false), so McpModule does not import PolicyModule.
 */
@Injectable()
export class McpPolicyExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get store(): PolicyService {
    return this.moduleRef.get(PolicyService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private actor(a: McpActor): PolicyActor {
    return {
      organizationId: a.organizationId,
      userId: a.userId ?? null,
      role: a.role,
      via: 'mcp',
    };
  }

  private scope(args: Record<string, unknown>) {
    const s = definedOnly({
      productId: str(args.productId),
      productFamily: str(args.productFamily),
      customerType: str(args.customerType),
    });
    return Object.keys(s).length ? s : null;
  }

  private negotiationFields(args: Record<string, unknown>) {
    return definedOnly({
      discountLimitPercent:
        typeof args.discountLimitPercent === 'number'
          ? args.discountLimitPercent
          : undefined,
      floorMinPrice: numOrNull(args.floorMinPrice),
      floorMaxPercentBelowList: numOrNull(args.floorMaxPercentBelowList),
      floorUnit: args.floorUnit === null ? null : str(args.floorUnit),
      steps: numList(args.steps),
      fullLimitNeedsTrade: bool(args.fullLimitNeedsTrade),
      pushesPastLimit:
        typeof args.pushesPastLimit === 'number'
          ? args.pushesPastLimit
          : undefined,
      belowFloorAsk: bool(args.belowFloorAsk),
    });
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    switch (name) {
      case 'get_sales_limits': {
        assertCanReadPolicies(actor.role);
        const [policies, effective] = await Promise.all([
          this.store.list(org, actor.role),
          this.store.effective(org, this.scope(args)),
        ]);
        return {
          effective: effective.values,
          sources: effective.sources,
          scope: effective.scope,
          promptSummary: policyPromptSummary(effective),
          policies,
        };
      }
      case 'update_sales_limits': {
        const saved = await this.store.saveNegotiation(
          this.actor(actor),
          { ...this.negotiationFields(args), note: str(args.note) ?? null },
          this.scope(args),
        );
        const effective = await this.store.effective(org, this.scope(args));
        return {
          saved,
          effective: effective.values,
          sources: effective.sources,
        };
      }
      case 'set_sales_policy': {
        if (!isPolicyKind(args.kind))
          throw new BadRequestException('Unknown policy kind');
        if (!args.value || typeof args.value !== 'object')
          throw new BadRequestException('value is required');
        return this.store.set(
          this.actor(actor),
          args.kind,
          args.value,
          this.scope(args),
          str(args.note) ?? null,
        );
      }
      case 'switch_off_sales_policy': {
        const id = str(args.policyId);
        if (!id) throw new BadRequestException('policyId is required');
        return this.store.deactivate(this.actor(actor), id);
      }
      case 'get_sales_policy_history': {
        const id = str(args.policyId);
        if (!id) throw new BadRequestException('policyId is required');
        return this.store.history(
          org,
          actor.role,
          id,
          typeof args.limit === 'number' ? args.limit : 50,
        );
      }
      case 'explain_sales_limit':
        return this.store.explain(org, actor.role, {
          productId: str(args.productId) ?? null,
          productFamily: str(args.productFamily) ?? null,
          customerType: str(args.customerType) ?? null,
        });
      case 'preview_negotiation': {
        assertCanReadPolicies(actor.role);
        const listPrice = Number(args.listPrice);
        if (!(listPrice > 0))
          throw new BadRequestException('listPrice must be more than 0');
        const eff = await this.store.effective(org);
        return previewFromPolicy(eff.values, {
          ...this.negotiationFields(args),
          listPrice,
          asksPercent: numList(args.asksPercent),
          tradeOffered: args.tradeOffered === true,
        });
      }
      case 'import_sales_limits':
        return this.store.importLegacy(this.actor(actor));
      default:
        throw new BadRequestException('Unknown sales limits tool');
    }
  }
}
