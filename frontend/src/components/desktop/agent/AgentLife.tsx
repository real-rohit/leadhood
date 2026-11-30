'use client';

/**
 * The agent's presence around the desktop: the "what I'm doing" pill, the welcome-back summary,
 * one polite nudge at a time, live action cards (what, for whom, undo) and spoken replies.
 * Everything speaks in the agent's own voice ({agent} from identity.ts) through i18n.
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { IconArrowBackUp, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { AssistantService as assistantService, type WatchItem } from '@/services/assistant.service';
import { useActionCards } from './actionCards';
import { useSpeechSynthesis, speakableText } from '@/components/assistant/voice';
import { desktopMotion } from '@/theme/tokens.generated';
import { AgentFace } from '../face/AgentFace';
import { faceSignal } from '../face/faceSignal';
import { setPrefs, usePrefsStore } from '../prefs/sync';
import { useAgentIdentity } from './identity';
import { useAgentNudges, useAwaySummary, useLastSeen, usePresence, type AwaySummary } from './presence';
import { useDesktopChat } from './agentChat';
import { orbSignal } from './orbSignal';
import { useFollowupsSummary, useTodaySnapshot } from '../widgets/data';
import '../face/face.css';

const S = desktopMotion.spring;

/* ------------------------------------------------------------------ presence pill */

