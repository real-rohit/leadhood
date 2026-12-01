/**
 * A staff member wrote to the org's notifier WhatsApp number (Task Engine S5,
 * docs/task-engine-phase2-plan.md). The evolution resolver emits it right where
 * it drops such messages today; the Task Engine listens. Kept here so neither
 * module imports the other.
 */
export const TASK_ENGINE_WA_REPLY_EVENT = 'task-engine.wa-reply';

export interface TaskEngineWaReplyEvent {
  organizationId: string;
  userId: string;
  message: {
    id: string;
    type: string;
    content: string;
    timestamp: Date;
    mimeType?: string;
  };
  /** Download this message's photo into our storage at `storageKey`; null if it can't. */
  storeMedia?: (
    storageKey: string,
  ) => Promise<{ storageKey: string; mimeType: string } | null>;
}
