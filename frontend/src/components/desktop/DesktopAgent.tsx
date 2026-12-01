'use client';

/**
 * The agent on the Desktop: the big one in the middle of the desktop and the small chat that
 * opens from the dock's Agent icon. Both share one conversation (agent/agentChat.ts).
 *
 * Hero: the orb, the greeting, the composer and the chips sit optically centred. The first ask
 * makes the orb travel into the answer (shared layout): the greeting folds away, the orb rides
 * along as the avatar of the newest answer and pulses with every streamed token.
 * Popover: the same thread, quick actions, and "Let agent do it" for screen tasks.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { IconBellRinging, IconChecklist, IconClockExclamation, IconHistory, IconMapPin, IconMessageCircle, IconPointer, IconSunrise, IconTruck } from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { desktopMotion, motion as motionTokens } from '@/theme/tokens.generated';
import { useDesktopStore } from './desktopStore';
import type { AppItem } from './useAppRegistry';
import { AgentBot, FloatingMiniBot, useOffscreen, useOrbState } from './face/AgentBot';
import { AgentComposer } from './agent/AgentComposer';
import { SuggestionChips, type Chip } from './agent/SuggestionChips';
import { orbSignal, type OrbState } from './agent/orbSignal';
import { stopAgent, useAgentSend, useCursorBusy, useDesktopChat, usePlanFor, useRunPlan, type ChatLine } from './agent/agentChat';
import { PlanLine } from './agent/PlanLine';
import { useAgentIdentity } from './agent/identity';
import { usePresence, recentAsks, rememberAsk } from './agent/presence';
import { AwayCard, NudgeCard, PresencePill } from './agent/AgentLife';
import { useFactoryToday, useFollowupsSummary, usePendingApprovals, useUnreadChats } from './widgets/data';
import './agent/agent.css';

export { useAgentSend, useCursorBusy, useDesktopChat } from './agent/agentChat';

const S = desktopMotion.spring;
/** The thinking orb's pulse: a gentle 1 → 1.06 every ~1.2 s (a third of the breathe loop). */
const PULSE_S = motionTokens.loop.breathe / 3500;

/**
 * The big robot shrinks when its own cell is short or narrow (a laptop's centre column is ~300 px
 * wide), so the greeting and the input fit under it instead of spilling over each other.
 */
