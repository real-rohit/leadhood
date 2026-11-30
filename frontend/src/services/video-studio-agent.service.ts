/**
 * The studio agent (Kiran by default): every Video Studio edit from chat. Mirrors
 * backend/src/modules/video-studio/agent/studio-agent.types.ts (change both together).
 * Contract: side-session note studio-agent.md. Server words are English; show them with the
 * `webStudioAgentApi.*` i18n keys (by step.tool, plan.kind, message.kind).
 */
import api, { authedFetch } from '@/utils/api';
import { SseParser } from '@/components/assistant/thread/sse';
import type { StudioProject } from '@/services/video-studio.service';

export type StudioAgentTone = 'warm' | 'playful' | 'crisp' | 'calm';
export type StudioAgentAccessory = 'none' | 'beret' | 'headset' | 'clapper';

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

export interface StudioAgentStep {
  id: string;
  tool: string;
  label: string;
  status: 'running' | 'done' | 'error' | 'skipped';
  detail?: string;
  params?: Record<string, string | number>;
}

export interface StudioAgentPlan {
  id: string;
  summary: string;
  kind: string;
  params?: Record<string, string | number>;
  steps: { tool: string; label: string; costly: boolean }[];
  costCredits: number;
  dryRun: boolean;
  status: 'pending' | 'confirmed' | 'cancelled' | 'expired';
}

/** The element the person clicked; the turn edits only that. */
export interface StudioAgentFocus {
  type: 'line' | 'scene' | 'caption' | 'voice' | 'music' | 'avatar' | 'field' | 'step' | 'preview';
  /** line: script line id (or hook / cta) · scene: brollSlots[].id · caption: the word's startMs ·
   *  field: '<step or form>:<field name>' · step: script | record | ai_edit | edit | publish · preview: videoId | 'preview' */
  id: string;
  label: string;
  value?: string;
  field?: string;
}

export interface StudioAgentFocusResult {
  type: string;
  id: string;
  label: string;
  changed: boolean;
  before?: string;
  after?: string;
}

export interface StudioAgentFormFill {
  values: Record<string, string | number | boolean>;
  missing: string[];
}

export interface StudioAgentFormField {
  id: string;
  label: string;
  type?: 'text' | 'textarea' | 'number' | 'select' | 'boolean';
  options?: { value: string; label?: string }[];
  value?: string | number | boolean | null;
  min?: number;
  max?: number;
}

export interface StudioAgentMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAt: string;
  steps?: StudioAgentStep[];
  plan?: StudioAgentPlan;
  refresh?: StudioAgentRefreshPart[];
  undoable?: boolean;
  undone?: boolean;
  versionNumber?: number | null;
  kind?: string | null;
  params?: Record<string, string | number>;
  focus?: StudioAgentFocus;
  focusResult?: StudioAgentFocusResult;
  formFill?: StudioAgentFormFill;
  /** Options to pick from, shown as cards; a tap sends the option's reply. */
  choices?: StudioAgentChoices;
}

