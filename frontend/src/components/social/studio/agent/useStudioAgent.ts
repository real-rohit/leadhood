'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSocket } from '@/utils/socket';
import { useT } from '@/i18n/app';
import { STUDIO_AGENT_SOCKET_EVENT } from '@/services/video-studio-agent.service';
import { studioAgentClient, isStudioAgentAuthError, StudioAgentHttpError, type StudioAgentMode } from './studio-agent.client';
import {
  DEFAULT_STUDIO_AGENT_PERSONA,
  PENDING_ID,
  applyStudioAgentFrame,
  studioAgentStateOf,
  type StudioAgentFocus,
  type StudioAgentFrame,
  type StudioAgentMessage,
  type StudioAgentPersona,
  type StudioAgentPlan,
  type StudioAgentSendInput,
  type StudioAgentState,
} from './studio-agent.types';

type ThreadLoad = Awaited<ReturnType<typeof studioAgentClient.getThread>>;

/**
 * One project's chat with the studio agent: loads the thread, streams turns (message, plan answer,
 * kickoff), undoes the last change and works out the character's state. `onProjectChanged` runs
 * when the agent changed the project, so the side panel and manual boxes reload.
 */
export function useStudioAgent(projectId: string, opts: { projectStatus?: string | null; onProjectChanged: () => void }) {
  const { t } = useT();
  const [mode, setMode] = useState<StudioAgentMode | null>(studioAgentClient.mode());
  const [messages, setMessages] = useState<StudioAgentMessage[]>([]);
  const [persona, setPersona] = useState<StudioAgentPersona>(DEFAULT_STUDIO_AGENT_PERSONA);
  const [pendingPlan, setPendingPlan] = useState<StudioAgentPlan | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [serverBusy, setServerBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The session ended and the silent refresh failed: the chat shows "log in again". */
  const [authExpired, setAuthExpired] = useState(false);
  const [justDone, setJustDone] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const changedRef = useRef(opts.onProjectChanged);
  useEffect(() => {
    changedRef.current = opts.onProjectChanged;
  }, [opts.onProjectChanged]);

  const apply = useCallback((t: ThreadLoad) => {
    setMode(t.mode);
    setMessages(t.thread.messages);
    setPersona({ ...DEFAULT_STUDIO_AGENT_PERSONA, ...t.thread.persona });
    setPendingPlan(t.thread.pendingPlan);
    setCanUndo(t.thread.canUndo);
    setServerBusy(t.thread.busy === true);
  }, []);

  /** Error text for the screen; null for an ended session (its own card shows instead). */
  const readable = useCallback(
    (e: unknown): string | null => {
      if (isStudioAgentAuthError(e)) {
        setAuthExpired(true);
        return null;
      }
      if (e instanceof StudioAgentHttpError && !e.message) return t('webStudioCredits.agent.failed');
      return e instanceof Error ? e.message : String(e);
    },
    [t],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      apply(await studioAgentClient.getThread(projectId));
      setAuthExpired(false);
    } catch (e) {
      setLoadError(readable(e));
    } finally {
      setLoading(false);
    }
  }, [apply, projectId, readable]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  // A turn this page did not start (another tab, or MCP) is running: read again until it is free.
  useEffect(() => {
    if (!serverBusy || streaming) return;
    const t = window.setInterval(async () => {
      try {
        const next = await studioAgentClient.getThread(projectId);
        apply(next);
        if (!next.thread.busy) {
          setJustDone(true);
          changedRef.current();
        }
      } catch {
        /* keep the last thread */
      }
    }, 2500);
    return () => window.clearInterval(t);
  }, [apply, serverBusy, streaming, projectId]);

  // Another tab or MCP saved a message on this project: read the thread again (not mid-turn here).
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (e: { projectId?: string }) => {
      if (e?.projectId !== projectId || abortRef.current) return;
      void studioAgentClient
        .getThread(projectId)
        .then(apply)
        .catch(() => undefined);
    };
    socket.on(STUDIO_AGENT_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_AGENT_SOCKET_EVENT, onUpdated);
    };
  }, [apply, projectId]);

  // "Done" shows for a few seconds after a turn, then the character goes back to idle.
  useEffect(() => {
    if (!justDone) return;
    const t = window.setTimeout(() => setJustDone(false), 4000);
    return () => window.clearTimeout(t);
  }, [justDone]);

  const turn = useCallback(
    async (body: StudioAgentSendInput, localUserId?: string) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setStreaming(true);
      setError(null);
      setJustDone(false);
      // The reply being built: steps and the plan land here until the saved message arrives.
      setMessages((list) => [
        ...list.filter((m) => m.id !== PENDING_ID),
        { id: PENDING_ID, role: 'assistant', text: '', createdAt: new Date().toISOString(), steps: [] },
      ]);
      try {
        await studioAgentClient.send(
          projectId,
          body,
          (f: StudioAgentFrame) => {
            if (f.event === 'error') {
              setError(f.data.message);
              return;
            }
            if (f.event === 'refresh') {
              changedRef.current();
              return;
            }
            if (f.event === 'message') {
              setPendingPlan(f.data.pendingPlan);
              setCanUndo(f.data.canUndo);
            }
            if (f.event === 'plan') setPendingPlan(f.data);
            setMessages((list) => applyStudioAgentFrame(list, f, localUserId));
          },
          ctrl.signal,
        );
        setJustDone(true);
      } catch (e) {
        if ((e as { name?: string })?.name !== 'AbortError') setError(readable(e));
      } finally {
        // A turn that ended without its saved reply keeps the steps it showed (as a plain row).
        setMessages((list) =>
          list
            .filter((m) => m.id !== PENDING_ID || (m.steps?.length ?? 0) > 0 || !!m.plan)
            .map((m) => (m.id === PENDING_ID ? { ...m, id: `stopped-${Date.now()}` } : m)),
        );
        if (abortRef.current === ctrl) abortRef.current = null;
        setStreaming(false);
      }
    },
    [projectId, readable],
  );

  const busy = streaming || serverBusy;

  /** The element the latest turn is about (inline chats show that turn's steps and reply). */
  const [turnFocus, setTurnFocus] = useState<StudioAgentFocus | null>(null);

  const send = useCallback(
    (text: string, focus?: StudioAgentFocus) => {
      const body = text.trim();
      if (!body || busy || mode === 'off') return;
      const localId = `local-${Date.now()}`;
      setTurnFocus(focus ?? null);
      setMessages((list) => [...list, { id: localId, role: 'user', text: body, createdAt: new Date().toISOString() }]);
      void turn(focus ? { text: body, focus } : { text: body }, localId);
    },
    [busy, mode, turn],
  );

  /** Runs the first turn from the message /agent/start or a recreate saved. */
  const kickoff = useCallback(() => {
    if (busy || mode === 'off') return;
    void turn({ kickoff: true });
  }, [busy, mode, turn]);

  const answerPlan = useCallback(
    (planId: string, approve: boolean) => {
      if (busy) return;
      const status = approve ? ('confirmed' as const) : ('cancelled' as const);
      setMessages((list) => list.map((m) => (m.plan?.id === planId ? { ...m, plan: { ...m.plan, status } } : m)));
      setPendingPlan(null);
      void turn(approve ? { confirmPlanId: planId } : { cancelPlanId: planId });
    },
    [busy, turn],
  );

  const undo = useCallback(async () => {
    if (busy) return;
    setUndoing(true);
    setError(null);
    try {
      await studioAgentClient.undo(projectId);
      apply(await studioAgentClient.getThread(projectId));
      changedRef.current();
    } catch (e) {
      setError(readable(e));
    } finally {
      setUndoing(false);
    }
  }, [apply, busy, projectId, readable]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const pending = messages.find((m) => m.id === PENDING_ID);
  const runningTool = pending?.steps?.find((s) => s.status === 'running')?.tool ?? null;
  const state: StudioAgentState = studioAgentStateOf({ streaming: busy, projectStatus: opts.projectStatus, runningTool, justDone });

  /** Last change the agent can still put back (it gets the Undo button). */
  const undoTargetId = canUndo ? ([...messages].reverse().find((m) => m.role === 'assistant' && m.undoable && !m.undone)?.id ?? null) : null;

  // The default persona's name in the reader's language (a custom name as written).
  const shownPersona = persona.isDefault ? { ...persona, name: t('webStudioAgentApi.persona.name') } : persona;

  return {
    mode,
    persona: shownPersona,
    messages,
    turnFocus,
    pendingPlan,
    undoTargetId,
    loading,
    loadError,
    authExpired,
    reload: load,
    streaming: busy,
    error,
    state,
    send,
    kickoff,
    answerPlan,
    undo,
    undoing,
    stop,
  };
}

export type StudioAgentApi = ReturnType<typeof useStudioAgent>;
