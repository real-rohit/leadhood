import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { McpExecutorService } from '../mcp/mcp-executor.service.js';
import type { McpActor } from '../mcp/mcp-tool.util.js';
import type { TemplateToolRunner } from './platform-templates.service.js';

/** Marks calls made by Platform Control itself (they log one summary row, not one per tool). */
export const PLATFORM_CONTROL_CLIENT = 'platform_control';

/** The Super Admin acting in an org as its owner (Super Admin reach, never a membership). */
export function superAdminActorFor(organizationId: string, userId: string): McpActor {
  return {
    organizationId,
    homeOrganizationId: organizationId,
    userId,
    role: 'owner',
    scopes: ['*'],
    apiKeyId: '',
    clientType: PLATFORM_CONTROL_CLIENT,
    superAdmin: true,
    viaSuperAdmin: true,
    kind: 'super_admin',
  };
}

/** Runs an org tool through McpExecutorService (resolved lazily: the executor also dispatches us). */
@Injectable()
export class McpTemplateToolRunner implements TemplateToolRunner {
  private executor?: McpExecutorService;

  constructor(private readonly moduleRef: ModuleRef) {}

  private exec(): McpExecutorService {
    if (!this.executor) this.executor = this.moduleRef.get(McpExecutorService, { strict: false });
    return this.executor;
  }

  async run(organizationId: string, userId: string, tool: string, args: Record<string, unknown>) {
    const result = (await this.exec().call(superAdminActorFor(organizationId, userId), tool, args)) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
    };
    const data = result?.structuredContent ?? {};
    if (result?.isError) {
      throw new BadRequestException(String((data as { error?: unknown }).error || `${tool} failed`));
    }
    return data;
  }
}
