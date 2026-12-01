/**
 * Typed client for the Studio's chat agent (server: backend/src/modules/video-studio/agent,
 * StudioAgentController; contract notes: side-session note `studio-agent.md`).
 *
 * Modes:
 * - `live`: the server has the agent routes. Turns stream over SSE (…/agent/messages/stream).
 * - `mock`: a local fixture (studio-agent.mock.ts). Only on dev builds or with
 *   `localStorage.studioAgentMock = '1'`, so real users never see made-up answers.
 * - `off`: the server has no agent yet and mock is not allowed: the chat says so and the manual
 *   steps stay the way to work.
 * The mode is found from the first thread call (404 / 405 / 501 = no routes).
 */
import api, { authedFetch } from '@/utils/api';
import { SseParser } from '@/components/assistant/thread/sse';
import type { StudioProject } from '@/services/video-studio.service';
import {
  DEFAULT_STUDIO_AGENT_PERSONA,
  type StudioAgentFormField,
  type StudioAgentFormFill,
  type StudioAgentFrame,
  type StudioAgentPersona,
  type StudioAgentSendInput,
  type StudioAgentStartInput,
  type StudioAgentThread,
  type StudioAgentTurnResult,
} from './studio-agent.types';
import { mockStudioAgent } from './studio-agent.mock';

export type StudioAgentMode = 'live' | 'mock' | 'off';

/**
 * The session ended and could not be renewed (the silent refresh + one resend already ran in
 * authedFetch / the axios interceptor). The chat shows a "log in again" card, never "HTTP 401".
 */
export class StudioAgentAuthError extends Error {
  readonly code = 'AUTH_EXPIRED';
  constructor() {
    super('AUTH_EXPIRED');
    this.name = 'StudioAgentAuthError';
  }
}

/** A failed call with no reason from the server: the screen shows its own sentence. */
export class StudioAgentHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'StudioAgentHttpError';
  }
}

export function isStudioAgentAuthError(e: unknown): e is StudioAgentAuthError {
  return e instanceof StudioAgentAuthError || (e as { code?: unknown } | null)?.code === 'AUTH_EXPIRED';
}

let detected: StudioAgentMode | null = null;

export function studioAgentMockAllowed(): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem('studioAgentMock') === '1';
  } catch {
    return false;
  }
}

function statusOf(e: unknown): number | undefined {
  const x = e as { status?: number; response?: { status?: number } } | null;
  return x?.status ?? x?.response?.status;
}

const NO_ROUTE = new Set([404, 405, 501]);
/** No agent routes on this server: a 404-like status, or no answer at all on a dev build. */
function noRoute(e: unknown): boolean {
  const s = statusOf(e);
  return s === undefined ? studioAgentMockAllowed() : NO_ROUTE.has(s);
}
function fallback(): StudioAgentMode {
  return studioAgentMockAllowed() ? 'mock' : 'off';
}

const emptyThread = (projectId: string): StudioAgentThread => ({
  projectId,
  persona: DEFAULT_STUDIO_AGENT_PERSONA,
  messages: [],
  pendingPlan: null,
  canUndo: false,
  busy: false,
  hasMore: false,
});

async function getThread(projectId: string): Promise<{ mode: StudioAgentMode; thread: StudioAgentThread }> {
  if (detected !== 'mock' && detected !== 'off') {
    try {
      const thread = await api.get<StudioAgentThread>(`/video-studio/projects/${projectId}/agent/thread`);
      detected = 'live';
      return { mode: 'live', thread: { ...emptyThread(projectId), ...thread } };
    } catch (e) {
      // The axios interceptor already refreshed once and resent: the session is really over.
      if (statusOf(e) === 401) throw new StudioAgentAuthError();
      if (detected === 'live' || !noRoute(e)) throw e;
      detected = fallback();
    }
  }
  if (detected === 'mock') return { mode: 'mock', thread: mockStudioAgent.thread(projectId) };
  return { mode: 'off', thread: emptyThread(projectId) };
}