export function PresencePill({ compact = false }: { compact?: boolean }) {
  const { t } = useT();
  const id = useAgentIdentity();
  const p = usePresence();
  const text = p.line ? t(p.line.key as AppKey, { agent: id.name, ...(p.line.params ?? {}) }) : id.name;
  return (
    <span className="vq-presence" data-mood={p.mood} data-testid="agent-presence" aria-live="polite" title={text}>
      <AgentFace mood={p.mood} hue={id.hue} eyes={id.eyes} size={compact ? 20 : 24} disc progress={p.progress} />
      {compact ? null : <span className="vq-presence__text">{text}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ welcome back */

function awayLine(s: AwaySummary, t: ReturnType<typeof useT>['t']): string {
  const parts: string[] = [];
  if (s.replied) parts.push(s.replied === 1 ? t('webDesktopLife.away.repliedOne') : t('webDesktopLife.away.replied', { n: s.replied }));
  if (s.followups) parts.push(s.followups === 1 ? t('webDesktopLife.away.followupsOne') : t('webDesktopLife.away.followups', { n: s.followups }));
  if (s.tasks) parts.push(s.tasks === 1 ? t('webDesktopLife.away.tasksOne') : t('webDesktopLife.away.tasks', { n: s.tasks }));
  if (s.other) parts.push(s.other === 1 ? t('webDesktopLife.away.otherOne') : t('webDesktopLife.away.other', { n: s.other }));
  return parts.join(', ');
}

export function AwayCard({ onAsk }: { onAsk: (prompt: string) => void }) {
  const { t } = useT();
  const id = useAgentIdentity();
  const name = useAuthStore((s) => s.userProfile?.name?.split(' ')[0] ?? '');
  const { awaySince, back } = useLastSeen();
  const away = useAwaySummary(awaySince);
  const [hidden, setHidden] = useState(false);
  // Perk up when they come back.
  useEffect(() => {
    if (back) faceSignal.emit({ kind: 'perk' });
    setHidden(false);
  }, [back]);
  const s = away.data;
  if (hidden || !s || (!s.replied && !s.followups && !s.tasks && !s.other && !s.needsOk)) return null;
  const did = awayLine(s, t);
  return (
    <motion.div className="vq-card vq-card--life" data-testid="agent-away" initial={{ opacity: 0.9, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', ...S.snappy }}>
      <AgentFace mood={s.needsOk ? 'alert' : 'success'} hue={id.hue} eyes={id.eyes} size={30} disc />
      <div className="vq-card__body">
        <div className="vq-card__title">{name ? t('webDesktopLife.away.title', { name }) : t('webDesktopLife.away.titleNoName')}</div>
        <div>
          {did ? t('webDesktopLife.away.body', { did }) : null}
          {s.needsOk ? ` ${s.needsOk === 1 ? t('webDesktopLife.away.needsOkOne') : t('webDesktopLife.away.needsOk', { n: s.needsOk })}` : null}
        </div>
        <div className="vq-card__actions">
          <button type="button" className="vq-doit" onClick={() => onAsk(t('webDesktopLife.away.ask'))} data-testid="agent-away-show">
            {t('webDesktopLife.away.show')}
          </button>
        </div>
      </div>
      <button type="button" className="vq-card__x" aria-label={t('webDesktopLife.dismiss')} onClick={() => setHidden(true)}>
        <IconX size={14} />
      </button>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ one polite nudge */

const ORDER: Record<string, number> = { critical: 0, urgent: 1, important: 2, info: 3 };

export function NudgeCard({ onAsk }: { onAsk: (prompt: string) => void }) {
  const { t } = useT();
  const id = useAgentIdentity();
  const quiet = usePrefsStore((s) => s.effective.notifications?.agentNudges === false);
  const nudges = useAgentNudges(!quiet);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const top: WatchItem | undefined = [...(nudges.data?.items ?? [])]
    .filter((n) => !gone.has(n.key))
    .sort((a, b) => (ORDER[a.urgency] ?? 9) - (ORDER[b.urgency] ?? 9))[0];
  const prevKey = useRef<string | null>(null);
  // A new nudge: the face glances at it.
  useEffect(() => {
    if (top?.key && top.key !== prevKey.current) {
      prevKey.current = top.key;
      const el = document.querySelector('[data-testid="agent-nudge"]');
      window.setTimeout(() => faceSignal.glanceAt(el), 200);
    }
  }, [top?.key]);
  if (quiet || !top) return null;
  const dismiss = () => {
    setGone((g) => new Set(g).add(top.key));
    void assistantService.snoozeNudge(top.key, 24 * 60).catch(() => undefined);
  };
  return (
    <motion.div className="vq-card vq-card--life" data-testid="agent-nudge" initial={{ opacity: 0.9, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', ...S.snappy }}>
      <AgentFace mood={top.urgency === 'critical' || top.urgency === 'urgent' ? 'alert' : 'idle'} hue={id.hue} eyes={id.eyes} size={30} disc />
      <div className="vq-card__body">
        <div className="vq-card__title">{top.kindLabel || t('webDesktopLife.nudge.title')}</div>
        <div>{top.title}</div>
        <div className="vq-card__actions">
          <button type="button" className="vq-doit" onClick={() => onAsk(t('webDesktopLife.nudge.ask', { what: top.title }))} data-testid="agent-nudge-do">
            {t('webDesktopLife.nudge.do')}
          </button>
          <button type="button" className="vq-doit" onClick={() => setPrefs({ notifications: { agentNudges: false } })} data-testid="agent-nudge-quiet">
            {t('webDesktopLife.nudge.quiet')}
          </button>
        </div>
      </div>
      <button type="button" className="vq-card__x" aria-label={t('webDesktopLife.dismiss')} onClick={dismiss} data-testid="agent-nudge-dismiss">
        <IconX size={14} />
      </button>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ live action cards */

export function ActionCards() {
  const { t } = useT();
  const id = useAgentIdentity();
  const cards = useActionCards((s) => s.cards);
  const drop = useActionCards((s) => s.drop);
  return (
    <div className="vq-acts" aria-live="polite">
      <AnimatePresence initial={false}>
        {cards.map((c) => (
          <motion.div key={c.id} className="vq-act" data-kind={c.kind} data-testid="agent-action-card" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ type: 'spring', ...S.snappy }}>
            <AgentFace mood={c.kind === 'error' ? 'alert' : 'success'} hue={id.hue} eyes={id.eyes} size={26} disc />
            <div className="vq-act__text">
              <div>{c.text}</div>
              {c.who ? <div className="vq-act__who">{t('webDesktopLife.card.for', { who: c.who })}</div> : null}
            </div>
            {c.undo ? (
              <button
                type="button"
                className="vq-doit"
                onClick={async () => {
                  drop(c.id);
                  try {
                    await c.undo?.();
                  } catch {
                    useActionCards.getState().push({ kind: 'error', text: t('webDesktopLife.card.undoFailed', { agent: id.name }) });
                  }
                }}
                data-testid="agent-action-undo"
              >
                <IconArrowBackUp size={14} />
                {t('webDesktopCustomize.plan.undo')}
              </button>
            ) : null}
            <button type="button" className="vq-card__x" aria-label={t('webDesktopLife.dismiss')} onClick={() => drop(c.id)}>
              <IconX size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ spoken replies + small life */

/** Reads each finished answer aloud when the member switched spoken replies on. */
export function useSpokenReplies() {
  const on = usePrefsStore((s) => !!s.effective.quick?.speakReplies);
  const { speak, cancel, supported } = useSpeechSynthesis();
  const { locale } = useT();
  const lines = useDesktopChat((s) => s.lines);
  const spoken = useRef<string | null>(null);
  useEffect(() => {
    if (!on || !supported) return;
    const last = [...lines].reverse().find((l) => l.role === 'assistant');
    if (!last || last.streaming || last.plan || spoken.current === last.id) return;
    spoken.current = last.id;
    speak(speakableText(last.text), locale || 'en-IN');
  }, [lines, on, supported, speak, locale]);
  useEffect(() => () => cancel(), [cancel]);
}

/**
 * Reactions to real events: a lead won today → a happy face; follow-ups going overdue → a concerned
 * glance at what needs you. Read from the same numbers the widgets poll (no extra requests).
 */
export function useEventReactions() {
  const won = useTodaySnapshot().data?.pulse?.wonToday;
  const late = useFollowupsSummary().data?.overdue;
  const prev = useRef<{ won?: number; late?: number }>({});
  useEffect(() => {
    const p = prev.current;
    if (typeof won === 'number' && typeof p.won === 'number' && won > p.won) orbSignal.settle(2400);
    if (typeof late === 'number' && typeof p.late === 'number' && late > p.late) {
      faceSignal.glanceAt(document.querySelector('[data-testid="agent-nudge"]') ?? document.querySelector('[data-testid="tray-presence"]'));
    }
    prev.current = { won, late };
  }, [won, late]);
}

/** Idle life: a yawn now and then late at night, a nod when an ask is sent. */
export function useFaceLife() {
  const lines = useDesktopChat((s) => s.lines);
  const count = useRef(lines.length);
  useEffect(() => {
    const last = lines[lines.length - 1];
    if (lines.length > count.current && last?.role === 'user') faceSignal.emit({ kind: 'nod' });
    count.current = lines.length;
  }, [lines]);
  useEffect(() => {
    const id = window.setInterval(() => {
      const h = new Date().getHours();
      if ((h >= 23 || h < 5) && Math.random() < 0.3) faceSignal.emit({ kind: 'yawn' });
    }, 90_000);
    return () => window.clearInterval(id);
  }, []);
}
