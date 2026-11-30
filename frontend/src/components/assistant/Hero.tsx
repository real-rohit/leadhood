'use client';

import { ActionIcon, Box, Button, Group, Indicator, Menu, Text, Tooltip } from '@mantine/core';
import {
  IconBolt,
  IconDotsVertical,
  IconLayoutSidebarRight,
  IconRocket,
  IconSpeakerphone,
  IconTrash,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useT } from '@/i18n/app';
import { desktopMotion } from '@/theme/tokens.generated';
import type { OrbState } from './AgentOrb';
import { AgentBot } from '@/components/desktop/face/AgentBot';
import type { FaceMood } from '@/components/desktop/face/AgentFace';
import { useAgentIdentity } from '@/components/desktop/agent/identity';

const S = desktopMotion.spring;
/** One shared layout id: the big robot in the hero and the small one in the corner are the same Veda. */
const VEDA_PAGE_BOT = 'vq-agent-page-bot';
const HERO_BOT = 104;
const DOCK_BOT = 44;

/** The page's state machine (listening / thinking / speaking / …) → the robot's face. */
export function moodFor(state: OrbState): FaceMood {
  switch (state) {
    case 'listening':
      return 'listening';
    case 'thinking':
      return 'thinking';
    case 'speaking':
      return 'speaking';
    case 'success':
      return 'success';
    case 'alert':
      return 'alert';
    case 'offline':
      return 'sleep';
    default:
      return 'idle';
  }
}

/**
 * Veda's place on the page: the hero slot. While less than half of it is in view (scrolled down,
 * in a desktop window or the page) Veda shrinks into a glowing circle at the top right
 * (<VedaDock>), and grows back into the middle when the member scrolls back up.
 */
export function useVedaDock(): { setSlot: (el: HTMLDivElement | null) => void; slot: HTMLDivElement | null; docked: boolean } {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    if (!slot || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setDocked(e.intersectionRatio < 0.5), { threshold: [0, 0.5, 1] });
    io.observe(slot);
    return () => io.disconnect();
  }, [slot]);
  return { setSlot, slot, docked };
}

