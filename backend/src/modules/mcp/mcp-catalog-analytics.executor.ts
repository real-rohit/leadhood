import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { CatalogAnalyticsService } from '../products/catalog-analytics.service.js';
import { MCP_CATALOG_ANALYTICS_TOOLS } from './mcp-catalog-analytics.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CATALOG_ANALYTICS_TOOLS.map((t) => t.name));
/** Org-wide numbers show other agents' leads: managers and owners only, like the web screens. */
const MANAGER_ONLY = new Set(['get_catalog_analytics', 'get_product_interest', 'get_catalog_overview']);

/** Catalogue analytics over MCP — same service and permissions as the web app. */
@Injectable()
export class McpCatalogAnalyticsExecutor {
  constructor(private readonly catalogAnalytics: CatalogAnalyticsService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (MANAGER_ONLY.has(name) && !hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_PRODUCTS)) {
      throw new ForbiddenException('Your role cannot see catalogue analytics.');
    }
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined;
    const need = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };
    const days = typeof args.days === 'number' ? args.days : undefined;

    switch (name) {
      case 'get_catalog_analytics':
        return this.catalogAnalytics.catalogAnalytics(org, need('catalogId'), { days });
      case 'get_lead_catalog_views': {
        const leadId = need('leadId');
        await this.catalogAnalytics.assertLeadAccess(org, leadId, { userId: actor.userId, role: actor.role });
        return this.catalogAnalytics.leadCatalogViews(org, leadId);
      }
      case 'create_catalog_share_link': {
        const conversationId = str('conversationId');
        const leadId = str('leadId');
        if (!conversationId && !leadId) {
          throw new BadRequestException('Give conversationId or leadId so opens can be tied to a lead');
        }
        return this.catalogAnalytics.createShareLink(org, { userId: actor.userId, role: actor.role }, need('catalogId'), {
          conversationId,
          leadId,
          source: 'mcp',
        });
      }
      case 'get_product_interest':
        // One product: score, rank, trend, per-catalogue split and the leads who looked most.
        if (str('productId')) return this.catalogAnalytics.productCatalogInterest(org, str('productId')!, { days });
        return this.catalogAnalytics.productInterest(org, { days, catalogId: str('catalogId'), sort: str('sort') });
      case 'get_catalog_overview':
        return this.catalogAnalytics.overview(org, {
          days,
          catalogId: str('catalogId'),
          senderId: str('senderId'),
          trackedOnly: args.trackedOnly === true,
        });
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
