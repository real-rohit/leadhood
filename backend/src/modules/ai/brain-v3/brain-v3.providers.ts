import type { Provider } from '@nestjs/common';
import { BRAIN_V3_TURN } from './brain-v3.hook.js';
import { BrainV3EvalRegistrar } from './brain-v3.eval-path.js';
import { BrainV3Service } from './brain-v3.service.js';
import { BrainV3RateRequestService } from './rate-request.service.js';
import {
  APPLICABLE_PLAYBOOK,
  BRAIN_CONFIG_PROVIDER,
  BRAIN_POLICY_GATE,
  CUSTOMER_FILE_PROVIDER,
} from './contracts.js';
import {
  BrainV3Ports,
  IntegratedBrainConfigProvider,
  IntegratedCustomerFileProvider,
  IntegratedPlaybook,
  IntegratedPolicyGate,
} from './brain-v3-integrations.js';
import {
  DefaultBrainConfigProvider,
  DefaultCustomerFileProvider,
  DefaultPolicyGate,
} from './default-providers.js';

/**
 * Registered in AiModule. The four tokens point at the integrated providers (P6), which use the real
 * P3 / P5 / P9 / D2 services when the app has them (BrainV3Ports, found at start-up) and the P4
 * defaults otherwise.
 */
export const BRAIN_V3_PROVIDERS: Provider[] = [
  DefaultBrainConfigProvider,
  DefaultCustomerFileProvider,
  DefaultPolicyGate,
  BrainV3Ports,
  IntegratedBrainConfigProvider,
  IntegratedCustomerFileProvider,
  IntegratedPolicyGate,
  IntegratedPlaybook,
  BrainV3RateRequestService,
  {
    provide: BRAIN_CONFIG_PROVIDER,
    useExisting: IntegratedBrainConfigProvider,
  },
  {
    provide: CUSTOMER_FILE_PROVIDER,
    useExisting: IntegratedCustomerFileProvider,
  },
  { provide: BRAIN_POLICY_GATE, useExisting: IntegratedPolicyGate },
  { provide: APPLICABLE_PLAYBOOK, useExisting: IntegratedPlaybook },
  BrainV3Service,
  { provide: BRAIN_V3_TURN, useExisting: BrainV3Service },
  // Golden-set eval (P0): registers the "brain_v3" reply path when AiEvalModule is loaded.
  BrainV3EvalRegistrar,
];
