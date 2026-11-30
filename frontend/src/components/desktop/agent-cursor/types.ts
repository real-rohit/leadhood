/**
 * Agent cursor ("agent takes control") — public types.
 *
 * A script is a list of steps. Each step may carry `say`: the short line the narration pill
 * shows while the step runs ("Opening Leads…"). Keep it short: the reader may barely read.
 */

/** Where a step acts. A string is a CSS selector, or `role=button[name="Today"]` (Playwright style). */
export type AgentTarget =
  | string
  | {
      /** ARIA role (explicit or implicit): button, textbox, link, searchbox, combobox, tab, … */
      role: string;
      /** Accessible name; substring, case-insensitive (like Playwright `getByRole`). */
      name?: string | RegExp;
      exact?: boolean;
      nth?: number;
    }
  | { text: string | RegExp; exact?: boolean; nth?: number }
  | { selector: string; nth?: number };

export type AgentStepKind = 'move' | 'click' | 'type' | 'scroll' | 'wait' | 'say' | 'openApp';

export type AgentStep = {
  kind: AgentStepKind;
  target?: AgentTarget;
  /** type: the text to type. openApp: the app id. say: the line (same as `say`). */
  text?: string;
  /** Narration while this step runs. Already translated, or an i18n key the layer translates. */
  say?: string;
  /** Params for a translated `say` / `text` ({city} etc.). */
  params?: Record<string, string | number>;
  /** wait: how long (ms). Other steps: how long to wait for the target to appear (default 4000). */
  ms?: number;
  /** type: keep what is in the field and add to it (default: replace). */
  append?: boolean;
  /** type: press Enter after typing. */
  enter?: boolean;
  /** scroll without a target: pixels down (negative = up). Default: 60% of the screen. */
  amount?: number;
};

export type AgentCursorState = 'idle' | 'running' | 'paused' | 'stopped';

/** Why a run is paused: the user touched the screen, or someone called pause(). */
export type PauseReason = 'user' | 'api';

export type RunResult = {
  status: 'done' | 'stopped' | 'error';
  /** Steps finished. Stopping keeps what was done: nothing is rolled back. */
  completed: number;
  total: number;
  error?: string;
};

export type AgentCursorEvents = {
  state: { state: AgentCursorState; reason?: PauseReason };
  start: { total: number };
  step: { index: number; step: AgentStep };
  stepDone: { index: number; step: AgentStep };
  say: { text: string };
  pause: { reason: PauseReason };
  resume: Record<string, never>;
  /** The user pressed Take over: the run is paused and the overlay steps aside. */
  takeover: Record<string, never>;
  stop: { completed: number };
  done: RunResult;
  error: { index: number; message: string };
};

export type AgentCursorEventName = keyof AgentCursorEvents;

/** Words the overlay shows. The React layer fills them from i18n. */
export type AgentCursorLabels = {
  pause: string;
  resume: string;
  takeOver: string;
  stop: string;
  youTookControl: string;
  agentWorking: string;
  stopped: string;
  done: string;
  /** Default narration for openApp; `{app}` is the app name. */
  opening: string;
  /** The control bar's group label (screen readers). */
  controls: string;
};

export const DEFAULT_LABELS: AgentCursorLabels = {
  pause: 'Pause',
  resume: 'Resume',
  takeOver: 'Take over',
  stop: 'Stop',
  youTookControl: 'You took control — Resume?',
  agentWorking: 'AI is working…',
  stopped: 'Stopped. What was done is kept.',
  done: 'Done',
  opening: 'Opening {app}…',
  controls: 'AI control',
};

export type AgentCursorConfig = {
  labels?: Partial<AgentCursorLabels>;
  /** Turns an i18n key (or plain text) + params into screen text. Default: returns the text. */
  translate?: (textOrKey: string, params?: Record<string, string | number>) => string;
  /** Opens a desktop app (the shell's desktopBus.openApp). */
  openApp?: (id: string) => void | Promise<void>;
  /** True when motion should be minimal (OS setting or the member's Animations switch). */
  reducedMotion?: () => boolean;
  /** The app's display name for the default narration ("Opening Leads…"). */
  appName?: (id: string) => string;
  /** The free band for narration and the glow: below the menu bar (top), above the dock (bottom). */
  insets?: () => { top: number; bottom: number };
  /** Where the control bar sits: centred in this element (an app window's title bar). */
  barAnchor?: () => Element | null;
};
