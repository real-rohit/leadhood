import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import type { MemoryViewer } from '../memory/memory.service.js';
import { CustomerFileService } from '../memory/customer-file/customer-file.service.js';
import { MCP_CUSTOMER_FILE_TOOLS } from './mcp-customer-file.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CUSTOMER_FILE_TOOLS.map((t) => t.name));

/**
 * Customer file over MCP (chat brain v3 P5). Every tool goes through CustomerFileService, the same
 * permission rules as the REST API (customer-file.controller.ts). Reached through ModuleRef
 * (strict: false), so McpModule does not import MemoryModule.
 */
@Injectable()
export class McpCustomerFileExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get files(): CustomerFileService {
    return this.moduleRef.get(CustomerFileService, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private leadId(id: string | undefined): string {
    if (!id || !/^[0-9a-f-]{36}$/i.test(id))
      throw new BadRequestException('leadId is required');
    return id;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v: MemoryViewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : undefined;
    const bool = (k: string) =>
      typeof args[k] === 'boolean' ? args[k] : undefined;
    const factId = () => {
      const id = str('factId');
      if (!id) throw new BadRequestException('factId is required');
      return id;
    };
    switch (name) {
      case 'get_customer_file':
        return this.files.view(v, this.leadId(str('leadId')));
      case 'correct_customer_file_fact': {
        const action = str('action') as
          'edit' | 'confirm' | 'wrong' | undefined;
        if (!action) throw new BadRequestException('action is required');
        const reviewAt =
          typeof args.reviewAt === 'string'
            ? args.reviewAt.trim() || null
            : undefined;
        return this.files.correctFact(
          v,
          this.leadId(str('leadId')),
          factId(),
          definedOnly({
            action,
            text: str('text'),
            topic: str('topic'),
            reviewAt,
          }) as any,
        );
      }
      case 'add_customer_file_fact': {
        const text = str('text');
        if (!text) throw new BadRequestException('text is required');
        return this.files.addFact(v, this.leadId(str('leadId')), {
          text,
          topic: str('topic'),
          slotKey: str('slotKey'),
        });
      }
      case 'correct_buyer_mind': {
        const field = str('field');
        const verdict = str('verdict') as 'confirm' | 'wrong' | undefined;
        if (!field || !verdict)
          throw new BadRequestException('field and verdict are required');
        return this.files.correctBuyerMind(v, this.leadId(str('leadId')), {
          field,
          verdict,
          value: str('value'),
        });
      }
      case 'refresh_buyer_mind':
        return this.files.refreshBuyerMind(v, this.leadId(str('leadId')));
      case 'import_business_facts':
        return this.files.importBusinessFacts(v, {
          facts: args.file,
          dryRun: bool('dryRun'),
          includeUnchecked: bool('includeUnchecked'),
        });
      default:
        throw new BadRequestException(`Unknown customer file tool: ${name}`);
    }
  }
}
