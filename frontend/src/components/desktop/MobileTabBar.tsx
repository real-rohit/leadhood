'use client';

/** Phones: the dock becomes a tab bar — two pins, the Agent in the centre, Apps (Launchpad) and Settings. No magnification. */
import { motion } from 'motion/react';
import { desktopMotion } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { AppIcon } from './AppIcon';
import { useDesktopStore } from './desktopStore';
import type { AppItem } from './useAppRegistry';
import { AppArt } from './icons';

export function MobileTabBar({ apps, settingsApp, activeAppId, onOpen }: { apps: AppItem[]; settingsApp: AppItem; activeAppId: string | null; onOpen: (app: AppItem, el: HTMLElement | null) => void }) {
  const { t } = useT();
  const pins = useDesktopStore((s) => s.pins);
  const setLaunchpad = useDesktopStore((s) => s.setLaunchpad);
  const launchpadOpen = useDesktopStore((s) => s.launchpadOpen);
  const setChat = useDesktopStore((s) => s.setDockChat);
  const chatOpen = useDesktopStore((s) => s.dockChatOpen);
  const byId = new Map(apps.map((a) => [a.id, a]));
  const first = pins.map((id) => byId.get(id)).filter((a): a is AppItem => Boolean(a) && a!.id !== 'settings' && a!.id !== 'agent').slice(0, 2);

  const tab = (key: string, label: string, icon: React.ReactNode, onClick: (el: HTMLElement) => void, opts: { center?: boolean; active?: boolean; tone?: AppItem['tone']; kind?: 'agent' | 'launchpad' } = {}) => (
    <motion.button
      key={key}
      type="button"
      className="vq-tab"
      data-center={opts.center ? 'true' : undefined}
      data-active={opts.active ? 'true' : undefined}
      aria-label={label}
      whileTap={{ scale: 0.9 }}
      transition={{ type: 'spring', ...desktopMotion.spring.press }}
      onClick={(e) => onClick(e.currentTarget)}
    >
      <AppIcon tone={opts.tone} kind={opts.kind} size={32}>
        {icon}
      </AppIcon>
      {/* short labels on one baseline: the first word of an app's name ("Leads", "Dashboard") */}
      <span>{label.split(/\s+/)[0]}</span>
    </motion.button>
  );

  return (
    <nav className="vq-tabbar vq-glass" aria-label={t('webDesktop.dock.label')} data-testid="mobile-tabbar">
      {first[0] ? tab(first[0].id, first[0].label, first[0].renderIcon(20), (el) => onOpen(first[0], el), { tone: first[0].tone, active: activeAppId === first[0].id }) : <span />}
      {first[1] ? tab(first[1].id, first[1].label, first[1].renderIcon(20), (el) => onOpen(first[1], el), { tone: first[1].tone, active: activeAppId === first[1].id }) : <span />}
      {tab('agent', t('webDesktop.dock.agent'), <AppArt id="agent" />, () => setChat(!chatOpen), { center: true, kind: 'agent' })}
      {tab('launchpad', t('webDesktop.tab.apps'), <AppArt id="launchpad" />, () => setLaunchpad(!launchpadOpen), { kind: 'launchpad', active: launchpadOpen })}
      {tab('settings', settingsApp.label, settingsApp.renderIcon(20), (el) => onOpen(settingsApp, el), { tone: 'neutral', active: activeAppId === 'settings' })}
    </nav>
  );
}
