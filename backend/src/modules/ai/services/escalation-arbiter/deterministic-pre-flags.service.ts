import { Injectable } from '@nestjs/common';
import { isUndecidedValue } from '../../constants/field-sentinel.js';
import { inferRoutingFieldsFromContext } from '../../utils/routing-field-inference.util.js';
import type { DeterministicPreFlag } from '../../constants/arbiter-decision.types.js';

export interface PreFlagContext {
  leadState: {
    extractedData?: Record<string, unknown>;
  };
  customerMessages: string[];
  lastOutboundIsHolding?: boolean;
}

@Injectable()
export class DeterministicPreFlagsService {
  computePreFlags(ctx: PreFlagContext): DeterministicPreFlag[] {
    const flags: DeterministicPreFlag[] = [];
    flags.push(...this.detectEnumMismatch(ctx));
    if (ctx.lastOutboundIsHolding) {
      flags.push({
        code: 'DUPLICATE_HOLDING_MSG',
        detail:
          'Last outbound message was an escalation holding message within the recent window.',
        severity: 'medium',
      });
    }
    return flags;
  }

  private detectEnumMismatch(ctx: PreFlagContext): DeterministicPreFlag[] {
    const flags: DeterministicPreFlag[] = [];
    const extracted = ctx.leadState.extractedData || {};
    const combinedText = ctx.customerMessages.join(' ');

    const inferred = inferRoutingFieldsFromContext(extracted, combinedText);
    for (const [field, inferredValue] of Object.entries(inferred)) {
      const current = extracted[field];
      if (isUndecidedValue(current) || current == null || current === '') {
        flags.push({
          code: 'ENUM_MISMATCH',
          detail: `Customer context suggests ${field}="${inferredValue}" but stored value is "${String(current ?? 'empty')}"`,
          severity: 'high',
        });
      }
    }

    return flags;
  }
}
