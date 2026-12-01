export interface BaseEvent {
  organizationId: string;
  timestamp: Date;
}

export interface MessageReceivedEvent extends BaseEvent {
  messageId: string;
  conversationId: string;
  contactId: string;
  content: string;
  channel: string;
  providerInstanceId?: string;
}

export interface MessagesAggregatedEvent extends BaseEvent {
  conversationId: string;
  contactId: string;
  content: string;
  channel: string;
  providerInstanceId?: string;
  /** Set when re-dispatching after a recoverable AI provider failure. */
  apiFailureRetryAttempt?: number;
  /** Resume after owner/agent fix — do not treat content as a new customer message. */
  isSystemResume?: boolean;
  /**
   * Team-late takeover "backup mode": this one turn may send on a passive (Extract Only) number.
   * Never set for disabled numbers; normal inbound turns on passive numbers stay extract-only.
   */
  allowPassiveSend?: boolean;
  /**
   * Same-turn process unlock after `start_closing_process` or `start_next_process`.
   * Bypasses "last message must be customer" so the new process can speak immediately.
   */
  isClosingContinuation?: boolean;
  /** Alias / preferred flag for same-turn continuation after any process switch. */
  isProcessContinuation?: boolean;
  /** Re-run sales agent after arbiter blocked escalation and fixed lead state. */
  isArbiterRecoveryPass?: boolean;
  /**
   * ISO time: this turn answers customer messages saved after it that our own AI reply (a stale
   * draft sent at the stale-reply cap) now sits on top of. Lets the turn past the "last message
   * must be the customer's" gate when that last message is the AI's.
   */
  answerCustomerMessagesAfter?: string;
  /** Re-queued after the AI lock could not be taken (schedule-aggregation-job.util.ts). */
  lockRetryAttempt?: number;
}

export interface LeadCreatedEvent extends BaseEvent {
  leadId: string;
  source: string;
  channel?: 'whatsapp' | 'instagram' | 'messenger' | 'email';
  providerInstanceId?: string;
}

export interface LeadUpdatedEvent extends BaseEvent {
  leadId: string;
  changes: Record<string, any>;
}

export interface ConversationAssignedEvent extends BaseEvent {
  conversationId: string;
  assigneeId: string;
}

export interface WorkflowStartedEvent extends BaseEvent {
  workflowRunId: string;
  workflowDefinitionId: string;
}

export interface EscalationTriggeredEvent extends BaseEvent {
  conversationId: string;
  reason: string;
}

export type EventPayloads = {
  'message.received': MessageReceivedEvent;
  'messages.aggregated': MessagesAggregatedEvent;
  'lead.created': LeadCreatedEvent;
  'lead.updated': LeadUpdatedEvent;
  'conversation.assigned': ConversationAssignedEvent;
  'workflow.started': WorkflowStartedEvent;
  'escalation.triggered': EscalationTriggeredEvent;
};
