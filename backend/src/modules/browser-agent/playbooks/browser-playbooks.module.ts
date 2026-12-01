import { Module } from '@nestjs/common';
import { McpModule } from '../../mcp/mcp.module.js';
import { BrowserPlaybooksController } from './playbooks.controller.js';
import { PlaybookRunsService } from './playbook-runs.service.js';
import { BROWSER_PLAYBOOK_RUNS } from '../../mcp/mcp-playbooks.executor.js';

/**
 * Setup helpers (browser-extension Phase 3). HoldsService / RunEngineService come from the global
 * AI Employees v2 module; the MCP executor reaches PlaybookRunsService through ModuleRef, so McpModule
 * does not import this module (no cycle).
 */
@Module({
  imports: [McpModule],
  controllers: [BrowserPlaybooksController],
  providers: [
    PlaybookRunsService,
    { provide: BROWSER_PLAYBOOK_RUNS, useExisting: PlaybookRunsService },
  ],
  exports: [PlaybookRunsService, BROWSER_PLAYBOOK_RUNS],
})
export class BrowserPlaybooksModule {}