async function stream(projectId: string, body: StudioAgentSendInput, onFrame: (f: StudioAgentFrame) => void, signal?: AbortSignal): Promise<void> {
  const res = await authedFetch(`/video-studio/projects/${projectId}/agent/messages/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  });
  // authedFetch refreshed the session once and resent on a 401: still 401 = log in again.
  if (res.status === 401) throw new StudioAgentAuthError();
  if (!res.ok || !res.body) {
    let message = '';
    try {
      const j = await res.json();
      if (typeof j?.message === 'string') message = j.message;
    } catch {
      /* not json */
    }
    throw new StudioAgentHttpError(res.status, message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
        let data: unknown;
        try {
          data = JSON.parse(frame.data);
        } catch {
          continue;
        }
        const f = { event: frame.event, data } as StudioAgentFrame;
        onFrame(f);
        if (f.event === 'message' || f.event === 'error') return;
      }
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

export const studioAgentClient = {
  mode: (): StudioAgentMode | null => detected,
  getThread,

  /** The org's agent persona (name, colour, prop), for screens without a project yet. */
  async persona(): Promise<StudioAgentPersona> {
    if (detected === 'mock' || detected === 'off') return DEFAULT_STUDIO_AGENT_PERSONA;
    try {
      return { ...DEFAULT_STUDIO_AGENT_PERSONA, ...(await api.get<StudioAgentPersona>('/video-studio/agent/persona')) };
    } catch {
      return DEFAULT_STUDIO_AGENT_PERSONA;
    }
  },

  /** One turn (a message, a plan answer or the kickoff), streamed frame by frame. */
  send(projectId: string, body: StudioAgentSendInput, onFrame: (f: StudioAgentFrame) => void, signal?: AbortSignal): Promise<void> {
    if (detected === 'mock') return mockStudioAgent.send(projectId, body, onFrame, signal);
    return stream(projectId, body, onFrame, signal);
  },

  /** Puts back what the last agent change did. */
  undo(projectId: string): Promise<StudioAgentTurnResult> {
    if (detected === 'mock') return mockStudioAgent.undo(projectId);
    return api.post<StudioAgentTurnResult>(`/video-studio/projects/${projectId}/agent/undo`, {});
  },

  /**
   * One-prompt start: the server makes the project and saves the prompt as the first chat
   * message (the chat then kicks the turn off). Null when the server has no agent yet.
   */
  async start(input: StudioAgentStartInput): Promise<{ projectId: string } | null> {
    if (detected === 'mock' || detected === 'off') return null;
    try {
      const res = await api.post<{ project: Pick<StudioProject, 'id'> }>('/video-studio/agent/start', input);
      detected = 'live';
      return { projectId: res.project.id };
    } catch (e) {
      if (noRoute(e)) {
        detected = fallback();
        return null;
      }
      throw e;
    }
  },

  /** Projects that have an agent chat (the rest are "old" and get Recreate). Null when the server has no route. */
  async agentProjectIds(): Promise<Set<string> | null> {
    try {
      const res = await api.get<{ projectIds: string[] }>('/video-studio/agent/projects');
      return new Set(res.projectIds ?? []);
    } catch (e) {
      if (noRoute(e)) return null;
      throw e;
    }
  },

  /**
   * Fill a form from what the person said (nothing is saved). Null when the server has no route,
   * so the form simply keeps what it has.
   */
  async formFill(body: { form?: string; fields: StudioAgentFormField[]; text: string; current?: Record<string, unknown> }): Promise<StudioAgentFormFill | null> {
    if (detected === 'mock' || detected === 'off') return null;
    try {
      const res = await api.post<StudioAgentFormFill & { reply?: string }>('/video-studio/agent/form-fill', body);
      return { values: res.values ?? {}, missing: res.missing ?? [] };
    } catch (e) {
      if (noRoute(e)) return null;
      throw e;
    }
  },

  /** Old (pre-agent) project → a new project in the new studio. Null when the server has no route yet. */
  async recreate(projectId: string): Promise<{ projectId: string } | null> {
    if (detected === 'mock' || detected === 'off') return null;
    try {
      const res = await api.post<{ project: Pick<StudioProject, 'id'> }>(`/video-studio/projects/${projectId}/agent/recreate`, {});
      return { projectId: res.project.id };
    } catch (e) {
      if (noRoute(e)) return null;
      throw e;
    }
  },
};
