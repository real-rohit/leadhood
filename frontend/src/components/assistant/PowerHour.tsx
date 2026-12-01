'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Avatar,
  Badge,
  Box,
  Button,
  CopyButton,
  Group,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Tooltip,
} from '@mantine/core';
import {
  IconBolt,
  IconCheck,
  IconCopy,
  IconFlame,
  IconMoodSmile,
  IconPhone,
  IconPhoneCall,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerSkipForward,
  IconRefresh,
  IconTrophy,
  IconX,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import {
  AssistantService,
  type AssistantMessage,
  type LeadCard,
} from '@/services/assistant.service';
import { CALL_OUTCOMES } from './CallModal';
import { celebrate } from './celebrate';
import { useMotionMs } from './motion';
import { tapSound } from './sounds';
import { formatClock } from './VoiceNote';
import { telHref } from './links';

/** sessionStorage: an in-progress Power Hour (a reload resumes it). */
export const POWER_HOUR_KEY = 'vq.agent.powerHour';
const DURATION_MS = 60 * 60 * 1000;
const RING_R = 90;
const RING_C = 2 * Math.PI * RING_R;

type Current = { lead: LeadCard; brief?: string | null };

type Session = {
  startedAt: number;
  pausedAt: number | null;
  pausedTotal: number;
  phase: 'running' | 'summary';
  endedAt?: number | null;
  timeUp?: boolean;
  done: number;
  calls: number;
  interested: number;
  followups: number;
  streak: number;
  bestStreak: number;
  current: Current | null;
  /** Call tapped for the current lead. */
  dialed: boolean;
};

function newSession(): Session {
  return {
    startedAt: Date.now(),
    pausedAt: null,
    pausedTotal: 0,
    phase: 'running',
    done: 0,
    calls: 0,
    interested: 0,
    followups: 0,
    streak: 0,
    bestStreak: 0,
    current: null,
    dialed: false,
  };
}

function readSession(): Session | null {
  try {
    const raw = window.sessionStorage.getItem(POWER_HOUR_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    return typeof s?.startedAt === 'number' ? s : null;
  } catch {
    return null;
  }
}

function writeSession(s: Session | null) {
  try {
    if (s) window.sessionStorage.setItem(POWER_HOUR_KEY, JSON.stringify(s));
    else window.sessionStorage.removeItem(POWER_HOUR_KEY);
  } catch {
    /* storage blocked: the hour just won't survive a reload */
  }
}

/** A Power Hour is running in this tab (AgentScreen reopens it after a reload). */
export function hasActivePowerHour(): boolean {
  if (typeof window === 'undefined') return false;
  const s = readSession();
  return Boolean(s && s.phase === 'running');
}

function activeMs(s: Session, now: number): number {
  const end = s.phase === 'summary' && s.endedAt ? s.endedAt : now;
  const paused = s.pausedTotal + (s.pausedAt ? end - s.pausedAt : 0);
  return Math.max(0, Math.min(DURATION_MS, end - s.startedAt - paused));
}

/** The lead the agent offered: a focus card first, else a pre-call card, else the first of a list. */
function leadFrom(msgs: AssistantMessage[]): Current | null {
  const blocks = msgs.filter((m) => m.role === 'assistant').flatMap((m) => m.blocks);
  for (const b of blocks) if (b.type === 'lead') return { lead: b.lead, brief: b.brief ?? null };
  for (const b of blocks) if (b.type === 'call') return { lead: b.lead, brief: b.brief ?? null };
  for (const b of blocks) if (b.type === 'leads' && b.leads.length) return { lead: b.leads[0], brief: null };
  return null;
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?'
  );
}

function Stat({ label, value }: { label: AppKey; value: number }) {
  const { t } = useT();
  const [bump, setBump] = useState(false);
  const prev = useRef(value);
  useEffect(() => {
    if (value > prev.current) {
      setBump(true);
      const id = window.setTimeout(() => setBump(false), 450);
      prev.current = value;
      return () => window.clearTimeout(id);
    }
    prev.current = value;
  }, [value]);
  return (
    <div className={bump ? 'vq-stat is-bump' : 'vq-stat'}>
      <div className="vq-stat__value">{value}</div>
      <Text size="xs" c="dimmed" fw={600}>
        {t(label)}
      </Text>
    </div>
  );
}

/**
 * Power Hour (CONTRACT §10): a focused full-screen hour. Loop: ask the agent for the
 * next lead → show it big → Call → outcome (call_ended event) → next lead, until the
 * 60 minutes run out or the member ends it. Client-only; uses the existing APIs.
 */
export function PowerHour({
  opened,
  onClose,
  onMessages,
}: {
  opened: boolean;
  onClose: () => void;
  /** Messages the hour added to the agent thread (merged in when it closes). */
  onMessages?: (messages: AssistantMessage[]) => void;
}) {
  const { t, locale } = useT();
  const fadeMs = useMotionMs('effects');
  const [session, setSession] = useState<Session | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const collected = useRef<AssistantMessage[]>([]);
  const fetching = useRef(false);

  const update = useCallback((fn: (s: Session) => Session) => {
    setSession((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      writeSession(next);
      return next;
    });
  }, []);

  const fetchNext = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    setLoading(true);
    setEmpty(null);
    setNote('');
    try {
      const res = await AssistantService.chat({ text: t('webAgent.ask.next') });
      const msgs = res.messages ?? [];
      collected.current.push(...msgs);
      const next = leadFrom(msgs);
      if (next) {
        update((s) => ({ ...s, current: next, dialed: false }));
      } else {
        update((s) => ({ ...s, current: null, dialed: false }));
        const said = msgs
          .filter((m) => m.role === 'assistant')
          .map((m) => m.text)
          .filter(Boolean)
          .join(' ');
        setEmpty(said || t('webAgent.power.emptyBody'));
      }
    } catch (err) {
      setEmpty(err instanceof Error ? err.message : t('webAgent.power.failed'));
    } finally {
      fetching.current = false;
      setLoading(false);
    }
  }, [t, update]);

  // Open: resume the saved hour or start a new one.
  useEffect(() => {
    if (!opened) return;
    const saved = readSession();
    const s = saved ?? newSession();
    writeSession(s);
    setSession(s);
    setNow(Date.now());
    setEmpty(null);
    setSaving(null);
    collected.current = [];
    if (s.phase === 'running' && !s.current) void fetchNext();
    // fetchNext is stable for a given language; only (re)opening should start the hour.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  // Clock.
  useEffect(() => {
    if (!opened || session?.phase !== 'running') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [opened, session?.phase]);

  const finish = useCallback(
    (timeUp: boolean) => {
      let wins = 0;
      update((s) => {
        wins = s.done;
        const end = Date.now();
        return {
          ...s,
          phase: 'summary',
          endedAt: end,
          timeUp,
          pausedTotal: s.pausedTotal + (s.pausedAt ? end - s.pausedAt : 0),
          pausedAt: null,
        };
      });
      window.setTimeout(() => {
        if (wins > 0) celebrate({ size: 'big' });
      }, 250);
    },
    [update],
  );

  const remaining = session ? DURATION_MS - activeMs(session, now) : DURATION_MS;
  useEffect(() => {
    if (session?.phase === 'running' && !session.pausedAt && remaining <= 0) finish(true);
  }, [remaining, session?.phase, session?.pausedAt, finish]);

  const close = () => {
    writeSession(null);
    if (collected.current.length) onMessages?.(collected.current);
    collected.current = [];
    setSession(null);
    onClose();
  };

  const togglePause = () =>
    update((s) =>
      s.pausedAt
        ? { ...s, pausedTotal: s.pausedTotal + (Date.now() - s.pausedAt), pausedAt: null }
        : { ...s, pausedAt: Date.now() },
    );

  const dial = () => update((s) => ({ ...s, calls: s.calls + 1, dialed: true }));

  const pick = async (outcome: string) => {
    const cur = session?.current;
    if (!cur) return;
    // Own tap on an outcome chip: soft sound now (Sounds switch), confetti only for a win.
    tapSound('commit');
    setSaving(outcome);
    try {
      const res = await AssistantService.event({
        type: 'call_ended',
        leadId: cur.lead.id,
        ...(cur.lead.conversationId ? { conversationId: cur.lead.conversationId } : {}),
        detail: note.trim() ? `${outcome}: ${note.trim()}` : outcome,
      });
      collected.current.push(...(res.messages ?? []));
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
      setSaving(null);
      return;
    }
    if (outcome === 'interested') celebrate({ id: `call:${cur.lead.id}` });
    update((s) => {
      const streak = s.streak + 1;
      return {
        ...s,
        done: s.done + 1,
        calls: s.dialed ? s.calls : s.calls + 1,
        interested: s.interested + (outcome === 'interested' ? 1 : 0),
        followups: s.followups + (outcome === 'call_back' ? 1 : 0),
        streak,
        bestStreak: Math.max(s.bestStreak, streak),
        current: null,
        dialed: false,
      };
    });
    setSaving(null);
    void fetchNext();
  };

  const skip = () => {
    update((s) => ({ ...s, streak: 0, current: null, dialed: false }));
    void fetchNext();
  };

  if (!session) {
    return (
      <Modal opened={opened} onClose={close} fullScreen withCloseButton={false}>
        <Box py={80} ta="center">
          <Loader />
        </Box>
      </Modal>
    );
  }

  const paused = Boolean(session.pausedAt);
  const fraction = Math.max(0, remaining) / DURATION_MS;
  const lead = session.current?.lead ?? null;
  const brief = session.current?.brief || lead?.reason || null;
  const phone = lead?.phone?.trim() || '';
  const hot = session.streak >= 3;

  const summary = session.phase === 'summary';

  return (
    <Modal
      opened={opened}
      onClose={() => (summary ? close() : togglePause())}
      fullScreen
      withCloseButton={false}
      closeOnEscape={summary}
      padding={0}
      transitionProps={{ transition: 'fade', duration: fadeMs }}
      styles={{ body: { padding: 0 } }}
      aria-label={t('webAgent.power.title')}
    >
      <div className="vq-power">
        <div className="vq-power__top">
          <IconBolt size={22} color="var(--color-action-primary)" />
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Text fw={800} size="lg" lh={1.1}>
              {t('webAgent.power.title')}
            </Text>
            <Text size="xs" c="dimmed" truncate>
              {t('webAgent.power.tagline')}
            </Text>
          </Box>
          {summary ? (
            <ActionIcon variant="subtle" color="neutral" size="lg" radius="xl" onClick={close} aria-label={t('webAgent.power.close')}>
              <IconX size={18} />
            </ActionIcon>
          ) : (
            <Group gap={8} wrap="nowrap">
              <Button
                variant="light"
                color="neutral"
                radius="xl"
                size="sm"
                leftSection={paused ? <IconPlayerPlay size={16} /> : <IconPlayerPause size={16} />}
                onClick={togglePause}
              >
                {paused ? t('webAgent.power.resume') : t('webAgent.power.pause')}
              </Button>
              <Button variant="light" color="danger" radius="xl" size="sm" onClick={() => finish(false)}>
                {t('webAgent.power.end')}
              </Button>
            </Group>
          )}
        </div>

        {summary ? (
          <div className="vq-power__summary" style={{ marginInline: 16 }}>
            <Stack align="center" gap="sm">
              <IconTrophy size={48} color="var(--color-hud-gold)" />
              <Text fw={800} size="xl">
                {t('webAgent.power.summaryTitle')}
              </Text>
              <Text c="dimmed" size="sm">
                {session.timeUp ? t('webAgent.power.summaryTimeUp') : t('webAgent.power.summaryBody')}
              </Text>
              <SimpleGrid cols={2} spacing={8} w="100%" mt="xs">
                <div className="vq-stat">
                  <div className="vq-stat__value">{formatClock(activeMs(session, now) / 1000)}</div>
                  <Text size="xs" c="dimmed" fw={600}>
                    {t('webAgent.power.timeSpent')}
                  </Text>
                </div>
                <Stat label="webAgent.power.calls" value={session.calls} />
                <Stat label="webAgent.power.interested" value={session.interested} />
                <Stat label="webAgent.power.followups" value={session.followups} />
                <Stat label="webAgent.power.leadsDone" value={session.done} />
                <Stat label="webAgent.power.bestStreak" value={session.bestStreak} />
              </SimpleGrid>
              <Button mt="md" radius="xl" size="md" onClick={close}>
                {t('webAgent.power.close')}
              </Button>
            </Stack>
          </div>
        ) : (
          <div className="vq-power__main">
            <div className="vq-power__side">
              <div className={`vq-ring${paused ? ' is-paused' : fraction < 0.1 ? ' is-low' : ''}`}>
                <svg viewBox="0 0 200 200" aria-hidden>
                  <circle className="vq-ring__track" cx="100" cy="100" r={RING_R} strokeWidth="10" />
                  <circle
                    className="vq-ring__bar"
                    cx="100"
                    cy="100"
                    r={RING_R}
                    strokeWidth="10"
                    strokeDasharray={RING_C}
                    strokeDashoffset={RING_C * (1 - fraction)}
                  />
                </svg>
                <div className="vq-ring__label" role="timer" aria-live="off">
                  <span className="vq-ring__time">{formatClock(Math.max(0, remaining) / 1000)}</span>
                  <Text size="xs" c="dimmed" fw={600}>
                    {paused ? t('webAgent.power.paused') : t('webAgent.power.left')}
                  </Text>
                </div>
              </div>
              <span className={`vq-flame ${hot ? 'is-hot' : session.streak ? '' : 'is-cold'}`}>
                <IconFlame size={18} />
                {t('webAgent.power.streak', { n: session.streak })}
              </span>
              <div className="vq-power__stats">
                <Stat label="webAgent.power.leadsDone" value={session.done} />
                <Stat label="webAgent.power.calls" value={session.calls} />
                <Stat label="webAgent.power.interested" value={session.interested} />
                <Stat label="webAgent.power.followups" value={session.followups} />
              </div>
            </div>

            <div>
              {loading ? (
                <div className="vq-power__lead">
                  <Group gap="sm">
                    <Loader size="sm" type="dots" />
                    <Text c="dimmed">{t('webAgent.power.finding')}</Text>
                  </Group>
                </div>
              ) : lead ? (
                <div className="vq-power__lead" key={lead.id}>
                  <Stack gap="md">
                    <Group wrap="nowrap" align="flex-start" gap="md">
                      <Avatar size={64} radius="xl" color="primary">
                        {initials(lead.name)}
                      </Avatar>
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <div className="vq-power__name">{lead.name}</div>
                        <Group gap={6} mt={4}>
                          {lead.stage ? (
                            <Badge variant="light" color="primary">
                              {lead.stage}
                            </Badge>
                          ) : null}
                          <Text size="sm" c="dimmed">
                            {[phone, [lead.city, lead.country].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
                          </Text>
                        </Group>
                      </Box>
                    </Group>

                    {brief ? (
                      <div className="vq-power__brief">
                        <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={2}>
                          {t('webAgent.call.brief')}
                        </Text>
                        <Text size="md" style={{ whiteSpace: 'pre-wrap' }}>
                          {brief}
                        </Text>
                      </div>
                    ) : null}

                    {lead.productInterest || lead.lastMessage ? (
                      <Stack gap={4}>
                        {lead.productInterest ? (
                          <Text size="sm">
                            <Text span c="dimmed">
                              {t('webAgent.lead.interest')}:{' '}
                            </Text>
                            {lead.productInterest}
                          </Text>
                        ) : null}
                        {lead.lastMessage ? (
                          <Text size="sm" lineClamp={3}>
                            <Text span c="dimmed">
                              {t('webAgent.lead.lastMessage')}
                              {lead.lastMessageAt
                                ? ` (${new Date(lead.lastMessageAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })})`
                                : ''}
                              :{' '}
                            </Text>
                            {lead.lastMessage}
                          </Text>
                        ) : null}
                      </Stack>
                    ) : null}

                    <Group gap={8} grow>
                      <Button
                        component="a"
                        href={phone ? telHref(phone) : undefined}
                        size="lg"
                        radius="xl"
                        color="success"
                        disabled={!phone || paused}
                        leftSection={session.dialed ? <IconCheck size={20} /> : <IconPhoneCall size={20} />}
                        onClick={dial}
                      >
                        {session.dialed ? t('webAgent.power.dialed') : t('webAgent.call.dial')}
                      </Button>
                      {phone ? (
                        <CopyButton value={phone}>
                          {({ copied, copy }) => (
                            <Button
                              size="lg"
                              radius="xl"
                              variant="light"
                              color={copied ? 'success' : 'neutral'}
                              leftSection={copied ? <IconCheck size={18} /> : <IconCopy size={18} />}
                              disabled={paused}
                              onClick={() => {
                                copy();
                                if (!session.dialed) dial();
                              }}
                            >
                              {copied ? t('webAgent.call.copied') : t('webAgent.call.copyNumber')}
                            </Button>
                          )}
                        </CopyButton>
                      ) : null}
                    </Group>

                    <Stack gap={8}>
                      <Group gap={6}>
                        <IconPhone size={16} />
                        <Text fw={600} size="sm">
                          {t('webAgent.call.howDidItGo')}
                        </Text>
                      </Group>
                      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing={8}>
                        {CALL_OUTCOMES.map((o) => (
                          <Button
                            key={o.id}
                            variant={o.id === 'interested' ? 'filled' : 'light'}
                            color={o.color}
                            radius="md"
                            h="auto"
                            mih={40}
                            py={6}
                            styles={{ label: { whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.2 } }}
                            leftSection={o.id === 'interested' ? <IconMoodSmile size={16} /> : undefined}
                            loading={saving === o.id}
                            disabled={paused || (saving !== null && saving !== o.id)}
                            onClick={() => void pick(o.id)}
                          >
                            {t(o.label)}
                          </Button>
                        ))}
                      </SimpleGrid>
                      <Textarea
                        placeholder={t('webAgent.call.notePlaceholder')}
                        autosize
                        minRows={1}
                        maxRows={3}
                        value={note}
                        onChange={(e) => setNote(e.currentTarget.value)}
                      />
                    </Stack>

                    <Group justify="flex-end">
                      <Tooltip label={t('webAgent.ask.next')}>
                        <Button
                          variant="subtle"
                          color="neutral"
                          rightSection={<IconPlayerSkipForward size={16} />}
                          disabled={saving !== null}
                          onClick={skip}
                        >
                          {t('webAgent.power.skip')}
                        </Button>
                      </Tooltip>
                    </Group>
                  </Stack>
                </div>
              ) : (
                <div className="vq-power__lead">
                  <Stack align="center" ta="center" gap="sm" py="lg">
                    <IconTrophy size={40} color="var(--color-hud-gold)" />
                    <Text fw={700} size="lg">
                      {t('webAgent.power.emptyTitle')}
                    </Text>
                    <Text c="dimmed" size="sm" maw={460} style={{ whiteSpace: 'pre-wrap' }}>
                      {empty || t('webAgent.power.emptyBody')}
                    </Text>
                    <Group>
                      <Button variant="light" radius="xl" leftSection={<IconRefresh size={16} />} onClick={() => void fetchNext()}>
                        {t('webAgent.power.tryAgain')}
                      </Button>
                      <Button radius="xl" color="danger" variant="light" onClick={() => finish(false)}>
                        {t('webAgent.power.end')}
                      </Button>
                    </Group>
                  </Stack>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
