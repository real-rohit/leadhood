import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MemoryService, type MemoryViewer } from '../memory/memory.service.js';
import { MCP_MEMORY_TOOLS } from './mcp-memory.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_MEMORY_TOOLS.map((t) => t.name));

/**
 * Agent memory v2 over MCP: every tool goes through MemoryService, the same permission rules as the
 * REST API (memory.controller.ts). MemoryService comes through ModuleRef (strict: false), so
 * McpModule does not import MemoryModule.
 */
@Injectable()
export class McpMemoryExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get memory(): MemoryService {
    return this.moduleRef.get(MemoryService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private viewer(actor: McpActor): MemoryViewer {
    return {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v = this.viewer(actor);
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : undefined;
    const bool = (k: string) =>
      typeof args[k] === 'boolean' ? args[k] : undefined;
    const factId = () => {
      const id = str('factId');
      if (!id) throw new BadRequestException('factId is required');
      return id;
    };
    const scope = { scopeKind: str('scopeKind'), scopeId: str('scopeId') };
    switch (name) {
      case 'search_memory_facts':
        return this.memory.search(v, {
          ...scope,
          q: str('q'),
          asOf: str('asOf'),
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'get_memory_fact_timeline':
        return this.memory.timeline(v, {
          factId: str('factId'),
          ...scope,
          slotKey: str('slotKey'),
        });
      case 'add_memory_fact': {
        const text = str('text');
        if (!text) throw new BadRequestException('text is required');
        return this.memory.add(v, {
          ...scope,
          text,
          memType: str('memType'),
          slotKey: str('slotKey'),
          pinned: bool('pinned'),
        });
      }
      case 'update_memory_fact': {
        const patch = definedOnly({
          text: str('text'),
          pinned: bool('pinned'),
        });
        if (!Object.keys(patch).length)
          throw new BadRequestException('Send text or pinned');
        return this.memory.edit(v, factId(), patch);
      }
      case 'delete_memory_fact':
        return this.memory.remove(v, factId());
      case 'restore_memory_fact':
        return this.memory.restore(v, factId());
      case 'forget_memory_about':
        return this.memory.forgetAbout(v, { ...scope, text: str('text') });
      case 'get_memory_settings':
        return this.memory.settings(v);
      case 'update_memory_settings': {
        const surfaces =
          args.surfaces &&
          typeof args.surfaces === 'object' &&
          !Array.isArray(args.surfaces)
            ? Object.fromEntries(
                Object.entries(args.surfaces as Record<string, unknown>).filter(
                  ([, x]) => typeof x === 'boolean',
                ),
              )
            : undefined;
        const patch = definedOnly({
          mode: str('mode') as 'off' | 'shadow' | 'live' | undefined,
          surfaces: surfaces as Record<string, boolean> | undefined,
          retentionDays:
            typeof args.retentionDays === 'number'
              ? Math.round(args.retentionDays)
              : undefined,
          reflect: bool('reflect'),
          customerFile: bool('customerFile'),
        });
        if (!Object.keys(patch).length)
          throw new BadRequestException('Send at least one setting');
        return this.memory.updateSettings(v, patch);
      }
      case 'list_memory_blocks':
        return this.memory.blocks(v, scope);
      case 'update_memory_block': {
        const label = str('label');
        if (!label || typeof args.text !== 'string')
          throw new BadRequestException('label and text are required');
        return this.memory.updateBlock(v, { ...scope, label, text: args.text });
      }
      default:
        throw new BadRequestException(`Unknown memory tool: ${name}`);
    }
  }
}
