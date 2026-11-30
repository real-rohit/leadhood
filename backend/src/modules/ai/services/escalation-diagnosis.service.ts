import { Injectable } from '@nestjs/common';
import {
  classifyPauseReason,
  EscalationCategory,
  HumanDiagnosis,
} from '../constants/escalation-category.js';

/** Turns an AI pause reason into the plain-language card agents see. */
@Injectable()
export class EscalationDiagnosisService {
  classifyPauseReason(
    reason: string,
    options?: { maxRetries?: boolean },
  ): EscalationCategory {
    return classifyPauseReason(reason, options);
  }

  buildDiagnosis(params: {
    pauseReason?: string;
    category?: EscalationCategory;
    maxRetries?: boolean;
  }): HumanDiagnosis {
    const { pauseReason = '', maxRetries = false } = params;
    const category =
      params.category ?? classifyPauseReason(pauseReason, { maxRetries });

    if (category === 'stall') {
      return {
        title: 'AI paused',
        detail:
          pauseReason ||
          'The AI stopped replying. Reply to the customer, then resume the AI.',
        category,
        cta: 'inbox',
      };
    }

    if (category === 'api_failure') {
      return {
        title: 'AI provider unavailable — lead waiting',
        detail:
          pauseReason ||
          'The AI provider could not be reached after multiple retries (quota, rate limit, or outage). This is not a customer problem. After you recharge quota or the provider recovers, resume waiting leads from the pipeline page.',
        category,
        cta: 'inbox',
      };
    }

    if (category === 'max_retries') {
      return {
        title: 'Detail still missing',
        detail:
          pauseReason ||
          'AI could not collect a required detail after multiple attempts. Review extracted data or provide a hint.',
        category,
        cta: 'inbox',
      };
    }

    if (category === 'llm') {
      return {
        title: 'AI needs your review',
        detail:
          pauseReason ||
          'The AI flagged this conversation for human review before continuing.',
        category,
        cta: 'inbox',
      };
    }

    if (category === 'angry') {
      return {
        title: 'Angry customer — respond personally',
        detail:
          pauseReason ||
          'Customer frustration detected. A human reply is recommended.',
        category,
        cta: 'inbox',
      };
    }

    if (category === 'validate_flagged') {
      return {
        title: 'Reply blocked by Validate',
        detail:
          pauseReason ||
          'The AI reply was held for review. Reply to the customer, then resume the AI.',
        category,
        cta: 'inbox',
      };
    }

    if (category === 'handoff') {
      return {
        title: 'Customer requested a human',
        detail: pauseReason || 'Customer asked to speak with a person.',
        category,
        cta: 'inbox',
      };
    }

    return {
      title: 'AI paused manually',
      detail: pauseReason || 'Automation was paused by an agent.',
      category: 'manual',
      cta: 'inbox',
    };
  }
}