/** One option the AI Employee offers (agent_show_choices on the server). */
export interface StudioAgentChoice {
  id: string;
  label: string;
  detail?: string;
  imageUrl?: string;
  previewUrl?: string;
  reply: string;
  recommended?: boolean;
}
export interface StudioAgentChoices {
  question: string;
  kind: string;
  options: StudioAgentChoice[];
  why?: string;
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

export interface StudioAgentSendBody {
  text?: string;
  confirmPlanId?: string;
  cancelPlanId?: string;
  /** Continue from the first message saved by start / recreate. */
  kickoff?: boolean;
  focus?: StudioAgentFocus;
}

/** Socket event (org room) after every saved agent message: refetch that project's thread. */
export const STUDIO_AGENT_SOCKET_EVENT = 'studio:agent:updated';

export type StudioAgentStreamHandlers = {
  onTurn?: (userMessage: StudioAgentMessage) => void;
  onStep?: (step: StudioAgentStep) => void;
  onPlan?: (plan: StudioAgentPlan) => void;
  onRefresh?: (parts: StudioAgentRefreshPart[]) => void;
};

/** `started` = frames already came (do not resend: the turn is running / saved). */
export class StudioAgentStreamError extends Error {
  constructor(
    message: string,
    readonly started: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'StudioAgentStreamError';
  }
}

const base = (projectId: string) => `/video-studio/projects/${projectId}/agent`;

export const videoStudioAgentService = {
  persona: () => api.get<StudioAgentPersona>('/video-studio/agent/persona'),
  updatePersona: (patch: Partial<Omit<StudioAgentPersona, 'isDefault'>> | { reset: true }) =>
    api.put<StudioAgentPersona>('/video-studio/agent/persona', patch),
  thread: (projectId: string, opts: { limit?: number; before?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.limit) q.set('limit', String(opts.limit));
    if (opts.before) q.set('before', opts.before);
    const qs = q.toString();
    return api.get<StudioAgentThread>(`${base(projectId)}/thread${qs ? `?${qs}` : ''}`);
  },
  /** Non-stream fallback of one turn. */
  send: (projectId: string, body: StudioAgentSendBody) =>
    api.post<StudioAgentTurnResult>(`${base(projectId)}/messages`, body),
  undo: (projectId: string) => api.post<StudioAgentTurnResult>(`${base(projectId)}/undo`, {}),
  recreate: (projectId: string) => api.post<{ project: StudioProject }>(`${base(projectId)}/recreate`, {}),
  /** The one-prompt start: makes the project; then open it and call stream(id, { kickoff: true }). */
  /** "Fill this form from chat": values for the fields from what the person said (nothing is saved). */
  formFill: (body: { form?: string; fields: StudioAgentFormField[]; text: string; current?: Record<string, unknown>; projectId?: string }) =>
    api.post<StudioAgentFormFill & { reply: string }>('/video-studio/agent/form-fill', body),
  /** Projects that have an agent chat; the others are old videos ("Recreate with the new studio"). */
  projects: () => api.get<{ projectIds: string[] }>('/video-studio/agent/projects'),
  start: (body: {
    prompt: string;
    aspect?: string;
    preset?: string;
    language?: string;
    productIds?: string[];
    skillIds?: string[];
    referenceIds?: string[];
    targetSeconds?: number;
    tone?: string;
  }) =>
    api.post<{ project: StudioProject; threadMessageId: string }>('/video-studio/agent/start', body),

  /** One turn with live frames; resolves with the final message. */
  async stream(
    projectId: string,
    body: StudioAgentSendBody,
    h: StudioAgentStreamHandlers = {},
    signal?: AbortSignal,
  ): Promise<{ message: StudioAgentMessage; pendingPlan: StudioAgentPlan | null; canUndo: boolean }> {
    let res: Response;
    try {
      res = await authedFetch(`${base(projectId)}/messages/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw new StudioAgentStreamError(err instanceof Error ? err.message : String(err), false);
    }
    if (!res.ok || !res.body) {
      let message = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        if (typeof j?.message === 'string') message = j.message;
      } catch {
        /* not JSON */
      }
      throw new StudioAgentStreamError(message, false, res.status);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    let started = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
          let data: any;
          try {
            data = JSON.parse(frame.data);
          } catch {
            continue;
          }
          started = true;
          switch (frame.event) {
            case 'turn':
              if (data?.userMessage) h.onTurn?.(data.userMessage);
              break;
            case 'step':
              if (typeof data?.id === 'string') h.onStep?.(data);
              break;
            case 'plan':
              if (typeof data?.id === 'string') h.onPlan?.(data);
              break;
            case 'refresh':
              if (Array.isArray(data?.parts)) h.onRefresh?.(data.parts);
              break;
            case 'message':
              return { message: data.message, pendingPlan: data.pendingPlan ?? null, canUndo: !!data.canUndo };
            case 'error':
              throw new StudioAgentStreamError(String(data?.message || 'Error'), true, data?.status);
          }
        }
      }
    } catch (err) {
      if (err instanceof StudioAgentStreamError) throw err;
      throw new StudioAgentStreamError(err instanceof Error ? err.message : String(err), started);
    } finally {
      reader.cancel().catch(() => undefined);
    }
    throw new StudioAgentStreamError('The stream ended early', started);
  },
};
