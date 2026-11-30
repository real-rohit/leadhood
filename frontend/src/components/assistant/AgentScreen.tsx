'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Center,
  Group,
  Stack,
  Text,
  Transition,
  VisuallyHidden,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowUp,
  IconBell,
  IconChevronUp,
  IconListDetails,
  IconRefresh,
  IconSpeakerphone,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import getSocket from '@/utils/socket';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  ASSISTANT_KEYS,
  AssistantService,
  type AssistantMessage,
  type ChatRequest,
  type LeadCard,
  type WatchItem,
} from '@/services/assistant.service';
import { InboxProductPickerModal } from '@/components/inbox/InboxProductPickerModal';
import { AgentOrb, resolveOrbState, type OrbState } from './AgentOrb';
import { ChipRow, type AgentActions, type PulsePerson } from './AssistantBlocks';
import { CallModal } from './CallModal';
import { CameraModal, type CameraRequest } from './CameraModal';
import { DirectiveComposer } from './DirectiveComposer';
import { AskBossModal } from './AskBossModal';
import { useAuthStore } from '@/store/auth.store';
import { FocusStrip } from './FocusStrip';
import { AiTeamStrip } from './employees/AiTeamStrip';
import { AgentSidePanel } from './side/AgentSidePanel';
import { HireHost, type HirePrefill } from './side/HireHost';
import { parseHireIntent, type HireIntent } from './side/hireIntent';
import { useEmployeesAccess } from './side/useEmployeesAccess';
import { useDayLabel } from './EditionBlocks';
import { agentLinks } from './links';
import { playEarcon, primeSounds, tapSound } from './sounds';
import { celebrate, CELEBRATE_EVENT, SUCCESS_HOLD_MS } from './celebrate';
import { scrollBehavior, useEntranceCap, useMotionMs, withViewTransition } from './motion';
import { ThreadSkeleton } from './skeletons';
import { motion } from '@/theme/tokens.generated';
import { hasActivePowerHour, PowerHour } from './PowerHour';
import { AgentStreamError, chatStream, stopChat } from './stream';
import { Composer } from './Composer';
import { Hero, INSTRUCTIONS_HREF, VedaDock, useVedaDock } from './Hero';
import { useHeadroom } from './headroom';
import {
  appendNew,
  mergeServerMessages,
  settleTurn,
  useBusyElapsed,
  useLiveTurn,
  waitLevel,
  type ThreadMessage,
} from './thread/useThread';
import {
  AssistantMessageView,
  EditionView,
  LiveTurnView,
  UserMessageView,
  dayOf,
  isTodayDay,
} from './thread/ThreadView';
import { InterjectionBubble } from './Interjection';
import {
  InterjectionGate,
  interjectionLine,
  interjectionTaskTitle,
  setInterjector,
  type InterjectionAction,
} from './interjections';
import { ReplyDraftModal } from './ReplyDraftButton';
import {
  speechLangFor,
  useSpeechRecognition,
  useSpeechSynthesis,
  useStoredFlag,
} from './voice';

/** Calendar "Ask Veda" links (`?ask=…`) → the prompt sent once, in the member's language. */
const CALENDAR_ASKS: Record<string, AppKey> = {
  'calendar.planDay': 'webCalendar.ask.planDay',
  'calendar.freeSlot': 'webCalendar.ask.freeSlot',
  'calendar.tomorrow': 'webCalendar.ask.tomorrow',
};

const SPEAKER_KEY = 'vq.agent.speaker';
const CONVO_KEY = 'vq.agent.conversation';
const ALERTS_ASKED_KEY = 'vq.agent.alertsAsked';
/** Per day: the member has scrolled past that day's Morning Edition. */
const EDITION_SEEN_PREFIX = 'vq.agent.editionSeen.';

function editionSeen(day: string): boolean {
  try {
    return window.localStorage.getItem(EDITION_SEEN_PREFIX + day) === '1';
  } catch {
    return true;
  }
}

function markEditionSeen(day: string) {
  try {
    window.localStorage.setItem(EDITION_SEEN_PREFIX + day, '1');
  } catch {
    /* storage blocked */
  }
}

/** The element that scrolls the page around `el` (the window when none). */
function scrollParentOf(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body) {
    const { overflowY } = window.getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return null;
}

function firstName(name: string | undefined | null) {
  return (name || '').trim().split(/\s+/)[0] || '';
}

/* ---------- Screen ---------- */