function useHeroSize(ref: RefObject<HTMLDivElement | null>): number {
  const [box, setBox] = useState({ w: 620, h: 900 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => setBox({ w: el.clientWidth, h: el.clientHeight || window.innerHeight });
    on();
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  if (box.h < 440 || box.w < 340) return 60;
  if (box.h < 600 || box.w < 440) return 80;
  return box.h < 760 ? 96 : 116;
}

function greetingKey(): 'webDesktopLife.greet.morning' | 'webDesktopLife.greet.afternoon' | 'webDesktopLife.greet.evening' | 'webDesktopLife.greet.night' {
  const h = new Date().getHours();
  return h < 5 ? 'webDesktopLife.greet.night' : h < 12 ? 'webDesktopLife.greet.morning' : h < 17 ? 'webDesktopLife.greet.afternoon' : h < 22 ? 'webDesktopLife.greet.evening' : 'webDesktopLife.greet.night';
}

/** Keeps the orb's mood in step with what the agent is doing. */
function useOrbMood(listening: boolean) {
  const { thinking, streaming } = useDesktopChat();
  const running = useCursorBusy();
  const mood: OrbState = running || streaming ? 'speaking' : thinking ? 'thinking' : listening ? 'listening' : 'idle';
  useEffect(() => {
    // "done" settles back to idle by itself; don't cut it short.
    if (mood === 'idle' && orbSignal.state === 'done') return;
    orbSignal.setState(mood);
  }, [mood]);
}

export function DesktopAgent({ apps, variant, miniHidden = false }: { apps: AppItem[]; variant: 'hero' | 'popover'; miniHidden?: boolean }) {
  const { t } = useT();
  const name = useAuthStore((s) => s.userProfile?.name?.split(' ')[0] ?? '');
  const uid = useAuthStore((s) => s.userProfile?.id);
  const identity = useAgentIdentity();
  const presence = usePresence();
  // The big home face is calm by default: an owner nearly always has something waiting (the tray
  // says so). It looks concerned only for a few seconds when something new needs them.
  const [alertFresh, setAlertFresh] = useState(false);
  const seenNeeds = useRef(presence.needsYou);
  useEffect(() => {
    const grew = presence.needsYou > seenNeeds.current;
    seenNeeds.current = presence.needsYou;
    if (!grew) return;
    setAlertFresh(true);
    const id = window.setTimeout(() => setAlertFresh(false), 4000);
    return () => window.clearTimeout(id);
  }, [presence.needsYou]);
  const heroMood = presence.mood === 'alert' && !alertFresh ? 'idle' : presence.mood;
  // Typing or talking to the agent: the robot leans in and listens.
  const orbState = useOrbState();
  const heroFaceMood = heroMood === 'idle' && orbState === 'listening' ? 'listening' : heroMood;
  // Today's real numbers for the greeting and the chips.
  const late = useFollowupsSummary().data?.overdue ?? 0;
  const unread = useUnreadChats().data?.total ?? 0;
  const factory = useFactoryToday().data;
  const approvals = usePendingApprovals().data;
  const waitingOk = Array.isArray(approvals) ? approvals.length : 0;
  const [lookAt, setLookAt] = useState<{ x: number; y: number } | null>(null);
  const todayParts = [
    ...(late ? [t('webDesktopLife.sub.late', { n: late })] : []),
    ...(unread ? [t('webDesktopLife.sub.unread', { n: unread })] : []),
    ...(waitingOk ? [t('webDesktopLife.sub.ok', { n: waitingOk })] : []),
  ];
  const { lines, thinking, streaming } = useDesktopChat();
  const running = useCursorBusy();
  const send = useAgentSend(apps, { confirmScreenWork: variant === 'popover' });
  const planFor = usePlanFor(apps);
  const runPlan = useRunPlan();
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [listening, setListening] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hasLeads = apps.some((a) => a.id === 'leads');
  const busy = running || streaming || thinking;

  // Only the hero drives the mood (the popover is mounted alongside it).
  useOrbMood(variant === 'hero' && (listening || (focused && Boolean(text))));

  useEffect(() => {
    const el = threadRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [lines, thinking]);
  useEffect(() => {
    if (variant === 'popover') inputRef.current?.focus();
  }, [variant]);

  const submit = (value: string, intent?: string) => {
    if (!value.trim() || busy) return;
    rememberAsk(uid, intent ?? value);
    setText('');
    void send(value, intent);
  };

  // Chips come from today's real work (late follow-ups, unread chats, approvals, today's dispatch);
  // the last ask is offered to continue. Intents stay English (the plans read them).
  const lastAsk = useMemo(() => (lines.length === 0 ? recentAsks(uid)[0] ?? null : null), [uid, lines.length]);
  // Veda is the AI agent: on the desktop the morning brief comes from her, first thing every day.
  const briefChip: Chip = { label: t('webDesktopLife.chip.brief'), intent: 'Give me my morning brief: what happened since yesterday, what needs me today and what you suggest first.', icon: <IconSunrise size={15} stroke={1.8} /> };
  const chips: Chip[] = [
    ...(new Date().getHours() < 14 && lines.length === 0 ? [briefChip] : []),
    ...(lastAsk ? [{ label: t('webDesktopLife.chip.continue'), intent: lastAsk.text, icon: <IconHistory size={15} stroke={1.8} /> }] : []),
    ...(late ? [{ label: t('webDesktopLife.chip.late', { n: late }), intent: 'Which follow-ups are late today? Start with the most important.', icon: <IconClockExclamation size={15} stroke={1.8} /> }] : []),
    ...(unread ? [{ label: t('webDesktopLife.chip.unread', { n: unread }), intent: 'open inbox', icon: <IconMessageCircle size={15} stroke={1.8} /> }] : []),
    ...(waitingOk ? [{ label: t('webDesktopLife.chip.approvals', { n: waitingOk }), intent: 'Show the approvals waiting for me', icon: <IconChecklist size={15} stroke={1.8} /> }] : []),
    ...(factory && factory.dueToday ? [{ label: t('webDesktopLife.chip.dispatch', { n: factory.dueToday }), intent: 'Show the dispatch due today and anything late or blocked', icon: <IconTruck size={15} stroke={1.8} /> }] : []),
    { label: t('webDesktop.agent.chipAttention'), icon: <IconBellRinging size={15} stroke={1.8} /> },
    ...(hasLeads ? [{ label: t('webDesktop.agent.chipJaipur'), intent: 'Find leads from Jaipur', icon: <IconMapPin size={15} stroke={1.8} /> }] : []),
    { label: t('webDesktop.agent.chipOpenTasks'), intent: 'Open tasks', icon: <IconChecklist size={15} stroke={1.8} /> },
  ].slice(0, 3);
  // Example asks cycle in the placeholder only before the first ask ("Try “…”", so they never
  // read as text already typed); after that the plain placeholder stays.
  const fresh = lines.length === 0 && !thinking;
  const examples = useMemo(
    () =>
      fresh
        ? [
            t('webDesktopLife.placeholder', { agent: identity.name }),
            ...(['example1', 'example2', 'example3', 'example4'] as const).map((k) => t('webDesktop.agent.tryAsk', { ask: t(`webDesktop.agent.${k}`) })),
          ]
        : [t('webDesktopLife.placeholder', { agent: identity.name })],
    [fresh, t, identity.name],
  );
  const popOpen = useDesktopStore((s) => s.dockChatOpen);
  const heroRef = useRef<HTMLDivElement>(null);
  const heroSize = useHeroSize(heroRef);
  // The big robot (fresh) or the composer with Veda's presence (in a thread) is the anchor: when
  // it scrolls out of view or is clipped, a mini robot floats in a corner, so the face never leaves.
  const anchorRef = useRef<HTMLDivElement>(null);
  const offscreen = useOffscreen(anchorRef, [fresh, variant]);
  const showMini = variant === 'hero' && offscreen && !miniHidden && !popOpen;
  const backToAgent = () => {
    anchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    inputRef.current?.focus({ preventScroll: true });
  };
  const mini = (
    <FloatingMiniBot
      show={showMini}
      label={t('webDesktopLife.orbLabel', { agent: identity.name })}
      onClick={backToAgent}
      face={{ mood: fresh ? heroMood : presence.mood, hue: identity.hue, eyes: identity.eyes, followCursor: true, progress: presence.progress }}
    />
  );

  const composer = (
    <AgentComposer
      ref={inputRef}
      value={text}
      onChange={setText}
      onSubmit={(v) => submit(v)}
      busy={busy}
      onStop={stopAgent}
      examples={examples}
      size={variant === 'hero' ? 'hero' : 'compact'}
      onFocusChange={(f) => {
        setFocused(f);
        // The face looks at the field while you type in it.
        const r = inputRef.current?.getBoundingClientRect();
        setLookAt(f && r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
      }}
      onListeningChange={setListening}
      pushToTalk={variant === 'hero'}
    />
  );

  const doIt = (line: ChatLine) => {
    const plan = line.run ? planFor(line.run.intent) : null;
    useDesktopChat.getState().patch(line.id, { run: undefined });
    if (plan) void runPlan(plan);
  };

  /** Where the orb rides along: the thinking row, else the newest answer. */
  const lastAssistant = [...lines].reverse().find((l) => l.role === 'assistant');
  const orbHost = thinking ? 'thinking' : lastAssistant?.id;

  const bubble = (l: ChatLine, withOrb: boolean, orbLayoutId?: string) => (
    <motion.div
      key={l.id}
      layout="position"
      className="vq-row"
      data-role={l.role}
      initial={{ opacity: 0.9, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0 }}
      transition={{ type: 'spring', ...S.snappy }}
    >
      {l.role === 'assistant' ? (
        <span className="vq-row__avatar">
          <AgentBot
            size={variant === 'popover' ? 24 : 30}
            layoutId={withOrb ? orbLayoutId : undefined}
            label={t('webDesktop.agent.orbLabel')}
            testId={withOrb ? 'agent-orb' : 'agent-row-face'}
            face={{ mood: l.streaming ? 'speaking' : 'idle', hue: identity.hue, eyes: identity.eyes }}
          />
        </span>
      ) : null}
      <div className="vq-bubble2" data-role={l.role} data-streaming={l.streaming || undefined}>
        {l.text}
        {l.streaming ? <span className="vq-caret" aria-hidden /> : null}
        {l.plan ? <PlanLine lineId={l.id} plan={l.plan} /> : null}
        {l.run ? (
          <div className="vq-bubble2__actions">
            <button type="button" className="vq-doit" onClick={() => doIt(l)} disabled={running} data-testid="agent-do-it">
              <IconPointer size={16} stroke={2} />
              {t('webDesktop.agent.letAgentDoIt')}
            </button>
          </div>
        ) : null}
      </div>
    </motion.div>
  );

  const thinkingRow = (withOrb: boolean, orbLayoutId?: string) => (
    <motion.div key="thinking" layout="position" className="vq-row" data-role="assistant" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.span
        className="vq-row__avatar"
        animate={{ scale: [1, 1.06, 1] }}
        transition={{ duration: PULSE_S, repeat: Infinity, ease: 'easeInOut' }}
      >
        <AgentBot
          size={variant === 'popover' ? 24 : 30}
          layoutId={withOrb ? orbLayoutId : undefined}
          label={t('webDesktop.agent.orbLabel')}
          testId={withOrb ? 'agent-orb' : 'agent-row-face'}
          face={{ mood: 'thinking', hue: identity.hue, eyes: identity.eyes }}
        />
      </motion.span>
      <div className="vq-bubble2 vq-bubble2--thinking" data-role="assistant" aria-live="polite">
        <span className="vq-shimmer-text">{t('webDesktop.agent.thinking')}</span>
      </div>
    </motion.div>
  );

  if (variant === 'popover') {
    return (
      <>
        <div className="vq-pop2__body" ref={threadRef}>
          {lines.length === 0 ? (
            <div className="vq-row" data-role="assistant">
              <span className="vq-row__avatar"><AgentBot size={24} label={t('webDesktop.agent.orbLabel')} testId="agent-row-face" face={{ mood: 'idle', hue: identity.hue, eyes: identity.eyes }} /></span>
              <div className="vq-bubble2" data-role="assistant">{t('webDesktop.agent.popHello')}</div>
            </div>
          ) : null}
          <AnimatePresence initial={false}>
            {lines.map((l) => bubble(l, false))}
            {thinking ? thinkingRow(false) : null}
          </AnimatePresence>
        </div>
        <div className="vq-pop2__foot">
          <div className="vq-pop2__label">{t('webDesktop.agent.quickActions')}</div>
          <SuggestionChips chips={chips} variant="compact" disabled={busy} onPick={(c) => submit(c.label, c.intent)} />
          {composer}
        </div>
      </>
    );
  }

  const shown = lines.slice(-6);
  const HERO_ORB = 'vq-hero-orb';

  // The input keeps one height on screen in every state: the greeting / thread fill the space
  // above it from the bottom up, the chips sit under it.
  return (
    <LayoutGroup id="vq-hero">
      <div ref={heroRef} className="vq-agent2" data-testid="desktop-agent" data-fresh={fresh || undefined}>
        <div className="vq-agent2__top">
          <AnimatePresence initial={false} mode="popLayout">
            {fresh ? (
              <motion.div
                key="hello"
                className="vq-agent2__hello"
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16, scale: 0.97 }}
                transition={{ type: 'spring', ...S.snappy }}
              >
                <div ref={anchorRef} className="vq-agent2__bot">
                  <AgentBot
                    size={heroSize}
                    layoutId={HERO_ORB}
                    halo
                    label={t('webDesktopLife.orbLabel', { agent: identity.name })}
                    onClick={() => inputRef.current?.focus()}
                    face={{ mood: heroFaceMood, hue: identity.hue, eyes: identity.eyes, followCursor: true, lookAt, progress: presence.progress, 'data-testid': 'agent-face' }}
                  />
                </div>
                <h1 className="vq-agent2__title">{name ? t(greetingKey(), { name, agent: identity.name }) : t('webDesktopLife.greet.noName', { agent: identity.name })}</h1>
                <p className="vq-agent2__sub" data-testid="agent-greeting-sub">
                  {todayParts.length ? t('webDesktopLife.sub.today', { list: todayParts.join(', ') }) : t('webDesktopLife.sub.calm')}
                </p>
              </motion.div>
            ) : (
              <motion.div
                key="thread"
                className="vq-agent2__thread"
                ref={threadRef}
                initial={{ opacity: 0 }}
                // The dock chat shows the same conversation: the centre steps back while it is open.
                animate={{ opacity: popOpen ? 0 : 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: motionTokens.duration.effects / 1000 }}
                aria-hidden={popOpen || undefined}
              >
                <AnimatePresence initial={false}>
                  {shown.map((l) => bubble(l, l.id === orbHost, HERO_ORB))}
                  {thinking ? thinkingRow(orbHost === 'thinking', HERO_ORB) : null}
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="vq-agent2__compose" ref={fresh ? undefined : anchorRef}>
          {!fresh ? <PresencePill /> : null}
          {composer}
          <SuggestionChips chips={chips} disabled={busy} onPick={(c) => submit(c.label, c.intent)} />
          {/* In a conversation the thread gets the room; the cards come back on a fresh start. */}
          {fresh ? <AwayCard onAsk={(q) => submit(q)} /> : null}
          {fresh ? <NudgeCard onAsk={(q) => submit(q)} /> : null}
        </div>
        <div className="vq-agent2__bottom" aria-hidden />
      </div>
      {mini}
    </LayoutGroup>
  );
}
