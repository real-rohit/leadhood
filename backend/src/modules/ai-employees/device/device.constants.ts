/**
 * WS8 "Browser hands" constants (docs/extension/ws8-browser-hands-plan.md §1). Pure: no Nest, no
 * database, so the gate, the MCP executor, the realtime gateway and specs may import it.
 */
import { createHash } from 'node:crypto';
import type { BrowserTool } from '../contracts.js';
import { BROWSER_PANEL_TEMPLATE } from '../engine/tool-packs.js';

// ───────────── Switches ─────────────

/** Org module (Super Admin → Modules): the bridge, the panel and the browser_* tools exist. Needs aiEmployeesV2. */
export const BROWSER_HANDS_FLAG = 'browserHands';
/** Org module: AI Employees (kind ai_employee) may use browser tools. Also hard-blocked below until P4. */
export const BROWSER_HANDS_EMPLOYEES_FLAG = 'browserHandsEmployees';
/**
 * The v2 gate handles the `extension` kind (R1, policy-gate.service.ts checkExtension), so the
 * browser_* executor may run. Still off per org until the `browserHands` module and
 * `settings.browserHands.enabled` are on. Set to false to refuse every browser step in code.
 */
export const DEVICE_GATE_READY: boolean = true;
/** AI Employee browser tools stay off in code until the P4 change. */
export const BROWSER_EMPLOYEES_READY = false;

// ───────────── Timings and limits ─────────────

/** A local click keeps the session attended this long. */
export const ATTENDED_MS = 30 * 60_000;
export const PANEL_HEARTBEAT_MS = 20_000;
/** Redis presence key life. */
export const PRESENCE_TTL_S = 75;
/** isOnline: presence or last pull younger than this. */
export const ONLINE_MS = 90_000;
/** isOnline: the panel was seen (pull with panelOpen / socket heartbeat) within this. */
export const PANEL_SEEN_MS = 60_000;
/**
 * Browser holds use the normal v2 hold expiry (owner decision 2026-11-10): no constant here on
 * purpose. After approval the executor re-checks the page (§7a) instead of timing the hold out.
 */
export const BROWSER_HOLD_TTL_MS = null;
export const CMD_TIMEOUT_MS = 30_000;
export const CMD_TIMEOUT_LONG_MS = 60_000;
export const CMD_TIMEOUT_RECIPE_MS = 120_000;
export const LEASE_GRACE_MS = 10_000;
export const SCREENSHOT_TTL_DAYS = 30;
export const SCREENSHOT_MAX_BYTES = 600 * 1024;
export const MAX_DEVICES_PER_USER = 3;
export const NONCE_BYTES = 32;
export const SIG_SKEW_S = 120;
export const SIG_REPLAY_TTL_S = 300;
export const STUCK_STEPS = 3;
export const STUCK_MS = 90_000;
/** Commands one pull leases. */
export const PULL_LEASE_LIMIT = 5;
/** A requested task waits this long for the person's Start. */
export const TASK_AWAIT_START_MS = 60 * 60_000;
/** The socket challenge must be answered within this. */
export const HELLO_TIMEOUT_MS = 10_000;
/** The command waiter's DB fallback poll. */
export const WAIT_POLL_MS = 1_500;
/** Result JSON kept on the command row. */
export const RESULT_MAX_BYTES = 64 * 1024;
/** browser_run_recipe results carry the list rows the server saves (5 pages at most). */
export const RECIPE_RESULT_MAX_BYTES = 2 * 1024 * 1024;
/** Typed text kept on the command row (args are redacted). */
export const ARGS_TEXT_MAX = 200;
/** Lookup row lease. */
export const LOOKUP_LEASE_MS = 3 * 60_000;
/** Lookup pace: random jitter on top of min_gap_sec. */
export const LOOKUP_JITTER_MAX_S = 45;
/** Presence sweeper tick. */
export const SWEEP_EVERY_MS = 60_000;
/** Device presence transitions (emitted by the device module itself). */
export const DEVICE_ONLINE_EVENT = 'browser_device.online';
export const DEVICE_OFFLINE_EVENT = 'browser_device.offline';
/** Scheduled capture commands (kind `schedule`): the tool name, the idem key and the lease. */
export const SCHEDULE_TOOL = 'run_recipe';
export const SCHEDULE_IDEM_PREFIX = 'sched:';
export const scheduleIdemKey = (runId: string, i: number) => `${SCHEDULE_IDEM_PREFIX}${runId}:${i}`;
/** A leased schedule command (one address, up to 20 pages at a person's pace) is lost after this. */
export const SCHEDULE_LEASE_MS = 15 * 60_000;
/** Signed screenshot links live this long. */
export const SCREENSHOT_URL_TTL_S = 600;

