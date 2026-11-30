'use client';

/**
 * One right-hand slot with two tabs, AI and Details (spec §4.3). At shell ≥ 1150 px it is a plain
 * `<aside>` column — no modal, no focus trap, no click-outside. Below that, one right Drawer with
 * focus trap / click-outside / return-focus / scroll-lock all off; under `sm` the same tabs sit in a
 * bottom Drawer (88 %). Esc closes only while focus is inside the pane.
 */
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ActionIcon, Drawer, Group, Tabs, Text } from '@mantine/core';
import { IconSparkles, IconUser, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

export type PaneTab = 'ai' | 'details';
export type PaneMode = 'aside' | 'drawer' | 'bottom';

const TAB_KEY = 'vq.agent.paneTab';

/** The member's last tab (per viewer convenience). */
export function rememberedTab(): PaneTab | null {
  try {
    const v = window.localStorage.getItem(TAB_KEY);
    return v === 'ai' || v === 'details' ? v : null;
  } catch {
    return null;
  }
}

export function rememberTab(tab: PaneTab) {
  try {
    window.localStorage.setItem(TAB_KEY, tab);
  } catch {
    /* ignore */
  }
}

/**
 * Which tab opens first: the remembered one; else AI only when the member's `aiAgentPanel` is on and
 * the shell is ≥ 1400 px; else Details.
 */
export function initialPaneTab(opts: { aiOn: boolean; panelSetting: boolean; shellWidth: number; remembered: PaneTab | null }): PaneTab {
  if (!opts.aiOn) return 'details';
  if (opts.remembered) return opts.remembered;
  return opts.panelSetting && opts.shellWidth >= 1400 ? 'ai' : 'details';
}

export function paneModeFor(shellWidth: number, viewportWidth: number): PaneMode {
  if (viewportWidth > 0 && viewportWidth < 768) return 'bottom';
  if (shellWidth > 0 && shellWidth < 1150) return 'drawer';
  return 'aside';
}

export function RightPane({
  mode,
  open,
  onClose,
  tab,
  onTab,
  aiEnabled,
  ai,
  details,
  detailsTitle,
  width = 360,
}: {
  mode: PaneMode;
  /** Aside: visible; drawers: opened. */
  open: boolean;
  onClose: () => void;
  tab: PaneTab;
  onTab: (tab: PaneTab) => void;
  /** Without the member's AI Agent only Details shows (as before). */
  aiEnabled: boolean;
  ai: ReactNode;
  details: ReactNode;
  detailsTitle: string;
  width?: number;
}) {
  const { t } = useT();
  const ref = useRef<HTMLDivElement>(null);
  const current: PaneTab = aiEnabled ? tab : 'details';

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && ref.current?.contains(document.activeElement)) {
      e.stopPropagation();
      onClose();
    }
  };

  const body = aiEnabled ? (
    <Tabs
      value={current}
      onChange={(v) => {
        const next = (v === 'ai' ? 'ai' : 'details') as PaneTab;
        rememberTab(next);
        onTab(next);
      }}
      keepMounted={false}
      style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
    >
      <Group justify="space-between" wrap="nowrap" pr={6} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
        <Tabs.List style={{ borderBottom: 0 }}>
          <Tabs.Tab value="ai" leftSection={<IconSparkles size={14} />} data-testid="pane-tab-ai">
            {t('webAgent.pane.ai')}
          </Tabs.Tab>
          <Tabs.Tab value="details" leftSection={<IconUser size={14} />} data-testid="pane-tab-details">
            {t('webAgent.pane.details')}
          </Tabs.Tab>
        </Tabs.List>
        {mode === 'aside' ? (
          <ActionIcon size="sm" variant="subtle" color="neutral" onClick={onClose} aria-label={t('webCompanion.close')}>
            <IconX size={14} />
          </ActionIcon>
        ) : null}
      </Group>
      <Tabs.Panel value="ai" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 12 }}>
        {ai}
      </Tabs.Panel>
      <Tabs.Panel value="details" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {details}
      </Tabs.Panel>
    </Tabs>
  ) : (
    details
  );

  if (mode === 'aside') {
    if (!open) return null;
    return (
      <aside
        ref={ref}
        role="complementary"
        aria-label={t('webAgent.pane.title')}
        className="inbox-pane inbox-pane-side"
        onKeyDown={onKeyDown}
        style={{ width, minWidth: 300, display: 'flex', flexDirection: 'column' }}
        data-testid="right-pane"
      >
        {body}
      </aside>
    );
  }

  return (
    <Drawer
      opened={open}
      onClose={onClose}
      position={mode === 'bottom' ? 'bottom' : 'right'}
      size={mode === 'bottom' ? '88%' : 'md'}
      trapFocus={false}
      closeOnClickOutside={false}
      returnFocus={false}
      lockScroll={false}
      closeOnEscape={false}
      withOverlay={false}
      title={
        aiEnabled ? (
          <Text fw={700} size="sm">
            {current === 'ai' ? t('webAgent.pane.title') : detailsTitle}
          </Text>
        ) : (
          detailsTitle
        )
      }
      styles={{ body: { height: mode === 'bottom' ? 'calc(88vh - 60px)' : 'calc(100vh - 60px)', display: 'flex', flexDirection: 'column', padding: 0 } }}
    >
      <div ref={ref} onKeyDown={onKeyDown} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }} data-testid="right-pane">
        {mode === 'bottom' ? (
          <div aria-hidden style={{ width: 40, height: 4, borderRadius: 2, margin: '0 auto 6px', background: 'var(--color-border-strong)' }} />
        ) : null}
        {body}
      </div>
    </Drawer>
  );
}
