import { Module } from '@nestjs/common';
import { McpModule } from '../mcp/mcp.module.js';
import { PlatformControlController } from './platform-control.controller.js';

/**
 * Super Admin → Platform Control (docs/superadmin/control-map.md). The services live in McpModule
 * (templates are applied through the MCP executor); this module adds the web API.
 */
@Module({
  imports: [McpModule],
  controllers: [PlatformControlController],
})
export class PlatformControlModule {}
