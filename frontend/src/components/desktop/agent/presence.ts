'use client';

/**
 * The agent's presence, from what it really does:
 * - mood for the face: listening (mic / typing), thinking, speaking (streaming), working (a plan or
 *   the AI cursor, with progress), success (a plan just finished), alert (something needs you),
 *   sleep (offline), idle;
 * - a line saying what it is doing now ("Checking 3 overdue follow-ups…");
 * - what it did while you were away (its own action history since you last looked), and memory of
 *   your recent asks ("Continue where we left off?").
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AssistantService as assistantService, type HistoryItem, type WatchItem } from '@/services/assistant.service';
import { useAuthStore } from '@/store/auth.store';
import { agentCursor } from '../agent-cursor';
import { useFollowupsSummary, usePendingApprovals, useUnreadChats } from '../widgets/data';
import type { FaceMood } from '../face/AgentFace';
import { orbSignal, type OrbState } from './orbSignal';
import { useDesktopChat } from './agentChat';

export type PresenceLine = { key: string; params?: Record<string, string | number | undefined> } | null;

function useOrbState(): OrbState {
  return useSyncExternalStore(
    (cb) => orbSignal.on(cb),
    () => orbSignal.state,
    () => 'idle' as OrbState,
  );
}

function useOnline(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

/** The AI cursor's narration while it drives the screen. */
function useCursorSay(): string | null {
  const [say, setSay] = useState<string | null>(null);
  useEffect(() => {
    const offStep = agentCursor.on('step', ({ step }) => step.say && setSay(step.say));
    const offState = agentCursor.on('state', ({ state }) => state !== 'running' && setSay(null));
    return () => {
      offStep();
      offState();
    };
  }, []);
  return say;
}

const URGENT = new Set(['urgent', 'critical']);

/** The agent's nudges (its own watch list), most urgent first. */
export function useAgentNudges(enabled = true) {
  return useQuery<{ items: WatchItem[] }>({
    queryKey: ['assistant', 'nudges'],
    queryFn: assistantService.nudges,
    enabled,
    staleTime: 60_000,
    refetchInterval: 120_000,
    retry: false,
  });
}

export interface Presence {
  mood: FaceMood;
  /** 0..1 while a plan runs. */
  progress: number | null;
  line: PresenceLine;
  needsYou: number;
}

export function usePresence(): Presence {
  const orb = useOrbState();
  const online = useOnline();
  const say = useCursorSay();
  const lines = useDesktopChat((s) => s.lines);
  const thinking = useDesktopChat((s) => s.thinking);
  const nudges = useAgentNudges();
  const approvals = usePendingApprovals();
  const followups = useFollowupsSummary();
  const unread = useUnreadChats();

  return useMemo<Presence>(() => {
    const urgent = (nudges.data?.items ?? []).filter((n) => URGENT.has(n.urgency)).length;
    const needsYou = urgent + (Array.isArray(approvals.data) ? approvals.data.length : 0);
    const plan = [...lines].reverse().find((l) => l.plan)?.plan;
    if (!online) return { mood: 'sleep', progress: null, line: { key: 'webDesktopLife.now.offline' }, needsYou };
    if (plan?.status === 'running') {
      const done = plan.steps.filter((s) => s.state !== 'pending' && s.state !== 'running').length;
      const cur = plan.steps.find((s) => s.state === 'running');
      return { mood: 'working', progress: done / Math.max(1, plan.steps.length), line: cur ? { key: 'webDesktopLife.now.step', params: { step: cur.label } } : null, needsYou };
    }
    if (say) return { mood: 'working', progress: null, line: { key: 'webDesktopLife.now.step', params: { step: say } }, needsYou };
    if (orb === 'listening') return { mood: 'listening', progress: null, line: { key: 'webDesktopLife.now.listening' }, needsYou };
    if (thinking || orb === 'thinking') return { mood: 'thinking', progress: null, line: { key: 'webDesktopLife.now.thinking' }, needsYou };
    if (orb === 'speaking') return { mood: 'speaking', progress: null, line: { key: 'webDesktopLife.now.answering' }, needsYou };
    if (orb === 'done') return { mood: 'success', progress: null, line: { key: 'webDesktopLife.now.done' }, needsYou };
    if (needsYou) return { mood: 'alert', progress: null, line: { key: 'webDesktopLife.now.needsYou', params: { n: needsYou } }, needsYou };
    const late = followups.data?.overdue ?? 0;
    const waiting = unread.data?.total ?? 0;
    if (late) return { mood: 'idle', progress: null, line: { key: 'webDesktopLife.now.watchingLate', params: { n: late } }, needsYou };
    if (waiting) return { mood: 'idle', progress: null, line: { key: 'webDesktopLife.now.watchingChats', params: { n: waiting } }, needsYou };
    return { mood: 'idle', progress: null, line: { key: 'webDesktopLife.now.calm' }, needsYou };
  }, [orb, online, say, lines, thinking, nudges.data, approvals.data, followups.data, unread.data]);
}

