/**
 * The Studio's chat agent ("Leadhood · Your AI Employee" by default; name and look are the org's persona): wire types.
 * Mirrors backend/src/modules/video-studio/agent/studio-agent.types.ts (change both together);
 * contract notes: side-session note `studio-agent.md`.
 */

import type {
  StudioAgentAccessory,
  StudioAgentFocus,
  StudioAgentMessage,
  StudioAgentPersona,
  StudioAgentPlan,
  StudioAgentRefreshPart,
  StudioAgentSendBody,
  StudioAgentStep,
} from '@/services/video-studio-agent.service';

// One source of truth for the wire shapes: the core's web service (video-studio-agent.service.ts).
export type {
  StudioAgentAccessory,
  StudioAgentFocus,
  StudioAgentFocusResult,
  StudioAgentFormFill,
  StudioAgentFormField,
  StudioAgentMessage,
  StudioAgentPersona,
  StudioAgentPlan,
  StudioAgentRefreshPart,
  StudioAgentStep,
  StudioAgentThread,
  StudioAgentTurnResult,
  StudioAgentTone,
} from '@/services/video-studio-agent.service';
export type StudioAgentSendInput = StudioAgentSendBody;
export type StudioAgentFocusType = StudioAgentFocus['type'];

/** Same default as the server (studio-agent-persona.util.ts), used until the persona loads. */
export const DEFAULT_STUDIO_AGENT_PERSONA: StudioAgentPersona = {
  name: 'Leadhood · Your AI Employee',
  role: 'Video director',
  bio: 'Your AI Employee in the Video Studio. Tell me what to change; I edit, show you the plan, and keep every version.',
  tone: 'warm',
  hue: 28,
  accessory: 'beret' as StudioAgentAccessory,
  greeting: "Hi, I'm Leadhood · Your AI Employee. Tell me what to change: language, length, hook, a scene, the voice or the music.",
  isDefault: true,
};

/** One SSE frame of POST …/agent/messages/stream (event name + data). */
export type StudioAgentFrame =
  | { event: 'turn'; data: { userMessage: StudioAgentMessage } }
  | { event: 'step'; data: StudioAgentStep }
  | { event: 'plan'; data: StudioAgentPlan }
  | { event: 'refresh'; data: { parts: StudioAgentRefreshPart[] } }
  | { event: 'message'; data: { message: StudioAgentMessage; pendingPlan: StudioAgentPlan | null; canUndo: boolean } }
  | { event: 'error'; data: { message: string; status?: number } };

export interface StudioAgentStartInput {
  prompt: string;
  aspect?: string;
  preset?: string;
  language?: string;
  productIds?: string[];
  skillIds?: string[];
  referenceIds?: string[];
  targetSeconds?: number;
  tone?: string;
  /** "My script": the exact words to speak; the lines are not rewritten. */
  userScript?: string;
}

/** What Kiran is doing right now; drives the character's animation. */
export type StudioAgentState = 'idle' | 'thinking' | 'rendering' | 'done';

/** What a manual box tells the composer when someone asks the agent to change it. */
export interface StudioAgentAsk {
  /** Short label shown on the pinned chip ("Scene 3", "Hook"). */
  label: string;
  /** Text put in the composer (the person can edit it before sending). */
  prefill: string;
  /** The element this ask is about (sent with the message as `focus`). */
  focus?: StudioAgentFocus;
}

/** Id of the reply being built while a turn streams (replaced by the saved message at the end). */
export const PENDING_ID = 'pending-reply';

/** Applies one frame to the message list (pure; used by the chat and its tests). */
export function applyStudioAgentFrame(messages: StudioAgentMessage[], f: StudioAgentFrame, localUserId?: string): StudioAgentMessage[] {
  const withPending = (fn: (m: StudioAgentMessage) => StudioAgentMessage) => {
    const i = messages.findIndex((m) => m.id === PENDING_ID);
    const base: StudioAgentMessage = i >= 0 ? messages[i] : { id: PENDING_ID, role: 'assistant', text: '', createdAt: new Date().toISOString(), steps: [] };
    const next = i >= 0 ? messages.slice() : [...messages, base];
    next[i >= 0 ? i : next.length - 1] = fn(base);
    return next;
  };
  switch (f.event) {
    case 'turn': {
      const u = f.data.userMessage;
      const list = messages.filter((m) => m.id !== u.id);
      const i = localUserId ? list.findIndex((m) => m.id === localUserId) : -1;
      if (i >= 0) {
        list[i] = u;
        return list;
      }
      const p = list.findIndex((m) => m.id === PENDING_ID);
      return p >= 0 ? [...list.slice(0, p), u, ...list.slice(p)] : [...list, u];
    }
    case 'step':
      return withPending((m) => {
        const steps = m.steps ?? [];
        const at = steps.findIndex((s) => s.id === f.data.id);
        return { ...m, steps: at >= 0 ? steps.map((s, k) => (k === at ? f.data : s)) : [...steps, f.data] };
      });
    case 'plan':
      return withPending((m) => ({ ...m, plan: f.data }));
    case 'message': {
      const done = f.data.message;
      const pending = messages.find((m) => m.id === PENDING_ID);
      const merged: StudioAgentMessage = { ...done, steps: done.steps?.length ? done.steps : pending?.steps };
      return [...messages.filter((m) => m.id !== PENDING_ID && m.id !== done.id), merged];
    }
    default:
      return messages;
  }
}

/** The character's state: rendering beats thinking beats done. */
export function studioAgentStateOf(opts: { streaming: boolean; projectStatus?: string | null; runningTool?: string | null; justDone: boolean }): StudioAgentState {
  if (opts.projectStatus === 'processing' || opts.projectStatus === 'rendering') return 'rendering';
  if (opts.streaming) return opts.runningTool && /render|process|generate|broll|voice|avatar|translate/.test(opts.runningTool) ? 'rendering' : 'thinking';
  if (opts.justDone) return 'done';
  return 'idle';
}

/** Mantine palette closest to the persona's hue (the robot is drawn from a palette ramp). */
const HUE_PALETTES: [number, string][] = [
  [8, 'series8'],
  [28, 'series4'],
  [40, 'series2'],
  [48, 'caution'],
  [66, 'series7'],
  [160, 'series3'],
  [186, 'series5'],
  [210, 'info'],
  [228, 'series1'],
  [345, 'series6'],
];
export function studioAgentPalette(hue: number | null | undefined): string {
  if (typeof hue !== 'number' || !Number.isFinite(hue)) return 'series4';
  const h = ((Math.round(hue) % 360) + 360) % 360;
  let best = HUE_PALETTES[0];
  let bestD = 999;
  for (const p of HUE_PALETTES) {
    const d = Math.min(Math.abs(p[0] - h), 360 - Math.abs(p[0] - h));
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best[1];
}