// ───────────── Value sets (plain varchar columns in schema/browser_hands.ts) ─────────────

export const DEVICE_REVOKE_REASONS = [
  'web_disconnect',
  'extension_disconnect',
  'replaced',
  'member_removed',
  'member_blocked',
  'stop_all',
] as const;
export type DeviceRevokeReason = (typeof DEVICE_REVOKE_REASONS)[number];

export const SESSION_END_REASONS = [
  'closed',
  'timeout',
  'stopped',
  'stop_all',
  'revoked',
  'offline',
  'signed_out',
] as const;
export type SessionEndReason = (typeof SESSION_END_REASONS)[number];

export const TASK_STATUSES = [
  'awaiting_start',
  'running',
  'done',
  'failed',
  'stopped',
  'declined',
  'expired',
] as const;
export type BrowserTaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_REQUESTER_KINDS = [
  'extension',
  'assistant',
  'mcp_key',
  'webmcp',
  'ai_employee',
  'human',
] as const;
export type TaskRequesterKind = (typeof TASK_REQUESTER_KINDS)[number];

/**
 * `schedule`: one page address of a scheduled capture run (vendors capture schedules, Phase 4),
 * unattended, read-only, no AI; answered into CaptureSchedulesService.saveDeviceResult.
 */
export const COMMAND_KINDS = ['tool', 'probe', 'control', 'lookup', 'schedule'] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];

export const COMMAND_STATUSES = [
  'queued',
  'leased',
  'done',
  'failed',
  'cancelled',
  'expired',
  'lost',
] as const;
export type CommandStatus = (typeof COMMAND_STATUSES)[number];
export const COMMAND_OPEN_STATUSES: readonly CommandStatus[] = ['queued', 'leased'];
export const COMMAND_DEAD_STATUSES: readonly CommandStatus[] = [
  'cancelled',
  'expired',
  'lost',
];

export const LOOKUP_STATUSES = [
  'awaiting_start',
  'running',
  'paused',
  'done',
  'stopped',
  'failed',
] as const;
export type LookupStatus = (typeof LOOKUP_STATUSES)[number];
export const LOOKUP_PAUSE_REASONS = [
  'challenge',
  'daily_cap',
  'quiet_hours',
  'device_offline',
  'person',
] as const;
export type LookupPauseReason = (typeof LOOKUP_PAUSE_REASONS)[number];
export const LOOKUP_SOURCE_KEYS = ['google', 'justdial', 'indiamart'] as const;
export type LookupSourceKey = (typeof LOOKUP_SOURCE_KEYS)[number];

/** The hidden employee every panel run belongs to (one per person): R4's template (engine/tool-packs.ts). */
export const PANEL_EMPLOYEE_TEMPLATE = BROWSER_PANEL_TEMPLATE;
/** Panel runs' duty kind: the engine gives it the browser caps (RUN_CAPS_BROWSER) and the Agent pool. */
export const PANEL_DUTY_KIND = BROWSER_PANEL_TEMPLATE;

// ───────────── Redis keys and channels ─────────────