/** The alert ring rings twice (two pulse loops), then the orb is still again. */
const ALERT_HOLD_MS = Math.round(motion.loop.breathe * 0.4 * 2) + motion.duration.standard;

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export function AgentScreen() {
  const { t } = useT();
  const { spent: creditSpent, cap: creditCap } = useCreditText();
  const dayLabel = useDayLabel();
  const router = useRouter();
  const queryClient = useQueryClient();

  const statusQ = useQuery({
    queryKey: ASSISTANT_KEYS.status,
    queryFn: () => AssistantService.status(),
    retry: false,
  });
  const status = statusQ.data;
  const enabled = Boolean(status?.enabled);

  const briefingQ = useQuery({
    queryKey: ASSISTANT_KEYS.briefing,
    queryFn: () => AssistantService.briefing(),
    enabled,
    retry: false,
  });
  const briefing = briefingQ.data;

  // "AI budget today: $x of $y used" — so a member sees the cap before a refusal appears.
  const budgetQ = useQuery({
    queryKey: ASSISTANT_KEYS.budget,
    queryFn: () => AssistantService.budget(),
    enabled,
    retry: false,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const budgetLine = useMemo(() => {
    const b = budgetQ.data;
    if (!b?.org || !b?.member) return null;
    if (b.org.exceeded || b.member.exceeded) return t('webAgent.hero.budgetUsedUp');
    // Show the level that will stop first (member cap, unless the org cap is tighter).
    const orgLeft = b.org.remainingUsd ?? Number.POSITIVE_INFINITY;
    const memberLeft = b.member.remainingUsd ?? Number.POSITIVE_INFINITY;
    const lv = orgLeft < memberLeft ? b.org : b.member;
    if (lv.capUsd === null) return null;
    return t('webAgent.hero.budgetLine', { spent: creditSpent(lv.spentUsd), cap: creditCap(lv.capUsd) });
  }, [budgetQ.data, t, creditSpent, creditCap]);

  const historyQ = useQuery({
    queryKey: ASSISTANT_KEYS.messages,
    // Today only (owner, 2026-11-11): earlier days load one at a time from the top of the thread.
    queryFn: () => AssistantService.messagesDay('today'),
    enabled,
    retry: false,
    // Coming back to the page always pulls the latest thread (other devices, server marks).
    refetchOnMount: 'always',
  });

  const [thread, setThread] = useState<ThreadMessage[]>([]);
  /** The newest earlier day with messages (the next one "Earlier day" loads), null at the start. */
  const [olderDay, setOlderDay] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The turn in flight (POST /assistant/chat/stream): steps, status, cards, text. */
  const { live, dispatch: liveDispatch, reset: resetLive } = useLiveTurn();
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  });
  /** The reply that just replaced the live turn in place (no fade; its steps row takes the morph). */
  const [settledId, setSettledId] = useState<string | null>(null);
  const busyElapsed = useBusyElapsed(busy);
  const wait = waitLevel(busyElapsed);
  /** Aborts the stream read if Stop gets no answer in time. */
  const turnAbortRef = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState('');
  const [interim, setInterim] = useState('');
  const seededRef = useRef(false);

  useEffect(() => {
    if (!historyQ.data) return;
    const msgs = historyQ.data.messages ?? [];
    if (seededRef.current) {
      // Fresh data after the first seed (a refetch): merge by id. Server copies win
      // (they carry resolved / submitted marks), local-only items stay, older pages stay.
      if (!msgs.length) return;
      setThread((prev) => mergeServerMessages(prev, msgs));
      return;
    }
    seededRef.current = true;
    setThread(msgs);
    setOlderDay(historyQ.data.olderDay ?? null);
    // Unread Morning Edition → open at its top; otherwise at the newest message.
    const edition = [...msgs].reverse().find((m) => m.kind === 'edition' && isTodayDay(dayOf(m)));
    const toEdition = edition && !editionSeen(dayOf(edition));
    window.setTimeout(() => {
      const el = toEdition
        ? document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(edition.id)}"]`)
        : null;
      if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
      else endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }, 80);
  }, [historyQ.data]);

  // Modals
  const [callLead, setCallLead] = useState<{
    lead: LeadCard;
    brief?: string | null;
  } | null>(null);
  const [productsFor, setProductsFor] = useState<{
    lead: LeadCard;
    ids: string[];
  } | null>(null);
  const [camera, setCamera] = useState<CameraRequest | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [askBossOpen, setAskBossOpen] = useState(false);
  // The owner is the boss: nobody above to ask.
  const isOwner = useAuthStore((st) => st.userProfile?.role) === 'owner';
  const [powerOpen, setPowerOpen] = useState(false);
  // Side panel (phone-width bottom sheet) and the v2 hire wizard (panel button or "hire …" in the chat).
  const [toolsOpen, setToolsOpen] = useState(false);
  const [hirePrefill, setHirePrefill] = useState<HirePrefill | null>(null);
  const [hireOpen, setHireOpen] = useState(false);
  const employees = useEmployeesAccess();
  const [composerPrefill, setComposerPrefill] = useState<{
    text?: string;
    userIds?: string[];
  } | null>(null);

  // Voice timers (hands-free relisten, silence retry): all cleared when the screen leaves.
  const mountedRef = useRef(true);
  const voiceTimers = useRef(new Set<number>());
  const voiceLater = useCallback((fn: () => void, ms: number) => {
    if (!mountedRef.current) return;
    const id = window.setTimeout(() => {
      voiceTimers.current.delete(id);
      if (mountedRef.current) fn();
    }, ms);
    voiceTimers.current.add(id);
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    const timers = voiceTimers.current;
    return () => {
      mountedRef.current = false;
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  /** Text for the one polite status node: "Working…", the status sentence, then the reply. */
  const [announce, setAnnounce] = useState('');

  // Voice
  const [speakerOn, setSpeakerOn] = useStoredFlag(SPEAKER_KEY, false);
  // Listen under a reply: plays only that message, even with the speaker off (owner, 2026-11-11).
  const [listeningId, setListeningId] = useState<string | null>(null);
  const [conversation, setConversation] = useStoredFlag(CONVO_KEY, false);
  const tts = useSpeechSynthesis();
  const speechLang = speechLangFor(status?.language);
  const { speak: ttsSpeak, cancel: ttsCancel } = tts;
  const toggleListen = useCallback(
    (id: string, text: string) => {
      if (listeningId === id) {
        ttsCancel();
        setListeningId(null);
        return;
      }
      setListeningId(id);
      ttsSpeak(text, speechLang, () => setListeningId((cur) => (cur === id ? null : cur)));
    },
    [listeningId, ttsSpeak, ttsCancel, speechLang],
  );
  const sendRef = useRef<
    (
      text: string,
      context?: ChatRequest['context'],
      opts?: { voice?: boolean },
    ) => boolean
  >(() => false);
  const silenceRef = useRef<() => void>(() => {});
  // Hands-free: nothing heard → listen again, at most twice in a row, then pause hands-free.
  const silentTurns = useRef(0);
  const stt = useSpeechRecognition({
    lang: speechLang,
    onInterim: (text) => setInterim(text),
    onFinal: (text) => {
      setInterim('');
      silentTurns.current = 0;
      sendRef.current(text, undefined, { voice: true });
    },
    onSilence: () => silenceRef.current(),
    onStart: () => playEarcon('start'),
    onEnd: () => {
      setInterim('');
      playEarcon('end');
    },
  });

  const listening = stt.state === 'listening';

  useEffect(() => {
    if (stt.error === 'not-allowed' || stt.error === 'service-not-allowed') {
      notifications.show({
        color: 'warning',
        title: t('webAgent.voice.deniedTitle'),
        message: t('webAgent.voice.denied'),
      });
    } else if (stt.error === 'network') {
      notifications.show({
        color: 'warning',
        message: t('webAgent.voice.network'),
      });
    } else if (stt.error === 'unsupported-browser') {
      notifications.show({
        color: 'warning',
        message: t('webAgent.voice.unsupported'),
      });
    }
  }, [stt.error, t]);

  /* ----- orb state machine (AgentOrb.tsx) ----- */
  // A win or an urgent nudge shows on the orb for a moment, then it goes back. Visual only.
  const [orbFlash, setOrbFlash] = useState<'success' | 'alert' | null>(null);
  const orbFlashTimer = useRef<number | null>(null);
  const flashOrb = useCallback((kind: 'success' | 'alert', holdMs: number) => {
    setOrbFlash(kind);
    if (orbFlashTimer.current) window.clearTimeout(orbFlashTimer.current);
    orbFlashTimer.current = window.setTimeout(() => setOrbFlash(null), holdMs);
  }, []);
  useEffect(() => {
    const onWin = () => flashOrb('success', SUCCESS_HOLD_MS);
    window.addEventListener(CELEBRATE_EVENT, onWin);
    return () => {
      window.removeEventListener(CELEBRATE_EVENT, onWin);
      if (orbFlashTimer.current) window.clearTimeout(orbFlashTimer.current);
    };
  }, [flashOrb]);
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  const orbState: OrbState = resolveOrbState({
    listening,
    busy,
    speaking: tts.speaking,
    success: orbFlash === 'success',
    offline: !online,
    alert: orbFlash === 'alert',
  });
  const bannerMs = useMotionMs('standard');
  /** One entrance stagger for the whole screen, capped; a tap or scroll ends it (motion.ts). */
  const [screenEl, setScreenEl] = useState<HTMLDivElement | null>(null);
  useEntranceCap(screenEl);

  /* ----- scrolling ----- */
  /** The top bar (hero + AI team): hides on scroll down, slides back on any scroll up. */
  const topRef = useRef<HTMLDivElement>(null);
  const headroom = useHeadroom(topRef);
  /** Veda: big in the middle at the top, a glowing circle at the top right once scrolled away. */
  const vedaDock = useVedaDock();
  const endRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  /** Id of the newest message (interjections follow it down only when near the end). */
  const newestRef = useRef<string | null>(null);
  const scrollToEnd = useCallback(() => {
    window.setTimeout(
      () =>
        endRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'end' }),
      60,
    );
  }, []);
  // Keep the live turn in view while it grows.
  useEffect(() => {
    if (live.steps.length || live.blocks.length) scrollToEnd();
  }, [live.steps.length, live.blocks.length, scrollToEnd]);
  /**
   * Show a new message above the sticky composer: the whole of it when it fits on
   * screen, otherwise its top (so a long reply reads from the start).
   */
  const revealMessage = useCallback(
    (id: string | null | undefined, delay = 60) => {
      window.setTimeout(() => {
        const el = id
          ? document.querySelector<HTMLElement>(
              `[data-msg-id="${CSS.escape(id)}"]`,
            )
          : null;
        if (!el) {
          endRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'end' });
          return;
        }
        const composerH = composerRef.current?.offsetHeight ?? 0;
        // 60px app header + a little air.
        const room = window.innerHeight - composerH - 84;
        el.scrollIntoView({
          behavior: scrollBehavior(),
          block: el.offsetHeight > room ? 'start' : 'end',
        });
      }, delay);
    },
    [],
  );

  // Keep --vq-composer-h in step with the composer so scroll targets clear it.
  const composerObserver = useRef<ResizeObserver | null>(null);
  const setComposerEl = useCallback((el: HTMLDivElement | null) => {
    composerRef.current = el;
    composerObserver.current?.disconnect();
    composerObserver.current = null;
    const host = el?.parentElement;
    if (!el || !host || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() =>
      host.style.setProperty('--vq-composer-h', `${el.offsetHeight}px`),
    );
    ro.observe(el);
    composerObserver.current = ro;
  }, []);

  /* ----- new assistant messages: speak, auto-open sheets ----- */
  const { supported: sttSupported, start: sttStart } = stt;
  const listenAfter = useCallback(() => {
    if (conversation && sttSupported) voiceLater(() => sttStart(), 250);
  }, [conversation, sttSupported, sttStart, voiceLater]);

  useEffect(() => {
    silenceRef.current = () => {
      if (!conversation) return;
      if (silentTurns.current < 2) {
        silentTurns.current += 1;
        voiceLater(() => stt.start(), 300);
      } else {
        silentTurns.current = 0;
        setConversation(false);
        notifications.show({
          color: 'neutral',
          message: t('webAgent.voice.conversationPaused'),
          autoClose: 4000,
        });
      }
    };
  });

  const onFreshAssistant = useCallback(
    (msgs: AssistantMessage[]) => {
      const fresh = msgs.filter((m) => m.role === 'assistant' && m.kind !== 'edition');
      if (!fresh.length) return;
      // One sheet at a time: the first call / products / camera block opens itself.
      const sheet = fresh
        .flatMap((m) => m.blocks)
        .find(
          (b) =>
            b.type === 'call' || b.type === 'products' || b.type === 'camera',
        );
      if (sheet) {
        window.setTimeout(() => {
          if (sheet.type === 'call') setCallLead({ lead: sheet.lead, brief: sheet.brief });
          if (sheet.type === 'products') {
            if (sheet.lead.conversationId)
              setProductsFor({ lead: sheet.lead, ids: sheet.preselectedIds });
          }
          if (sheet.type === 'camera')
            setCamera({
              purpose: sheet.purpose,
              formId: sheet.formId,
              formName: sheet.formName,
              hint: sheet.hint,
            });
        }, 900);
      }
      // Speak the text; long lists only as a count + the first one (the rest stays on screen).
      const listLines = fresh
        .flatMap((m) => m.blocks)
        .map((b) => {
          if (b.type === 'leads' && b.leads.length > 1)
            return t('webAgent.voice.listLeads', {
              n: b.leads.length,
              first: b.leads[0].name,
            });
          if (b.type === 'tasks' && b.tasks.length > 1)
            return t('webAgent.voice.listTasks', {
              n: b.tasks.length,
              first: b.tasks[0].title,
            });
          return '';
        })
        .filter(Boolean);
      const say = [...fresh.map((m) => m.text), ...listLines]
        .filter(Boolean)
        .join(' ');
      if (speakerOn && tts.supported && say) {
        tts.speak(say, speechLang, (cancelled) => {
          // Cut off (barge-in, Escape, leaving the page): don't reopen the mic.
          if (!sheet && !cancelled) listenAfter();
        });
      } else if (!sheet) {
        listenAfter();
      }
    },
    [speakerOn, tts, speechLang, listenAfter, t],
  );

  const appendMessages = useCallback(
    (msgs: AssistantMessage[]) => {
      if (!msgs.length) return;
      setThread((prev) => appendNew(prev, msgs));
      onFreshAssistant(msgs);
      const last = msgs[msgs.length - 1];
      newestRef.current = last?.id ?? null;
      revealMessage(last?.id);
      // Every assistant reply may have spent AI budget: refresh the hero budget line.
      if (msgs.some((m) => m.role === 'assistant')) void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.budget });
    },
    [onFreshAssistant, revealMessage, queryClient],
  );

  /* ----- Hire from the chat: the v2 hire wizard, prefilled, for the owner to confirm ----- */
  const { canManage: canHire } = employees;
  const hireFromChat = useCallback(
    (text: string, intent: HireIntent) => {
      const now = Date.now();
      const role = t(`webEmployeesV2.role.${intent.role}` as AppKey);
      appendMessages([
        { id: `local-hire-q-${now}`, role: 'user', text, blocks: [], createdAt: new Date(now).toISOString() },
        {
          id: `local-hire-a-${now}`,
          role: 'assistant',
          text: canHire ? t('webAgentPanel.hireChat.opened', { role }) : t('webAgentPanel.hireChat.noAccess'),
          blocks: [],
          createdAt: new Date(now + 1).toISOString(),
        },
      ]);
      if (canHire) {
        setHirePrefill({ role: intent.role, name: intent.name });
        setHireOpen(true);
      }
    },
    [appendMessages, canHire, t],
  );

  /* ----- Autopilot (hero button): plan straight from the API, shown as a card in the thread ----- */
  const [autopilotLoading, setAutopilotLoading] = useState(false);
  const startAutopilot = useCallback(async () => {
    if (autopilotLoading) return;
    setAutopilotLoading(true);
    try {
      const plan = await AssistantService.autopilotPlan();
      appendMessages([
        {
          id: `autopilot-${plan.planId}`,
          role: 'assistant',
          text: '',
          blocks: [{ type: 'autopilot', planId: plan.planId, summary: plan.summary, items: plan.items }],
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webAgent.autopilot.prepareFailed'),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setAutopilotLoading(false);
    }
  }, [autopilotLoading, appendMessages, t]);

  /* ----- send ----- */
  const runChat = useCallback(
    async (tempId: string, body: ChatRequest, localImage?: string) => {
      setBusy(true);
      resetLive();
      setSettledId(null);
      setAnnounce(t('webAgent.status.working'));
      const abort = new AbortController();
      turnAbortRef.current = abort;
      try {
        let res: { messages: AssistantMessage[] };
        try {
          res = await chatStream(
            body,
            {
              onStep: (step) => liveDispatch({ type: 'step', step }),
              onStatus: (text) => {
                liveDispatch({ type: 'status', text });
                setAnnounce(text);
              },
              onText: (delta) => liveDispatch({ type: 'text', delta }),
              onBlocks: (blocks) => liveDispatch({ type: 'blocks', blocks }),
            },
            abort.signal,
          );
        } catch (err) {
          // Nothing came back yet: the plain endpoint (handles token refresh too).
          if (err instanceof AgentStreamError && !err.started && !abort.signal.aborted) {
            res = await AssistantService.chat(body);
          } else if (abort.signal.aborted) {
            // Stopped and the stream gave no answer in time: the saved thread has the turn
            // (its echo replaces the optimistic copy on the refetch).
            setThread((prev) => prev.filter((m) => m.id !== tempId));
            void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.messages });
            return;
          } else throw err;
        }
        const msgs = res.messages ?? [];
        const echo = msgs.find((m) => m.role === 'user');
        const rest = msgs.filter((m) => m !== echo);
        // The live turn becomes the saved reply in place: when steps were on screen, the panel
        // morphs into the reply's collapsed steps row (view transition, only with full motion).
        const was = liveRef.current;
        const inPlace = was.steps.length > 0 || was.text.length > 0;
        const settledMsg = [...rest].reverse().find((m) => m.role === 'assistant');
        const settle = () => {
          setThread((prev) => settleTurn(prev, tempId, msgs, localImage));
          setSettledId(inPlace ? (settledMsg?.id ?? null) : null);
          setBusy(false);
          resetLive();
        };
        if (was.steps.length > 0) await withViewTransition(settle);
        else settle();
        // The polite status node reads the reply once (the thread itself is not a live region).
        const replyText = rest.map((m) => m.text).filter(Boolean).join(' ');
        if (replyText) setAnnounce(replyText.slice(0, 400));
        onFreshAssistant(rest);
        const newest = rest[rest.length - 1] ?? echo;
        newestRef.current = newest?.id ?? null;
        revealMessage(newest?.id);
        // Counts and focus items may have moved after the agent acted.
        void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.nudges });
      } catch (err) {
        setThread((prev) =>
          prev.map((m) =>
            m.id === tempId
              ? { ...m, pending: false, failed: true, retry: body }
              : m,
          ),
        );
        notifications.show({
          color: 'danger',
          title: t('webAgent.chat.failed'),
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (turnAbortRef.current === abort) turnAbortRef.current = null;
        setBusy(false);
        resetLive();
      }
    },
    [onFreshAssistant, revealMessage, queryClient, t, liveDispatch, resetLive],
  );

  /** Stop: the server ends the turn after its current step and sends what it has. */
  const stop = useCallback(async () => {
    if (!busy || live.stopping) return;
    liveDispatch({ type: 'stopping' });
    tts.cancel();
    const abort = turnAbortRef.current;
    try {
      await stopChat();
      // The stream normally closes with the saved reply within a step; don't wait forever.
      window.setTimeout(() => {
        if (turnAbortRef.current === abort) abort?.abort();
      }, 8000);
    } catch {
      notifications.show({ color: 'warning', message: t('webAgent.chat.stopFailed') });
    }
  }, [busy, live.stopping, liveDispatch, tts, t]);

  const queuedRef = useRef<{ text: string; context?: ChatRequest['context'] } | null>(null);
  const send = useCallback(
    (
      text: string,
      context?: ChatRequest['context'],
      opts?: {
        voice?: boolean;
        image?: ChatRequest['image'];
        previewUrl?: string;
        /** A card's message (e.g. "WhatsApp connected"): while a turn runs it waits and goes after it. */
        queue?: boolean;
      },
    ): boolean => {
      const clean = text.trim();
      if (!clean && !opts?.image) return false;
      if (busy) {
        if (opts?.queue && clean) queuedRef.current = { text: clean, context };
        return false;
      }
      // "Hire an employee who …": open the hire wizard prefilled; the chat never creates one.
      const hire = !opts?.image && employees.on ? parseHireIntent(clean) : null;
      if (hire) {
        setDraft('');
        setInterim('');
        hireFromChat(clean, hire);
        return true;
      }
      tts.cancel();
      primeSounds();
      const tempId = `local-${Date.now()}`;
      setThread((prev) => [
        ...prev,
        {
          id: tempId,
          role: 'user',
          text: clean,
          blocks: [],
          createdAt: new Date().toISOString(),
          imageUrl: opts?.previewUrl ?? null,
          pending: true,
        },
      ]);
      setDraft('');
      newestRef.current = tempId;
      scrollToEnd();
      void runChat(
        tempId,
        {
          text: clean,
          ...(context ? { context } : {}),
          ...(opts?.voice ? { voice: true } : {}),
          ...(opts?.image ? { image: opts.image } : {}),
        },
        opts?.previewUrl,
      );
      return true;
    },
    [busy, tts, scrollToEnd, runChat, employees.on, hireFromChat],
  );
  useEffect(() => {
    sendRef.current = send;
  }, [send]);
  // A card message that came in during a turn goes right after it.
  useEffect(() => {
    if (busy || !queuedRef.current) return;
    const q = queuedRef.current;
    queuedRef.current = null;
    send(q.text, q.context);
  }, [busy, send]);

  /* ----- Agent-led onboarding: a new business with an empty thread starts the guided setup ----- */
  const onboardingKickRef = useRef(false);
  useEffect(() => {
    if (onboardingKickRef.current || !enabled || !status?.onboarding || !historyQ.data || busy) return;
    // Started already: any message the member sent today (a Morning Edition alone does not count).
    if ((historyQ.data.messages ?? []).some((m) => m.role === 'user') || thread.some((m) => m.role === 'user')) return;
    onboardingKickRef.current = true;
    send(t('webAgent.onboarding.start'));
  }, [enabled, status?.onboarding, historyQ.data, thread, busy, send, t]);

  /* ----- "Ask AI Agent" from a chat, lead or task: ?leadId=…&ask=brief, sent once ----- */
  const askedRef = useRef(false);
  useEffect(() => {
    // After the history seed, so the seed does not replace the new turn.
    if (askedRef.current || !enabled || !historyQ.data) return;
    const params = new URLSearchParams(window.location.search);
    // From the Calendar: ?ask=calendar.planDay | calendar.freeSlot | calendar.tomorrow (fixed prompts only).
    const calendarAsk = CALENDAR_ASKS[params.get('ask') ?? ''];
    if (calendarAsk) {
      askedRef.current = true;
      router.replace('/dashboard/agent', { scroll: false });
      sendRef.current(t(calendarAsk));
      return;
    }
    const leadId = params.get('leadId');
    if (!leadId || params.get('ask') !== 'brief') return;
    askedRef.current = true;
    router.replace('/dashboard/agent', { scroll: false });
    sendRef.current(t('webAgent.ask.brief'), { leadId });
  }, [enabled, historyQ.data, router, t]);

  const retry = (m: ThreadMessage) => {
    if (!m.retry || busy) return;
    setThread((prev) =>
      prev.map((x) =>
        x.id === m.id ? { ...x, failed: false, pending: true } : x,
      ),
    );
    void runChat(m.id, m.retry, m.imageUrl ?? undefined);
  };

  /* ----- block actions ----- */
  const actions: AgentActions = useMemo(
    () => ({
      send: (text, context) => {
        send(text, context, { queue: true });
      },
      appendMessages,
      openCall: (lead, brief) => setCallLead({ lead, brief }),
      openProducts: (lead, ids) => {
        if (!lead.conversationId) {
          notifications.show({
            color: 'warning',
            message: t('webAgent.products.noChat', { name: lead.name }),
          });
          return;
        }
        setProductsFor({ lead, ids });
      },
      openCamera: (req) => setCamera(req),
      busy,
      canDirect: Boolean(status?.canDirect),
      openPowerHour: () => setPowerOpen(true),
      nudge: (p: PulsePerson, text?: string) => {
        setComposerPrefill({
          text:
            text ??
            t('webAgent.pulse.nudgeText', {
              name: firstName(p.name),
              overdue: p.overdue,
              waiting: p.hotWaiting,
            }),
          userIds: [p.userId],
        });
        setComposerOpen(true);
      },
    }),
    [send, appendMessages, busy, t, status?.canDirect],
  );

  /* ----- Power Hour: resume after a reload; merge its messages quietly ----- */
  useEffect(() => {
    if (enabled && hasActivePowerHour()) {
      setPowerOpen(true);
      notifications.show({ color: 'neutral', message: t('webAgent.power.resumed'), autoClose: 3000 });
    }
    // Only once, when the agent turns out to be on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const mergePowerHourMessages = useCallback(
    (msgs: AssistantMessage[]) => {
      if (!msgs.length) return;
      setThread((prev) => {
        const known = new Set(prev.map((m) => m.id));
        return [...prev, ...msgs.filter((m) => !known.has(m.id))];
      });
      newestRef.current = msgs[msgs.length - 1]?.id ?? null;
      scrollToEnd();
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.nudges });
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.briefing });
    },
    [scrollToEnd, queryClient],
  );

  const onCallOutcome = async (
    lead: LeadCard,
    outcome: string,
    note: string,
  ): Promise<boolean> => {
    try {
      const res = await AssistantService.event({
        type: 'call_ended',
        ...(lead.id ? { leadId: lead.id } : {}),
        ...(lead.conversationId ? { conversationId: lead.conversationId } : {}),
        detail: note ? `${outcome}: ${note}` : outcome,
      });
      appendMessages(res.messages ?? []);
      const winOf = lead.id ?? lead.conversationId;
      if (outcome === 'interested') celebrate(winOf ? { id: `call:${winOf}` } : undefined);
      return true;
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webAgent.call.saveFailed'),
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  };

  const onProductsSent = async (
    lead: LeadCard,
    productIds: string[] | undefined,
  ) => {
    try {
      const res = await AssistantService.event({
        type: 'products_sent',
        ...(lead.id ? { leadId: lead.id } : {}),
        ...(lead.conversationId ? { conversationId: lead.conversationId } : {}),
        detail: { productIds: productIds ?? [] },
      });
      appendMessages(res.messages ?? []);
    } catch {
      /* products went out; the note for the agent is optional */
    }
  };

  /* ----- directives: seen + realtime ----- */
  const seenSent = useRef(new Set<string>());
  useEffect(() => {
    for (const d of briefing?.directives ?? []) {
      if (d.seen || seenSent.current.has(d.id)) continue;
      seenSent.current.add(d.id);
      void AssistantService.directiveSeen(d.id).catch(() =>
        seenSent.current.delete(d.id),
      );
    }
  }, [briefing]);

  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    const onDirective = (payload?: { answered?: boolean }) => {
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.briefing });
      // The boss answered my question: the answer lands in my thread.
      if (payload?.answered) void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.messages });
    };
    socket.on('assistant:directive', onDirective);
    return () => {
      socket.off('assistant:directive', onDirective);
    };
  }, [enabled, queryClient]);

  /* ----- browser alerts permission (asked once, from here) ----- */
  const [askAlerts, setAskAlerts] = useState(false);
  useEffect(() => {
    if (!enabled || typeof Notification === 'undefined') return;
    try {
      if (
        Notification.permission === 'default' &&
        window.localStorage.getItem(ALERTS_ASKED_KEY) !== '1'
      ) {
        setAskAlerts(true);
      }
    } catch {
      /* storage blocked */
    }
  }, [enabled]);
  const answerAlerts = async (ask: boolean) => {
    setAskAlerts(false);
    try {
      window.localStorage.setItem(ALERTS_ASKED_KEY, '1');
    } catch {
      /* storage blocked */
    }
    primeSounds();
    if (ask) {
      try {
        await Notification.requestPermission();
      } catch {
        /* not supported */
      }
    }
  };

  /* ----- older messages / clear ----- */
  const threadRef = useRef<HTMLDivElement>(null);
  /** First visible message before a prepend; its offset is restored after it. */
  const anchorRef = useRef<{ el: HTMLElement; top: number } | null>(null);
  const loadingOlderRef = useRef(false);

  /** "Earlier day": prepends the whole previous day that has messages; the reader stays in place. */
  const loadOlder = async () => {
    if (loadingOlderRef.current || !olderDay) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const res = await AssistantService.messagesDay(olderDay);
      const older = res.messages ?? [];
      setOlderDay(res.olderDay ?? null);
      // A message, never the sticky day pill: a stuck pill reports where it floats, not its place.
      const anchorEl = threadRef.current?.querySelector<HTMLElement>('[data-msg-id]');
      anchorRef.current = anchorEl ? { el: anchorEl, top: anchorEl.getBoundingClientRect().top } : null;
      setThread((prev) => {
        const known = new Set(prev.map((m) => m.id));
        return [...older.filter((m) => !known.has(m.id)), ...prev];
      });
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  // Keep the reader's place when an earlier day is added above.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    anchorRef.current = null;
    if (!anchor.el.isConnected) return;
    const delta = anchor.el.getBoundingClientRect().top - anchor.top;
    if (!delta) return;
    const parent = scrollParentOf(anchor.el);
    if (parent) parent.scrollTop += delta;
    else window.scrollBy(0, delta);
  }, [thread]);

  /* ----- Back to today ----- */
  /** First message of today (the edition, normally): where "Back to today" lands. */
  const todayFirstId = useMemo(() => thread.find((m) => isTodayDay(dayOf(m)))?.id ?? null, [thread]);
  const [awayFromToday, setAwayFromToday] = useState(false);
  useEffect(() => {
    if (!todayFirstId) {
      setAwayFromToday(false);
      return;
    }
    let frame = 0;
    const check = () => {
      frame = 0;
      const el = document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(todayFirstId)}"]`);
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      // Far down a long day, or up in earlier days: one tap back to the start of today.
      setAwayFromToday(top < -window.innerHeight * 1.5 || top > window.innerHeight);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [todayFirstId]);
  const jumpToToday = () => {
    const el = todayFirstId
      ? document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(todayFirstId)}"]`)
      : null;
    if (!el) return;
    // Scrolling up brings the top bar back, so land below it and the day pill.
    const offset = 60 + (topRef.current?.offsetHeight ?? 0) + 44;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - offset), behavior: scrollBehavior() });
  };

  /* ----- Morning Edition: seen + refresh ----- */
  const todayEdition = useMemo(
    () => [...thread].reverse().find((m) => m.kind === 'edition' && isTodayDay(dayOf(m))) ?? null,
    [thread],
  );
  const todayEditionDay = todayEdition ? dayOf(todayEdition) : null;
  useEffect(() => {
    if (!todayEditionDay || editionSeen(todayEditionDay) || typeof IntersectionObserver === 'undefined') return;
    const end = document.querySelector<HTMLElement>(`[data-edition-end="${CSS.escape(todayEditionDay)}"]`);
    if (!end) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting || e.boundingClientRect.top < 0)) {
        markEditionSeen(todayEditionDay);
        io.disconnect();
      }
    });
    io.observe(end);
    return () => io.disconnect();
  }, [todayEditionDay, thread.length]);

  const [refreshingEdition, setRefreshingEdition] = useState(false);
  const refreshEdition = async () => {
    setRefreshingEdition(true);
    try {
      const res = await AssistantService.refreshEdition();
      const msg = res.message;
      if (msg) {
        const day = dayOf(msg);
        setThread((prev) => {
          const idx = prev.findIndex(
            (m) => m.id === msg.id || (m.kind === 'edition' && dayOf(m) === day),
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...msg, rev: (prev[idx].rev ?? 0) + 1 };
            return next;
          }
          // New edition: at the start of its day.
          const at = prev.findIndex((m) => dayOf(m) >= day && !m.id.startsWith('local-'));
          const next = [...prev];
          next.splice(at < 0 ? next.length : at, 0, { ...msg, rev: 1 });
          return next;
        });
        window.setTimeout(() => {
          document
            .querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(msg.id)}"]`)
            ?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
        }, 80);
      }
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.briefing });
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.nudges });
      notifications.show({ color: 'success', message: t('webAgent.edition.refreshed'), autoClose: 2000 });
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webAgent.edition.refreshFailed'),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRefreshingEdition(false);
    }
  };

  const clearChat = async () => {
    try {
      await AssistantService.clearMessages();
      setThread([]);
      queryClient.setQueryData(ASSISTANT_KEYS.messages, (old: unknown) =>
        old && typeof old === 'object' ? { ...(old as object), messages: [] } : { messages: [] },
      );
      setOlderDay(null);
      tts.cancel();
      notifications.show({
        color: 'neutral',
        message: t('webAgent.chat.cleared'),
        autoClose: 2000,
      });
    } catch (err) {
      notifications.show({
        color: 'danger',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  /* ----- focus strip ----- */
  /* ----- live companion interjections (new nudges while on this screen) ----- */
  const gateRef = useRef(new InterjectionGate());
  const nudgesQ = useQuery({
    queryKey: ASSISTANT_KEYS.nudges,
    queryFn: () => AssistantService.nudges(),
    enabled,
    refetchInterval: 60_000,
    retry: false,
  });
  // What the Focus strip shows at first load is "already shown": never interjected.
  const gateSeeded = useRef(false);
  useEffect(() => {
    if (gateSeeded.current || !nudgesQ.data) return;
    gateSeeded.current = true;
    gateRef.current.seed(nudgesQ.data.items);
  }, [nudgesQ.data]);

  const [draftFor, setDraftFor] = useState<LeadCard | null>(null);
  const interjectRef = useRef<(item: WatchItem) => void>(() => {});
  useEffect(() => {
    interjectRef.current = (item: WatchItem) => {
      const line = interjectionLine(item, t);
      const id = `local-interject-${item.key}`;
      // Urgent: the orb's ring rings twice (no sound), then it is a still frame again.
      if (item.urgency === 'urgent' || item.urgency === 'critical') {
        flashOrb('alert', ALERT_HOLD_MS);
      }
      setThread((prev) =>
        prev.some((m) => m.id === id)
          ? prev
          : [
              ...prev,
              {
                id,
                role: 'assistant',
                text: line,
                blocks: [],
                createdAt: new Date().toISOString(),
                local: true,
                interjection: item,
              },
            ],
      );
      // Only follow it down when the member is already near the end of the thread.
      const end = endRef.current?.getBoundingClientRect();
      if (end && end.top < window.innerHeight + 240) {
        newestRef.current = id;
        revealMessage(id, 80);
      }
      // Speaker on: say the line once — never over the mic or an answer being read out.
      if (speakerOn && tts.supported && !listening && !tts.speaking && !busy) {
        tts.speak(line, speechLang);
      }
    };
  });
  useEffect(() => {
    if (!enabled) return;
    return setInterjector((payload) => {
      if (!mountedRef.current) return null;
      const item = gateRef.current.pick(payload);
      if (item) interjectRef.current(item);
      return item;
    });
  }, [enabled]);

  /** The lead behind a nudge, with its phone (for the call popup / draft title). */
  const leadForItem = async (item: WatchItem): Promise<LeadCard | null> => {
    if (!item.leadId) return null;
    const extra = item as WatchItem & { leadName?: string | null };
    const name = extra.leadName || (item.kind.startsWith('task') && item.detail ? item.detail : item.title);
    const fallback: LeadCard = {
      id: item.leadId,
      name,
      displayName: name,
      conversationId: item.conversationId ?? null,
    };
    try {
      const res = await api.get<{
        id?: string;
        name?: string | null;
        phone?: string | null;
        conversationId?: string | null;
        providerInstanceId?: string | null;
      }>(`/leads/${encodeURIComponent(item.leadId)}`);
      return {
        ...fallback,
        name: res?.name || fallback.name,
        phone: res?.phone ?? null,
        conversationId: fallback.conversationId || res?.conversationId || null,
        providerInstanceId: res?.providerInstanceId ?? null,
      };
    } catch {
      return fallback;
    }
  };

  const onInterjectionAction = async (action: InterjectionAction, item: WatchItem) => {
    primeSounds();
    tts.cancel();
    switch (action) {
      case 'draft': {
        const lead = await leadForItem(item);
        if (lead) setDraftFor({ ...lead, healthWhy: 'unanswered' });
        return;
      }
      case 'call': {
        const lead = await leadForItem(item);
        if (lead) setCallLead({ lead });
        return;
      }
      case 'chat':
        if (item.conversationId) router.push(agentLinks.chat(item.conversationId));
        return;
      case 'openTask':
        if (item.taskId) router.push(agentLinks.task(item.taskId));
        return;
      case 'taskDone':
        send(
          t('webAgent.ask.leadDone', { name: interjectionTaskTitle(item) }),
          item.leadId ? { leadId: item.leadId } : undefined,
        );
        return;
      case 'show':
        send(
          t('webAgent.interject.sayShowDirective'),
          item.directiveId ? { directiveId: item.directiveId } : undefined,
        );
        return;
      case 'brief':
        send(
          t('webAgent.ask.focusItem', { title: item.title }),
          item.leadId ? { leadId: item.leadId } : undefined,
        );
        return;
      case 'openLead':
        if (item.leadId) router.push(agentLinks.lead(item.leadId));
        return;
      case 'fewer':
        try {
          const res = await AssistantService.nudgeFewer(item.key, { kind: item.kind, suggestionId: item.suggestionId ?? null });
          notifications.show({ color: 'info', message: t('webAgent.nudge.quietFor', { date: new Date(res.until).toLocaleDateString() }), autoClose: 4000 });
          void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.nudges });
        } catch {
          // The strip keeps the item; the member can try again.
        }
        return;
    }
  };

  const onFocusAct = (item: WatchItem) => {
    if (item.kind === 'hot_reply' && item.conversationId) {
      router.push(agentLinks.chat(item.conversationId));
      return;
    }
    if (item.kind === 'directive' && item.directiveId) {
      send(t('webAgent.ask.directive'), { directiveId: item.directiveId });
      return;
    }
    if (item.leadId) {
      send(t('webAgent.ask.focusItem', { title: item.title }), {
        leadId: item.leadId,
      });
      return;
    }
    if (item.taskId) {
      router.push(agentLinks.task(item.taskId));
      return;
    }
    if (item.conversationId) {
      router.push(agentLinks.chat(item.conversationId));
      return;
    }
    send(t('webAgent.ask.focusItem', { title: item.title }));
  };

  /* ----- composer ----- */
  const toggleMic = () => {
    primeSounds();
    if (listening) {
      stt.stop();
      return;
    }
    // Barge-in: stop speaking at once, then listen (never both — the mic would hear the speaker).
    tts.cancel();
    setInterim('');
    silentTurns.current = 0;
    stt.start();
  };

  const toggleConversation = () => {
    const next = !conversation;
    setConversation(next);
    if (next) {
      setSpeakerOn(true);
      notifications.show({
        color: 'primary',
        message: t('webAgent.voice.conversationOn'),
        autoClose: 3000,
      });
      silentTurns.current = 0;
      if (!listening && !busy && !tts.speaking) stt.start();
    } else {
      stt.stop();
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (listening) stt.stop();
        if (tts.speaking) tts.cancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listening, stt, tts]);

  /* ----- greeting ----- */
  const hour = new Date().getHours();
  const greetKey =
    hour < 5
      ? 'webAgent.hero.late'
      : hour < 12
        ? 'webAgent.hero.morning'
        : hour < 17
          ? 'webAgent.hero.afternoon'
          : 'webAgent.hero.evening';
  const name = firstName(briefing?.userName || status?.userName);
  const counts = briefing?.counts;

  /* ----- render: states ----- */
  if (statusQ.isLoading) {
    return (
      <div className="vq-agent">
        <Center py={80}>
          <Stack align="center" gap="md">
            <AgentOrb state="thinking" label={t('webAgent.title')} size={96} />
            <Text c="dimmed" size="sm">
              {t('webAgent.common.loading')}
            </Text>
          </Stack>
        </Center>
      </div>
    );
  }

  if (statusQ.isError || !status) {
    return (
      <div className="vq-agent">
        <Alert
          color="danger"
          icon={<IconAlertTriangle size={18} />}
          title={t('webAgent.common.errorTitle')}
          mt="lg"
        >
          <Stack gap="sm">
            <Text size="sm">{t('webAgent.common.errorBody')}</Text>
            <Button
              w="fit-content"
              size="xs"
              leftSection={<IconRefresh size={14} />}
              onClick={() => void statusQ.refetch()}
            >
              {t('webAgent.common.retry')}
            </Button>
          </Stack>
        </Alert>
      </div>
    );
  }

  if (!status.enabled) {
    return (
      <div className="vq-agent">
        <Center py={60}>
          <Stack align="center" gap="md" maw={460} ta="center">
            <AgentOrb state="idle" label={t('webAgent.title')} size={96} />
            <Text fw={700} size="xl">
              {t('webAgent.off.title')}
            </Text>
            <Text c="dimmed">
              {status.canDirect
                ? t('webAgent.off.bodyAdmin')
                : t('webAgent.off.body')}
            </Text>
            {status.canDirect ? (
              <Group justify="center">
                <Button
                  leftSection={<IconSpeakerphone size={16} />}
                  onClick={() => setComposerOpen(true)}
                >
                  {t('webAgent.directive.give')}
                </Button>
                <Button
                  variant="light"
                  leftSection={<IconListDetails size={16} />}
                  onClick={() => router.push(INSTRUCTIONS_HREF)}
                >
                  {t('webAgent.directive.all')}
                </Button>
              </Group>
            ) : null}
          </Stack>
        </Center>
        <DirectiveComposer
          opened={composerOpen}
          onClose={() => setComposerOpen(false)}
        />
      </div>
    );
  }

  const firstUnseen = (briefing?.directives ?? []).find((d) => !d.seen);
  const hasNewDirective = Boolean(firstUnseen);
  const subtitle = briefingQ.isLoading
    ? t('webAgent.hero.preparing')
    : hasNewDirective
      ? t(
          firstUnseen?.kind === 'question' ? 'webAgent.hero.newQuestion' : 'webAgent.hero.newDirective',
          { name: firstUnseen?.fromName ?? '' },
        )
      : counts && (counts.tasksToday || counts.overdue)
        ? t('webAgent.hero.summary', {
            today: counts.tasksToday,
            overdue: counts.overdue,
          })
        : t('webAgent.hero.allClear');

  const toggleSpeaker = () => {
    if (speakerOn) tts.cancel();
    setSpeakerOn(!speakerOn);
  };
  const toolsCount = employees.canManage ? employees.pending : employees.cards.reduce((n, c) => n + c.unread, 0);
  /** "Try it" in the panel: the example goes into the composer, focused, never sent on its own. */
  const tryPrompt = (prompt: string) => {
    setDraft(prompt);
    window.setTimeout(() => {
      const box = composerRef.current?.querySelector<HTMLTextAreaElement>('textarea');
      if (!box) return;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }, 50);
  };

  return (
    <div className="vq-agent-layout">
      <div className="vq-agent" ref={setScreenEl}>
        <VedaDock docked={vedaDock.docked} state={orbState} slot={vedaDock.slot} />
        {/* Top bar (hero + AI team): hides on scroll down, slides back on any scroll up (headroom.ts). */}
        <div
          ref={topRef}
          className="vq-agent-top"
          data-hidden={headroom.hidden || undefined}
          data-pinned={headroom.pinned || undefined}
        >
        <Hero
          orbState={orbState}
          greeting={t(greetKey, { name })}
          budgetLine={budgetLine}
          subtitle={
            listening
              ? interim
                ? `“${interim}”`
                : t('webAgent.voice.listening')
              : busy
                ? live.stopping
                  ? t('webAgent.chat.stopping')
                  : t('webAgent.chat.thinking')
                : tts.speaking
                  ? t('webAgent.voice.speaking')
                  : subtitle
          }
          listening={listening}
          busy={busy}
          canDirect={Boolean(status.canDirect)}
          sttSupported={stt.supported}
          ttsSupported={tts.supported}
          speakerOn={speakerOn}
          autopilotLoading={autopilotLoading}
          canClear={thread.length > 0}
          toolsCount={toolsCount}
          onOrb={toggleMic}
          onAutopilot={() => void startAutopilot()}
          onPowerHour={() => actions.openPowerHour?.()}
          onGiveDirective={() => setComposerOpen(true)}
          onToggleSpeaker={toggleSpeaker}
          onOpenTools={() => setToolsOpen(true)}
          onClear={() => void clearChat()}
          setSlot={vedaDock.setSlot}
          docked={vedaDock.docked}
        />

        <Transition mounted={askAlerts} transition="slide-down" duration={bannerMs}>
          {(style) => (
            <Alert
              style={style}
              color="info"
              variant="light"
              icon={<IconBell size={16} />}
              withCloseButton
              onClose={() => void answerAlerts(false)}
              mb="sm"
            >
              <Group justify="space-between" gap="sm">
                <Text size="sm">{t('webAgent.alerts.ask')}</Text>
                <Button size="compact-sm" onClick={() => void answerAlerts(true)}>
                  {t('webAgent.alerts.allow')}
                </Button>
              </Group>
            </Alert>
          )}
        </Transition>

        {/* AI employees that work with this person: each opens its own thread. */}
        <AiTeamStrip />
        </div>

        {/* Agent Watch */}
        <FocusStrip enabled={enabled} onAct={onFocusAct} />

        {/* One thread: earlier days above, today's Morning Edition, then the chat. */}
        {/* The single polite status node (spec §4.7): the thread itself is not a live region. */}
        <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
          {announce}
        </VisuallyHidden>
        <div className="vq-thread" ref={threadRef}>
          {olderDay ? (
            <div className="vq-thread__top">
              <Button
                size="compact-sm"
                variant="light"
                color="neutral"
                radius="xl"
                leftSection={<IconChevronUp size={14} />}
                loading={loadingOlder}
                onClick={() => void loadOlder()}
              >
                {t('webAgent.chat.earlierDay', { day: dayLabel(olderDay) })}
              </Button>
            </div>
          ) : thread.length && !historyQ.isLoading ? (
            <Text size="xs" c="dimmed" ta="center" className="vq-thread__start">
              {t('webAgent.edition.beginning')}
            </Text>
          ) : null}
          {historyQ.isLoading ? <ThreadSkeleton /> : null}
          {!historyQ.isLoading && !thread.length && briefing?.chips?.length ? (
            <ChipRow items={briefing.chips} onPick={(text) => send(text)} disabled={busy} />
          ) : null}
          {thread.map((m, idx) => {
            const day = dayOf(m);
            const divider =
              idx === 0 || dayOf(thread[idx - 1]) !== day ? (
                <div key={`day-${day}`} className="vq-day" role="separator">
                  <span>{dayLabel(day)}</span>
                </div>
              ) : null;
            const key = `${m.id}-${m.rev ?? 0}`;
            const body =
              m.role === 'user' ? (
                <UserMessageView key={key} message={m} busy={busy} onRetry={retry} />
              ) : m.interjection ? (
                <InterjectionBubble
                  key={key}
                  id={m.id}
                  item={m.interjection}
                  line={m.text}
                  disabled={busy}
                  onAction={(action, item) => void onInterjectionAction(action, item)}
                />
              ) : m.kind === 'edition' ? (
                <EditionView
                  key={key}
                  message={m}
                  actions={actions}
                  isToday={todayEdition?.id === m.id}
                />
              ) : (
                <AssistantMessageView key={key} message={m} actions={actions} settled={settledId === m.id} listen={{ playingId: listeningId, toggle: toggleListen }} />
              );
            // Keyed fragment: a bare [divider, body] array is keyed by index, so prepending an earlier
            // day remounted every message (lost scroll anchor, replayed entrances).
            return divider ? <Fragment key={`g-${key}`}>{divider}{body}</Fragment> : body;
          })}
          {busy ? <LiveTurnView live={live} level={wait} actions={actions} /> : null}
          <div ref={endRef} className="vq-thread__end" />
        </div>

        <Transition mounted={awayFromToday && !busy} transition="pop" duration={bannerMs}>
          {(style) => (
            <div className="vq-jump" style={style}>
              <Button
                size="compact-sm"
                radius="xl"
                variant="default"
                leftSection={<IconArrowUp size={14} />}
                onClick={jumpToToday}
              >
                {t('webAgent.chat.backToToday')}
              </Button>
            </div>
          )}
        </Transition>

        <Composer
          ref={setComposerEl}
          draft={draft}
          onDraft={setDraft}
          interim={interim}
          listening={listening}
          busy={busy}
          stopping={live.stopping}
          conversation={conversation}
          sttSupported={stt.supported}
          showAskBoss={!isOwner}
          onSend={(text) => {
            // Own tap / Enter: the soft sound plays here, never on the reply or a nudge.
            if (text.trim() && !busy) tapSound('commit');
            send(text);
          }}
          onStop={() => void stop()}
          onToggleMic={toggleMic}
          onToggleConversation={toggleConversation}
          onCamera={() => setCamera({ purpose: 'photo', hint: t('webAgent.camera.freeHint') })}
          onAskBoss={() => setAskBossOpen(true)}
        />

        {/* Sheets */}
        <CallModal
          lead={callLead?.lead ?? null}
          brief={callLead?.brief}
          opened={Boolean(callLead)}
          onClose={() => setCallLead(null)}
          onOutcome={onCallOutcome}
        />
        {productsFor?.lead.conversationId ? (
          <InboxProductPickerModal
            opened={Boolean(productsFor)}
            onClose={() => setProductsFor(null)}
            conversationId={productsFor.lead.conversationId}
            providerInstanceId={productsFor.lead.providerInstanceId}
            preselectedIds={productsFor.ids}
            onSent={(ids) => void onProductsSent(productsFor.lead, ids)}
          />
        ) : null}
        <CameraModal
          request={camera}
          opened={Boolean(camera)}
          onClose={() => setCamera(null)}
          busy={busy}
          onSend={(image, text) =>
            send(text, undefined, {
              image: { base64: image.base64, mimeType: image.mimeType },
              previewUrl: image.previewUrl,
            })
          }
        />
        {draftFor ? (
          <ReplyDraftModal
            lead={draftFor}
            actions={actions}
            opened={Boolean(draftFor)}
            onClose={() => setDraftFor(null)}
          />
        ) : null}
        <PowerHour
          opened={powerOpen}
          onClose={() => setPowerOpen(false)}
          onMessages={mergePowerHourMessages}
        />
        {!isOwner ? (
          <AskBossModal opened={askBossOpen} onClose={() => setAskBossOpen(false)} />
        ) : null}
        <DirectiveComposer
          opened={composerOpen}
          prefill={composerPrefill}
          onClose={() => {
            setComposerOpen(false);
            setComposerPrefill(null);
          }}
        />
        <HireHost opened={hireOpen} prefill={hirePrefill} onClose={() => setHireOpen(false)} />
      </div>
      {/* Agent settings, schedules, capabilities, AI Employees: beside the thread, a bottom sheet on phones. */}
      <AgentSidePanel
        canDirect={Boolean(status.canDirect)}
        voice={{
          ttsSupported: tts.supported,
          sttSupported: stt.supported,
          speakerOn,
          conversation,
          onToggleSpeaker: toggleSpeaker,
          onToggleConversation: toggleConversation,
        }}
        refreshingEdition={refreshingEdition}
        onRefreshEdition={() => void refreshEdition()}
        onAlertsOn={typeof Notification !== 'undefined' && Notification.permission === 'default' ? () => void answerAlerts(true) : null}
        onTry={tryPrompt}
        onHire={() => {
          setHirePrefill(null);
          setHireOpen(true);
        }}
        sheetOpen={toolsOpen}
        onSheetChange={setToolsOpen}
      />
    </div>
  );
}
