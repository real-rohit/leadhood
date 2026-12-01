/**
 * How a scheduled run reaches the person's Chrome. WS8 (docs/extension/ws8-browser-hands-plan.md,
 * `ai-employees/device/*`) provides the real adapter over its device command queue: one unattended,
 * read-only command per page address (`run_recipe`, idem key `sched:<runId>:<i>`, expiry = the run's
 * 6 h), queued while the device is offline. Until that adapter is bound to CAPTURE_SCHEDULE_DEVICE,
 * browser runs park as `waiting_device` and are missed after 6 h. The extension's results come back
 * through CaptureSchedulesService.saveDeviceResult, which saves rows like a server run does.
 */
export const CAPTURE_SCHEDULE_DEVICE = Symbol('CAPTURE_SCHEDULE_DEVICE');

export interface ScheduleDispatch {
  organizationId: string;
  /** Whose Chrome runs it. */
  userId: string;
  runId: string;
  kind: 'list' | 'detail' | 'lookup';
  recipeKey: string | null;
  datasetKey: string;
  /** list: the list pages; detail: the detail pages to open (each with its rowKey). */
  pages: Array<{ url: string; rowKey?: string }>;
  maxPages: number;
  expiresAt: Date;
}

export interface CaptureScheduleDevicePort {
  /**
   * Queues the run's commands. `queued` = a paired device exists (it runs when online);
   * `waiting_device` = no paired device for that person yet. `commands` are the idem keys to wait on.
   */
  dispatch(input: ScheduleDispatch): Promise<{ state: 'queued' | 'waiting_device'; deviceId?: string | null; commands: string[] }>;
  /** Cancels the run's queued commands (run deleted or missed). */
  cancel?(runId: string): Promise<void>;
}

/** One page's result the extension posts for a scheduled command. */
export interface ScheduleDeviceResult {
  idemKey: string;
  ok: boolean;
  /** list: rows read on this address (all its pages), detail: values per row. */
  rows?: Array<Record<string, string>>;
  detailUrls?: Array<string | null>;
  detail?: Array<{ rowKey: string; url: string; values?: Record<string, string>; error?: string }>;
  pages?: number;
  firstPageRows?: number;
  emptyColumns?: string[];
  challenge?: boolean;
  error?: string | null;
}