export const presenceKey = (deviceId: string) => `device:on:${deviceId}`;
export const sigReplayKey = (sigSha256: string) => `device:sig:${sigSha256}`;
export const holdNonceKey = (holdId: string) => `device:hn:${holdId}`;
export const sweepLockKey = (minute: number) => `device:sweep:${minute}`;
export const retentionLockKey = (day: string) => `device:retention:${day}`;
/** Cross-process socket nudges: payload {deviceId, event, data}. */
export const DEVICE_NUDGE_CHANNEL = 'device:nudge';
/** A command result arrived: payload = its idem key. */
export const DEVICE_RESULT_CHANNEL = 'device:res';
export const deviceRoom = (deviceId: string) => `device_${deviceId}`;

// ───────────── Socket events (server → extension, nudges only) ─────────────

export const DEVICE_SOCKET_EVENTS = {
  challenge: 'challenge',
  hello: 'hello',
  ready: 'ready',
  cmd: 'cmd',
  holdUpdate: 'hold:update',
  taskUpdate: 'task:update',
  stop: 'stop',
  sessionEnd: 'session:end',
  /** Extension → server heartbeat {open, sessionId} every 20 s. */
  panel: 'panel',
} as const;
export type DeviceNudgeEvent =
  | typeof DEVICE_SOCKET_EVENTS.cmd
  | typeof DEVICE_SOCKET_EVENTS.holdUpdate
  | typeof DEVICE_SOCKET_EVENTS.taskUpdate
  | typeof DEVICE_SOCKET_EVENTS.stop
  | typeof DEVICE_SOCKET_EVENTS.sessionEnd;

// ───────────── Tools ─────────────

/** Tools that read only (T0): a lost one may be leased once more; T1+ never. */
export const T0_BROWSER_TOOLS: ReadonlySet<string> = new Set<BrowserTool>([
  'browser_open_tab',
  'browser_read_page',
  'browser_screenshot',
  'browser_scroll',
  'browser_wait_for',
  'browser_highlight',
  'browser_hand_over',
]);

/** Acting tools the executor probes first (click / type / select). */
export const PROBED_BROWSER_TOOLS: ReadonlySet<string> = new Set<BrowserTool>([
  'browser_click',
  'browser_type',
  'browser_select',
]);

/** Field kinds no AI command may fill (T8; file is T4 later). */
export const REFUSED_FIELD_KINDS: ReadonlySet<string> = new Set([
  'password',
  'otp',
  'card',
  'iban',
  'upi',
  'aadhaar',
  'pan',
  'file',
]);

/** How long a command may run on the device. */
export function cmdTimeoutFor(tool: string | null | undefined, requested?: number): number {
  const cap =
    tool === 'browser_run_recipe'
      ? CMD_TIMEOUT_RECIPE_MS
      : tool === 'browser_open_tab' || tool === 'browser_wait_for'
        ? CMD_TIMEOUT_LONG_MS
        : CMD_TIMEOUT_MS;
  const n = Number(requested);
  if (Number.isFinite(n) && n > 0) return Math.min(Math.round(n), cap);
  // No timeout asked: a recipe or a new tab gets its whole cap (pages load and paginate at a
  // person's pace); wait_for always passes its own; everything else 30 s.
  return tool === 'browser_run_recipe' || tool === 'browser_open_tab' ? cap : Math.min(CMD_TIMEOUT_MS, cap);
}

/**
 * The key that seals probe fields in browser holds (target-fingerprint.util.ts probeSeal). Derived
 * from BROWSER_HANDS_SEAL_SECRET, else JWT_SECRET; null (nothing sealed, every approved browser
 * step asks again) when neither is set.
 */
export function probeSealSecret(): string | null {
  const raw = process.env.BROWSER_HANDS_SEAL_SECRET || process.env.JWT_SECRET || '';
  return raw ? createHash('sha256').update(`viq-browser-probe-seal:${raw}`).digest('hex') : null;
}
