import { Injectable } from '@nestjs/common';
import { PlatformMediaLibraryService } from '../platform-media-library/platform-media-library.service.js';
import { MCP_MEDIA_LIBRARY_TOOLS } from './mcp-media-library.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_MEDIA_LIBRARY_TOOLS.map((t) => t.name));

/**
 * The platform media library over MCP: same service as Super Admin → Media library. Called by
 * McpPlatformExecutor after its Super Admin check.
 */
@Injectable()
export class McpMediaLibraryExecutor {
  constructor(private readonly library: PlatformMediaLibraryService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    switch (name) {
      case 'list_media_library':
        return this.library.list({
          status: typeof args.status === 'string' ? args.status : undefined,
          q: typeof args.q === 'string' ? args.q : undefined,
          limit: Number(args.limit),
          offset: Number(args.offset),
        });
      case 'get_media_library_stats':
        return this.library.stats();
      case 'update_media_library_item':
        return this.library.setStatus(String(args.itemId ?? ''), args.status);
      case 'update_media_library_settings':
        return this.library.saveSettings(
          {
            ...(typeof args.saveEnabled === 'boolean' ? { saveEnabled: args.saveEnabled } : {}),
            ...(typeof args.reuseEnabled === 'boolean' ? { reuseEnabled: args.reuseEnabled } : {}),
            ...(args.threshold !== undefined ? { threshold: Number(args.threshold) } : {}),
          },
          actor.userId ?? null,
        );
      default:
        throw new Error(`Unknown media library tool ${name}`);
    }
  }
}