/* ------------------------------------------------------------------ while you were away */

const AWAY_MS = 30 * 60_000;
const seenKey = (uid: string) => `vq.agent.lastSeen.${uid}`;

function readSeen(uid: string): number | null {
  try {
    const v = Number(window.localStorage.getItem(seenKey(uid)));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}
function writeSeen(uid: string) {
  try {
    window.localStorage.setItem(seenKey(uid), String(Date.now()));
  } catch {
    /* private window */
  }
}

/** When the member last had the Desktop in front of them (kept while visible, read on return). */
export function useLastSeen(): { awaySince: number | null; back: number } {
  const uid = useAuthStore((s) => s.userProfile?.id);
  const [state, setState] = useState<{ awaySince: number | null; back: number }>({ awaySince: null, back: 0 });
  useEffect(() => {
    if (!uid) return;
    const prev = readSeen(uid);
    if (prev && Date.now() - prev > AWAY_MS) setState((s) => ({ awaySince: prev, back: s.back + 1 }));
    writeSeen(uid);
    let hiddenAt: number | null = null;
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        writeSeen(uid);
      } else {
        if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) setState((s) => ({ awaySince: hiddenAt, back: s.back + 1 }));
        hiddenAt = null;
        writeSeen(uid);
      }
    };
    const id = window.setInterval(() => document.visibilityState === 'visible' && writeSeen(uid), 60_000);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', () => writeSeen(uid));
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [uid]);
  return state;
}

export interface AwaySummary {
  replied: number;
  followups: number;
  tasks: number;
  other: number;
  needsOk: number;
  items: HistoryItem[];
}

const REPLY_KINDS = new Set(['message_sent', 'template_sent', 'products_sent', 'quote', 'proforma']);

/** Count what the agent did since `since` (its own history: replies, follow-ups, tasks; proposals = need your OK). */
export function summarizeAway(items: HistoryItem[]): AwaySummary {
  const leads = new Set<string>();
  const s: AwaySummary = { replied: 0, followups: 0, tasks: 0, other: 0, needsOk: 0, items };
  for (const it of items) {
    if (it.outcome === 'proposed') {
      s.needsOk++;
      continue;
    }
    if (it.outcome === 'failed' || it.outcome === 'declined' || it.outcome === 'undone') continue;
    if (REPLY_KINDS.has(it.kind)) leads.add(it.leadId || it.leadName || it.id);
    else if (it.kind === 'followup_created') s.followups++;
    else if (it.kind === 'task_done') s.tasks++;
    else s.other++;
  }
  s.replied = leads.size;
  return s;
}

export function useAwaySummary(since: number | null) {
  const uid = useAuthStore((s) => s.userProfile?.id);
  return useQuery({
    queryKey: ['assistant', 'away', uid, since],
    queryFn: async () => summarizeAway((await assistantService.brainHistory(uid!, { from: new Date(since!).toISOString(), limit: 100 })).items ?? []),
    enabled: !!uid && !!since,
    staleTime: Infinity,
    retry: false,
  });
}

/* ------------------------------------------------------------------ memory of recent asks */

const asksKey = (uid: string) => `vq.agent.asks.${uid}`;
const MEMORY_DAYS = 3;

export function rememberAsk(uid: string | undefined, text: string) {
  if (!uid || !text.trim()) return;
  try {
    const list = recentAsks(uid).filter((a) => a.text !== text.trim());
    list.unshift({ text: text.trim().slice(0, 200), at: Date.now() });
    window.localStorage.setItem(asksKey(uid), JSON.stringify(list.slice(0, 8)));
  } catch {
    /* private window */
  }
}

export function recentAsks(uid: string | undefined): Array<{ text: string; at: number }> {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const list = JSON.parse(window.localStorage.getItem(asksKey(uid)) || '[]') as Array<{ text: string; at: number }>;
    return Array.isArray(list) ? list.filter((a) => a && typeof a.text === 'string' && Date.now() - a.at < MEMORY_DAYS * 86_400_000) : [];
  } catch {
    return [];
  }
}
