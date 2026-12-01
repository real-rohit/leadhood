import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { RuntimeStateService } from '../lead-runtime/runtime-state.service.js';
import type { ArbiterStateFixes } from '../../constants/arbiter-decision.types.js';

export interface ApplyStateFixesResult {
  adminHints?: Record<string, string>;
}

/** Saves arbiter / agent-guidance fixes: corrected extracted data and a hint for the AI. */
@Injectable()
export class StateCorrectionService {
  private readonly logger = new Logger(StateCorrectionService.name);

  constructor(private readonly runtimeStateService: RuntimeStateService) {}

  async applyFixes(
    leadId: string,
    fixes: ArbiterStateFixes,
  ): Promise<ApplyStateFixesResult> {
    const { leadState } =
      await this.runtimeStateService.loadRuntimeState(leadId);
    if (!leadState) {
      throw new NotFoundException('Lead state not found');
    }

    if (fixes.extractedData && Object.keys(fixes.extractedData).length > 0) {
      leadState.extractedData = {
        ...(leadState.extractedData || {}),
        ...fixes.extractedData,
      };
    }

    if (fixes.adminHint?.trim()) {
      if (!leadState.runtimeContext) leadState.runtimeContext = {};
      if (!leadState.runtimeContext.adminHints) {
        leadState.runtimeContext.adminHints = {};
      }
      leadState.runtimeContext.adminHints.agent_guidance =
        fixes.adminHint.trim();
    }

    await this.runtimeStateService.saveLeadState(leadId, leadState);

    this.logger.log(`[StateCorrection] Applied fixes for lead ${leadId}`);

    return {
      adminHints: leadState.runtimeContext?.adminHints as
        | Record<string, string>
        | undefined,
    };
  }
}
