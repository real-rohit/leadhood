export type SoftEscalationTrigger =
  | 'llm_escalation'
  | 'max_retries'
  | 'tool_escalate';

export type ArbiterDecisionOutcome =
  | 'block_escalation'
  | 'allow_escalation'
  | 'bypass'
  | 'fail_open'
  | 'dedup_skip';

export type ArbiterRootCause =
  | 'extraction_error'
  | 'false_positive_llm'
  | 'legitimate_human_need'
  | 'legitimate_complex_case'
  | 'unknown';

export interface DeterministicPreFlag {
  code: 'ENUM_MISMATCH' | 'DUPLICATE_HOLDING_MSG';
  detail: string;
  severity: 'high' | 'medium' | 'low';
}

export interface ArbiterStateFixes {
  extractedData?: Record<string, unknown>;
  adminHint?: string;
}

export interface ArbiterHandoff {
  skipCustomerMessage: boolean;
  customerMessage?: string;
  notifyAgent: boolean;
}

export interface ArbiterDecision {
  decision: 'block_escalation' | 'allow_escalation';
  confidence: number;
  rootCause: ArbiterRootCause;
  evidence: string[];
  fixes?: ArbiterStateFixes;
  handoff?: ArbiterHandoff;
  reasoning: string;
}

export interface ArbiterEvaluationResult {
  outcome: ArbiterDecisionOutcome;
  decision?: ArbiterDecision;
  fixesApplied?: boolean;
  handoffMessage?: string | null;
  skipCustomerMessage?: boolean;
  needsAgentReview?: boolean;
}

export interface ArbiterInputPacket {
  triggerType: SoftEscalationTrigger;
  proposedPauseReason: string;
  proposedEscalationReason?: string;
  triggerConfidence?: number;
  leadState: {
    extractedData: Record<string, unknown>;
    adminHints?: Record<string, string>;
  };
  chatSlice: string;
  preFlags: DeterministicPreFlag[];
  assignedAgent?: {
    name: string;
    whatsapp: string | null;
    email: string | null;
  };
}
