import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  hasEffectivePermission,
  Permission,
} from '../../core/auth/rbac/permissions.js';
import { CatalogIndexService } from '../products/discovery-v2/catalog-index.service.js';
import { assertCanChangeDiscoveryV2 } from '../products/discovery-v2/discovery-v2.controller.js';
import { DiscoveryV2Service } from '../products/discovery-v2/discovery-v2.service.js';
import { testInput } from '../products/discovery-v2/discovery-v2-test.util.js';
import { DEFAULT_DISCOVERY_V2_SETTINGS } from '../products/discovery-v2/discovery-v2-settings.util.js';
import { MCP_DISCOVERY_V2_TOOLS } from './mcp-discovery-v2.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_DISCOVERY_V2_TOOLS.map((t) => t.name));

/** Product search engine v2 over MCP: the same service and permission rules as the web settings. */
@Injectable()
export class McpDiscoveryV2Executor {
  constructor(
    private readonly engine: DiscoveryV2Service,
    private readonly index: CatalogIndexService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private assertRead(actor: McpActor, p: Permission) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, p))
      throw new ForbiddenException('You do not have permission to do this.');
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    switch (name) {
      case 'get_product_search_v2_settings':
        this.assertRead(actor, Permission.READ_PRODUCTS);
        return this.engine.getSettings(org);
      case 'update_product_search_v2_settings': {
        assertCanChangeDiscoveryV2(actor.role, actor.grantedPermissions);
        const patch: Record<string, unknown> = {};
        for (const k of Object.keys(DEFAULT_DISCOVERY_V2_SETTINGS))
          if (args[k] !== undefined) patch[k] = args[k];
        const before = await this.engine.getSettings(org);
        const after = await this.engine.updateSettings(org, patch);
        this.index.invalidate(org);
        return { before, after };
      }
      case 'test_product_search_v2': {
        this.assertRead(actor, Permission.READ_PRODUCTS);
        return this.engine.search(testInput(org, args));
      }
      case 'get_product_catalog_index': {
        this.assertRead(actor, Permission.READ_PRODUCTS);
        const r = await this.index.getForPrompt(org, { force: true });
        return args.includeText === true ? r : { ...r, text: undefined };
      }
    }
    return null;
  }
}