/** The small glowing Veda pinned to the top right of the page while the hero is scrolled away. */
export function VedaDock({ docked, state, slot }: { docked: boolean; state: OrbState; slot: HTMLDivElement | null }) {
  const { t } = useT();
  const id = useAgentIdentity();
  return (
    <div className="vq-agent-dock">
      <AnimatePresence>
        {docked ? (
          <motion.div
            key="dock"
            className="vq-agent-dock__bot"
            data-mood={state}
            style={{ ['--dock-glow' as string]: `var(--mantine-color-${id.hue || 'primary'}-4)` }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', ...S.snappy }}
          >
            <AgentBot
              size={DOCK_BOT}
              layoutId={VEDA_PAGE_BOT}
              label={t('webAgent.dock.back', { agent: id.name })}
              testId="agent-page-dock"
              onClick={() => slot?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
              face={{ mood: moodFor(state), hue: id.hue, eyes: id.eyes }}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** Instructions v2 page (route renamed from /dashboard/agent/directives, which redirects). */
export const INSTRUCTIONS_HREF = '/dashboard/agent/instructions';
/** AI Brain page: Memory tab (rules section first). */
export const BRAIN_MEMORY_HREF = '/dashboard/agent/brain?tab=memory';
export const BRAIN_RULES_HREF = '/dashboard/agent/brain?tab=memory#rules';

export type HeroProps = {
  orbState: OrbState;
  greeting: string;
  /** Line under the greeting (listening / thinking / speaking / summary). */
  subtitle: string;
  /** "AI budget today: $x of $y used" (WS-A), null when no cap applies. */
  budgetLine?: string | null;
  listening: boolean;
  busy: boolean;
  canDirect: boolean;
  sttSupported: boolean;
  ttsSupported: boolean;
  speakerOn: boolean;
  autopilotLoading: boolean;
  canClear: boolean;
  /** Waiting items shown on the phone-width Agent tools button (approvals / unread AI team). */
  toolsCount?: number;
  onOrb: () => void;
  onAutopilot: () => void;
  onPowerHour: () => void;
  onGiveDirective: () => void;
  onToggleSpeaker: () => void;
  /** Phone width: open the Agent tools bottom sheet (settings, schedules, capabilities, AI Employees). */
  onOpenTools: () => void;
  onClear: () => void;
  /** Hero slot (useVedaDock): Veda leaves it for the corner while it is scrolled away. */
  setSlot: (el: HTMLDivElement | null) => void;
  docked: boolean;
};

/**
 * Top of the AI Agent page: orb, greeting, quick actions and the ⋯ menu (Clear chat). Agent
 * settings, schedules, capabilities and AI Employees live in the side panel (side/AgentSidePanel).
 */
export function Hero({ setSlot, ...p }: HeroProps) {
  const { t } = useT();
  const id = useAgentIdentity();
  return (
    <div className="vq-agent-hero" data-docked={p.docked || undefined}>
      {/* The slot keeps its size while Veda sits in the corner, so the page never jumps. */}
      <div ref={setSlot} className="vq-agent-hero__bot" style={{ width: HERO_BOT, height: HERO_BOT }}>
        {!p.docked ? (
          <AgentBot
            size={HERO_BOT}
            layoutId={VEDA_PAGE_BOT}
            halo
            label={p.listening ? t('webAgent.voice.stop') : t('webAgent.voice.talk')}
            testId="agent-page-bot"
            onClick={p.sttSupported ? p.onOrb : undefined}
            face={{ mood: moodFor(p.orbState), hue: id.hue, eyes: id.eyes, followCursor: true }}
          />
        ) : null}
      </div>
      <Box className="vq-agent-hero__text" style={{ minWidth: 0 }}>
        <div className="vq-agent-greeting">{p.greeting}</div>
        <Text c="dimmed" size="sm" mt={4}>
          {p.subtitle}
        </Text>
        {p.budgetLine ? (
          <Text c="dimmed" size="xs" mt={2}>
            {p.budgetLine}
          </Text>
        ) : null}
      </Box>
      <Group gap={4} wrap="wrap" className="vq-agent-hero__actions">
        <Tooltip label={t('webAgent.autopilot.buttonHint')}>
          <Button
            visibleFrom="sm"
            variant="light"
            color="success"
            radius="xl"
            size="compact-md"
            leftSection={<IconRocket size={16} />}
            loading={p.autopilotLoading}
            disabled={p.busy}
            onClick={p.onAutopilot}
          >
            {t('webAgent.autopilot.button')}
          </Button>
        </Tooltip>
        <Tooltip label={t('webAgent.autopilot.buttonHint')}>
          <ActionIcon
            hiddenFrom="sm"
            variant="light"
            color="success"
            size="lg"
            radius="xl"
            loading={p.autopilotLoading}
            disabled={p.busy}
            onClick={p.onAutopilot}
            aria-label={t('webAgent.autopilot.button')}
          >
            <IconRocket size={18} />
          </ActionIcon>
        </Tooltip>
        <Button
          visibleFrom="sm"
          variant="light"
          color="accent"
          radius="xl"
          size="compact-md"
          leftSection={<IconBolt size={16} />}
          onClick={p.onPowerHour}
        >
          {t('webAgent.power.button')}
        </Button>
        <Tooltip label={t('webAgent.power.button')}>
          <ActionIcon
            hiddenFrom="sm"
            variant="light"
            color="accent"
            size="lg"
            radius="xl"
            onClick={p.onPowerHour}
            aria-label={t('webAgent.power.button')}
          >
            <IconBolt size={18} />
          </ActionIcon>
        </Tooltip>
        {p.canDirect ? (
          <Tooltip label={t('webAgent.directive.give')}>
            <ActionIcon
              variant="light"
              size="lg"
              radius="xl"
              onClick={p.onGiveDirective}
              aria-label={t('webAgent.directive.give')}
            >
              <IconSpeakerphone size={18} />
            </ActionIcon>
          </Tooltip>
        ) : null}
        {p.ttsSupported ? (
          <Tooltip label={p.speakerOn ? t('webAgent.voice.speakerOff') : t('webAgent.voice.speakerOn')}>
            <ActionIcon
              variant={p.speakerOn ? 'light' : 'subtle'}
              color={p.speakerOn ? 'primary' : 'neutral'}
              size="lg"
              radius="xl"
              aria-label={p.speakerOn ? t('webAgent.voice.speakerOff') : t('webAgent.voice.speakerOn')}
              onClick={p.onToggleSpeaker}
            >
              {p.speakerOn ? <IconVolume size={18} /> : <IconVolumeOff size={18} />}
            </ActionIcon>
          </Tooltip>
        ) : null}
        <Tooltip label={t('webAgentPanel.open')}>
          <Indicator hiddenFrom="md" disabled={!p.toolsCount} label={p.toolsCount} size={16} color="warning" offset={4}>
            <ActionIcon variant="light" size="lg" radius="xl" onClick={p.onOpenTools} aria-label={t('webAgentPanel.open')}>
              <IconLayoutSidebarRight size={18} />
            </ActionIcon>
          </Indicator>
        </Tooltip>
        <Menu position="bottom-end" shadow="md" withinPortal>
          <Menu.Target>
            <ActionIcon variant="subtle" color="neutral" size="lg" radius="xl" aria-label={t('webAgent.common.more')}>
              <IconDotsVertical size={18} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item color="danger" leftSection={<IconTrash size={16} />} onClick={p.onClear} disabled={!p.canClear}>
              {t('webAgent.menu.clear')}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
    </div>
  );
}
