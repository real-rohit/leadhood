/**
 * The studio agent (Kiran by default): a chat per Video Studio project that does every edit by
 * calling the studio tools. Wire contract: side-session note studio-agent.md (UI builds on it).
 */

export const STUDIO_AGENT_TONES = ['warm', 'playful', 'crisp', 'calm'] as const;
export type StudioAgentTone = (typeof STUDIO_AGENT_TONES)[number];

export const STUDIO_AGENT_ACCESSORIES = ['none', 'beret', 'headset', 'clapper'] as const;
export type StudioAgentAccessory = (typeof STUDIO_AGENT_ACCESSORIES)[number];

export interface StudioAgentPersona {
  name: string;
  role: string;
  bio: string;
  tone: StudioAgentTone;
  hue: number;
  accessory: StudioAgentAccessory;
  greeting: string;
  isDefault: boolean;
}

export type StudioAgentRefreshPart =
  | 'project'
  | 'script'
  | 'scenes'
  | 'timeline'
  | 'voice'
  | 'avatar'
  | 'music'
  | 'captions'
  | 'preview'
  | 'versions'
  | 'render';

export type StudioAgentStepStatus = 'running' | 'done' | 'error' | 'skipped';

export interface StudioAgentStep {
  id: string;
  tool: string;
  label: string;
  status: StudioAgentStepStatus;
  detail?: string;
  /** i18n params of the label (e.g. { language: 'Hindi' }); the UI labels the step by `tool`. */
  params?: Record<string, string | number>;
}

export interface StudioAgentPlanStep {
  tool: string;
  label: string;
  costly: boolean;
  /** Arguments the step runs with (projectId is added by the server). Not sent to the UI. */
  args?: Record<string, unknown>;
}

export type StudioAgentPlanStatus = 'pending' | 'confirmed' | 'cancelled' | 'expired';

export interface StudioAgentPlan {
  id: string;
  summary: string;
  /** What kind of ask made it (intent kind, or `custom` from the model): the UI's i18n key. */
  kind: string;
  params?: Record<string, string | number>;
  steps: StudioAgentPlanStep[];
  costCredits: number;
  dryRun: boolean;
  status: StudioAgentPlanStatus;
}

export type StudioAgentRole = 'user' | 'assistant' | 'system';

export type { StudioAgentFocus } from './studio-agent-focus.util.js';
import type { StudioAgentFocus } from './studio-agent-focus.util.js';
import type { StudioAgentChoices } from './studio-agent-choices.util.js';

/** What a scoped ask changed (assistant message of a focused turn). */
export interface StudioAgentFocusResult {
  type: string;
  id: string;
  label: string;
  changed: boolean;
  before?: string;
  after?: string;
}

/** Field values the UI puts into the form the person was filling by chat. */
export interface StudioAgentFormFill {
  values: Record<string, string | number | boolean>;
  missing: string[];
}

export interface StudioAgentMessage {
  id: string;
  role: StudioAgentRole;
  text: string;
  createdAt: string;
  steps?: StudioAgentStep[];
  plan?: StudioAgentPlan;
  refresh?: StudioAgentRefreshPart[];
  undoable?: boolean;
  undone?: boolean;
  versionNumber?: number | null;
  /** System lines: `recreated` | `undone` (+ params) so the UI can translate them. */
  kind?: string | null;
  params?: Record<string, string | number>;
  /** user message: the element the person clicked ("About: Scene 3"). */
  focus?: StudioAgentFocus;
  /** assistant message of a focused turn: what changed. */
  focusResult?: StudioAgentFocusResult;
  /** assistant message: values for the form being filled by chat. */
  formFill?: StudioAgentFormFill;
  /** assistant message: options to pick from, shown as cards (a tap sends the option's reply). */
  choices?: StudioAgentChoices;
}

export interface StudioAgentThread {
  projectId: string;
  persona: StudioAgentPersona;
  messages: StudioAgentMessage[];
  pendingPlan: StudioAgentPlan | null;
  canUndo: boolean;
  busy: boolean;
  hasMore: boolean;
}

export interface StudioAgentTurnResult {
  messages: StudioAgentMessage[];
  pendingPlan: StudioAgentPlan | null;
  canUndo: boolean;
  refresh: StudioAgentRefreshPart[];
  focusResult?: StudioAgentFocusResult;
  formFill?: StudioAgentFormFill;
}

/** One frame of the streamed turn (SSE event name + data). */
export type StudioAgentFrame =
  | { event: 'turn'; data: { userMessage: StudioAgentMessage } }
  | { event: 'step'; data: StudioAgentStep }
  | { event: 'plan'; data: StudioAgentPlan }
  | { event: 'refresh'; data: { parts: StudioAgentRefreshPart[] } };

export interface StudioAgentSendInput {
  text?: string;
  confirmPlanId?: string;
  cancelPlanId?: string;
  /** Continue from the first message saved by /agent/start (or a recreate). */
  kickoff?: boolean;
  /** The element the person clicked: the turn edits only that (studio-agent-focus.util.ts). */
  focus?: unknown;
}

/** The project before an agent turn changed it: what undo puts back. */
export interface StudioAgentSnapshot {
  title: string;
  aspect: string;
  language: string;
  mode: string;
  script: unknown;
  settings: unknown;
  voice: unknown;
  avatar: unknown;
  timeline: unknown;
  source: unknown;
}

/** Socket event to the org room after every saved agent message. */
export const STUDIO_AGENT_SOCKET_EVENT = 'studio:agent:updated';
