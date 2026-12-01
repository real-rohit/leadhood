import { Injectable, Logger } from '@nestjs/common';
import { ZodSchema, z } from 'zod';
import { ActionExecutionMode } from '../../schemas/business-actions.schema.js';

export enum ActionRegistryStatus {
  ACTIVE = 'ACTIVE',
  DEPRECATED = 'DEPRECATED',
}

export interface ActionExecutionContext {
  organizationId: string;
  leadId: string;
}

export interface BusinessActionDefinition<TPayload = any> {
  actionType: string;
  version: number;
  executionMode: ActionExecutionMode;
  status: ActionRegistryStatus;

  // Compiler metadata
  moduleName: string;
  category: 'CRM' | 'COMMUNICATION' | 'PROCESS' | 'FOLLOWUP' | 'PRODUCT';
  examples: string[];
  description: string;

  // Validation
  payloadSchema: ZodSchema<TPayload>;

  // Authorization callback
  isAuthorizedForOrganization: (organizationId: string) => Promise<boolean>;

  // Asset validation callback
  validateAssets?: (
    payload: TPayload,
    organizationId: string,
  ) => Promise<boolean>;

  // Execution callback
  executor: (
    payload: TPayload,
    context: ActionExecutionContext,
  ) => Promise<void>;
}

@Injectable()
export class ActionRegistryService {
  private readonly logger = new Logger(ActionRegistryService.name);

  // Key format: `${actionType}_v${version}`
  private readonly registry = new Map<string, BusinessActionDefinition>();

  /**
   * Called by Modules (e.g. LeadsModule, FollowupsModule) to register their actions.
   */
  public registerAction(def: BusinessActionDefinition): void {
    const key = this.getRegistryKey(def.actionType, def.version);
    if (this.registry.has(key)) {
      this.logger.warn(`Action ${key} is already registered. Overwriting.`);
    }
    this.registry.set(key, def);
    this.logger.log(`Registered Business Action: ${key} [${def.moduleName}]`);
  }

  /**
   * Retrieves an action definition from the registry.
   */
  public getAction(
    actionType: string,
    version: number,
  ): BusinessActionDefinition | undefined {
    return this.registry.get(this.getRegistryKey(actionType, version));
  }

  /**
   * Discovers all actions available to a specific organization.
   * Used by the AI Process Compiler (Stage 10).
   */
  public async getAvailableActions(
    organizationId: string,
  ): Promise<BusinessActionDefinition[]> {
    const available: BusinessActionDefinition[] = [];
    for (const action of this.registry.values()) {
      if (action.status === ActionRegistryStatus.ACTIVE) {
        try {
          const isAuthorized =
            await action.isAuthorizedForOrganization(organizationId);
          if (isAuthorized) {
            available.push(action);
          }
        } catch (e) {
          this.logger.error(
            `Error checking authorization for action ${action.actionType}`,
            e,
          );
        }
      }
    }
    return available;
  }

  private getRegistryKey(type: string, version: number): string {
    return `${type}_v${version}`;
  }
}
