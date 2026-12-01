import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { SitePixelService } from '../sites/pixel/site-pixel.service.js';
import { MCP_SITE_PIXEL_TOOLS } from './mcp-site-pixel.tools.js';
import { requirePersonDecision, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_SITE_PIXEL_TOOLS.map((t) => t.name));

/**
 * Meta pixel on hosted pages over MCP (package M5): the same SitePixelService as the REST API,
 * found via ModuleRef (strict: false) so McpModule does not import SitePixelModule. Roles are
 * checked inside the service (shared with REST).
 */
@Injectable()
export class McpSitePixelExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get pixel(): SitePixelService {
    return this.moduleRef.get(SitePixelService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const a = { organizationId: actor.organizationId, userId: actor.userId ?? null, role: actor.role };
    switch (name) {
      case 'get_site_pixel_settings':
        return this.pixel.getSettings(a);
      case 'update_site_pixel_settings': {
        // Consent and a business's legal choice: a person decides, never an AI employee.
        requirePersonDecision(name);
        const { enabled, datasetId, consentMode, confirmNoAsk, pageKinds, bannerLanguage, serverCopy } = args;
        return this.pixel.updateSettings(a, { enabled, datasetId, consentMode, confirmNoAsk, pageKinds, bannerLanguage, serverCopy });
      }
      case 'get_site_pixel_health':
        return this.pixel.health(a, typeof args.hours === 'number' ? args.hours : 24);
      case 'check_site_pixel_pages':
        return this.pixel.checkPages(a);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
