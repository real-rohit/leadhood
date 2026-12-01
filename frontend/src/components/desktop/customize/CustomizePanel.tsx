'use client';

/**
 * Customize desktop: every Desktop mode choice in one place, saved to the member's account
 * (prefs/sync.ts) so it follows them to every device. Opens from the tray menu, Ctrl/⌘ + , and the
 * desktop agent ("customize my desktop"). Owner / admin also make their desktop the team default.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Modal,
  ScrollArea,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Switch,
  Tabs,
  Text,
  Tooltip,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconAdjustmentsHorizontal,
  IconAppWindow,
  IconArrowDown,
  IconArrowUp,
  IconBell,
  IconCheck,
  IconCloudCheck,
  IconCloudOff,
  IconEye,
  IconEyeOff,
  IconKeyboard,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconLoader2,
  IconMenu2,
  IconPalette,
  IconPlus,
  IconRestore,
  IconRoute,
  IconSquareRoundedMinus,
  IconUsersGroup,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { DesktopLookPrefs } from '../DesktopLookPrefs';
import { useDesktopStore } from '../desktopStore';
import { deskName, useMyDesks } from '../desks';
import { DEFAULT_SHORTCUTS, Shortcut, keysFor, keysFromEvent, type Key } from '../shortcuts';
import { WIDGET_BY_KIND, sendWidgetCommand, type WidgetKind, type WidgetSize } from '../widgets';
import type { AppItem } from '../useAppRegistry';
import { resetPrefs, saveTeamDefault, setPrefs, usePrefsStore } from '../prefs/sync';
import { ACCENTS, SHORTCUT_ACTIONS, type Accent, type MenubarItem, type ShortcutAction } from '../prefs/types';
import { startTour, type CustomizeTab } from './events';
import { useAgentIdentity } from '../agent/identity';
import './customize.css';

const ACCENT_VAR: Record<Exclude<Accent, 'auto'>, string> = {
  gold: 'var(--mantine-color-accent-5)',
  navy: 'var(--mantine-color-primary-6)',
  jade: 'var(--mantine-color-success-6)',
  saffron: 'var(--mantine-color-warning-5)',
  ruby: 'var(--mantine-color-danger-6)',
  teal: 'var(--mantine-color-series5-6)',
  rose: 'var(--mantine-color-highlight-6)',
};

const ACTION_LABEL: Record<ShortcutAction, AppKey> = {
  desks: 'webDesktopCustomize.keys.desks',
  launchpad: 'webDesktopCustomize.keys.launchpad',
  missionControl: 'webDesktopCustomize.keys.missionControl',
  closeWindow: 'webDesktopCustomize.keys.closeWindow',
  agent: 'webDesktopCustomize.keys.agent',
  customize: 'webDesktopCustomize.keys.customize',
};

const TRAY_ITEMS: Array<{ id: MenubarItem; label: AppKey }> = [
  { id: 'bell', label: 'webDesktopCustomize.menubar.bell' },
  { id: 'whatsapp', label: 'webDesktopCustomize.menubar.whatsapp' },
  { id: 'clock', label: 'webDesktopCustomize.menubar.clock' },
];

const move = <T,>(list: T[], from: number, to: number) => {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
};

function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="vq-cz__row">
      <div>
        <Text size="sm" fw={500}>
          {label}
        </Text>
        {hint ? (
          <Text size="xs" c="dimmed">
            {hint}
          </Text>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function SyncStatus() {
  const { t } = useT();
  const status = usePrefsStore((s) => s.status);
  const synced = usePrefsStore((s) => s.synced);
  const icon =
    status === 'saving' || status === 'loading' ? (
      <IconLoader2 size={14} className="vq-spin" />
    ) : status === 'error' ? (
      <IconCloudOff size={14} />
    ) : (
      <IconCloudCheck size={14} />
    );
  const label =
    status === 'saving'
      ? t('webDesktopCustomize.sync.saving')
      : status === 'loading'
        ? t('webDesktopCustomize.sync.loading')
        : status === 'error'
          ? synced
            ? t('webDesktopCustomize.sync.retry')
            : t('webDesktopCustomize.sync.offline')
          : t('webDesktopCustomize.sync.saved');
  return (
    <Text size="xs" c={status === 'error' ? 'orange' : 'dimmed'} className="vq-cz__status" data-testid="customize-sync" data-status={status} aria-live="polite">
      {icon}
      {label}
    </Text>
  );
}

export function CustomizePanel({
  opened,
  onClose,
  apps,
  initialTab,
}: {
  opened: boolean;
  onClose: () => void;
  apps: AppItem[];
  initialTab?: CustomizeTab;
}) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 48em)') ?? false;
  const [tab, setTab] = useState<CustomizeTab>(initialTab ?? 'look');
  useEffect(() => {
    if (opened) setTab(initialTab ?? 'look');
  }, [opened, initialTab]);
  const eff = usePrefsStore((s) => s.effective);
  const canManageOrg = usePrefsStore((s) => s.canManageOrg);

  const tabs: Array<{ id: CustomizeTab; label: AppKey; icon: ReactNode; show?: boolean }> = [
    { id: 'look', label: 'webDesktopCustomize.tab.look', icon: <IconPalette size={16} /> },
    { id: 'dock', label: 'webDesktopCustomize.tab.dock', icon: <IconAppWindow size={16} /> },
    { id: 'apps', label: 'webDesktopCustomize.tab.apps', icon: <IconLayoutGrid size={16} /> },
    { id: 'menubar', label: 'webDesktopCustomize.tab.menubar', icon: <IconMenu2 size={16} /> },
    { id: 'widgets', label: 'webDesktopCustomize.tab.widgets', icon: <IconLayoutDashboard size={16} /> },
    { id: 'desks', label: 'webDesktopCustomize.tab.desks', icon: <IconLayoutDashboard size={16} /> },
    { id: 'shortcuts', label: 'webDesktopCustomize.tab.shortcuts', icon: <IconKeyboard size={16} />, show: !phone },
    { id: 'notifications', label: 'webDesktopCustomize.tab.notifications', icon: <IconBell size={16} /> },
    { id: 'team', label: canManageOrg ? 'webDesktopCustomize.tab.team' : 'webDesktopCustomize.tab.reset', icon: <IconUsersGroup size={16} /> },
  ];

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={phone}
      size={860}
      radius="lg"
      title={
        <Group gap={8}>
          <IconAdjustmentsHorizontal size={20} />
          <span>{t('webDesktopCustomize.title')}</span>
        </Group>
      }
      data-testid="customize-panel"
      padding={phone ? 'sm' : 'lg'}
    >
      <Text size="sm" c="dimmed" mb="sm">
        {t('webDesktopCustomize.intro')}
      </Text>
      <Tabs
        value={tab}
        onChange={(v) => v && setTab(v as CustomizeTab)}
        orientation={phone ? 'horizontal' : 'vertical'}
        keepMounted={false}
        // Side list reads like a settings sidebar: label next to its icon (it was centred away from it).
        classNames={phone ? undefined : { tab: 'vq-cz-tab' }}
      >
        <ScrollArea type="never" offsetScrollbars={false} style={phone ? { width: '100%' } : undefined}>
          <Tabs.List style={phone ? { flexWrap: 'nowrap' } : { minWidth: 180 }}>
            {tabs
              .filter((x) => x.show !== false)
              .map((x) => (
                <Tabs.Tab key={x.id} value={x.id} leftSection={x.icon} data-testid={`customize-tab-${x.id}`}>
                  {t(x.label)}
                </Tabs.Tab>
              ))}
          </Tabs.List>
        </ScrollArea>
        <div style={{ flex: 1, minWidth: 0, padding: phone ? '12px 2px' : '0 4px 0 20px', minHeight: phone ? undefined : 420 }}>
          <Tabs.Panel value="look">
            <LookTab />
          </Tabs.Panel>
          <Tabs.Panel value="dock">
            <DockTab apps={apps} />
          </Tabs.Panel>
          <Tabs.Panel value="apps">
            <AppsTab apps={apps} />
          </Tabs.Panel>
          <Tabs.Panel value="menubar">
            <div className="vq-cz__section">
              <Text size="sm" c="dimmed">
                {t('webDesktopCustomize.menubar.hint')}
              </Text>
              {TRAY_ITEMS.map((it) => {
                const hidden = eff.menubar?.hidden ?? [];
                const on = !hidden.includes(it.id);
                return (
                  <Row key={it.id} label={t(it.label)}>
                    <Switch
                      checked={on}
                      onChange={(e) => setPrefs({ menubar: { hidden: e.currentTarget.checked ? hidden.filter((h) => h !== it.id) : [...hidden, it.id] } })}
                      aria-label={t(it.label)}
                      data-testid={`customize-menubar-${it.id}`}
                    />
                  </Row>
                );
              })}
            </div>
          </Tabs.Panel>
          <Tabs.Panel value="widgets">
            <WidgetsTab onClose={onClose} />
          </Tabs.Panel>
          <Tabs.Panel value="desks">
            <DesksTab />
          </Tabs.Panel>
          <Tabs.Panel value="shortcuts">
            <ShortcutsTab />
          </Tabs.Panel>
          <Tabs.Panel value="notifications">
            <NotificationsTab />
          </Tabs.Panel>
          <Tabs.Panel value="team">
            <TeamTab onClose={onClose} />
          </Tabs.Panel>
        </div>
      </Tabs>
      <Group justify="space-between" mt="md">
        <SyncStatus />
        <Button variant="light" onClick={onClose} leftSection={<IconCheck size={16} />} data-testid="customize-done">
          {t('webDesktopCustomize.done')}
        </Button>
      </Group>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Look */

function LookTab() {
  const { t } = useT();
  const accent = usePrefsStore((s) => s.effective.look?.accent ?? 'auto');
  const display = usePrefsStore((s) => s.effective.display);
  return (
    <div className="vq-cz__section">
      <DesktopLookPrefs />
      <Stack gap={6}>
        <Text size="sm" fw={500}>
          {t('webDesktopCustomize.look.accent')}
        </Text>
        <div className="vq-cz__swatches" role="radiogroup" aria-label={t('webDesktopCustomize.look.accent')}>
          {ACCENTS.map((a) => (
            <Tooltip key={a} label={t(`webDesktopCustomize.accent.${a}` as AppKey)} openDelay={300}>
              <button
                type="button"
                role="radio"
                aria-checked={accent === a}
                aria-label={t(`webDesktopCustomize.accent.${a}` as AppKey)}
                className="vq-cz__swatch"
                style={{ background: a === 'auto' ? 'conic-gradient(var(--mantine-color-accent-5), var(--mantine-color-primary-6), var(--mantine-color-success-6), var(--mantine-color-highlight-6), var(--mantine-color-accent-5))' : ACCENT_VAR[a] }}
                onClick={() => setPrefs({ look: { accent: a } })}
                data-testid={`customize-accent-${a}`}
              >
                {accent === a ? <IconCheck size={14} stroke={3} /> : null}
              </button>
            </Tooltip>
          ))}
        </div>
      </Stack>
      <Row label={t('webDesktopCustomize.look.density')} hint={t('webDesktopCustomize.look.densityHint')}>
        <SegmentedControl
          size="xs"
          value={display?.density ?? 'comfortable'}
          onChange={(v) => setPrefs({ display: { density: v as 'compact' } })}
          data={[
            { value: 'compact', label: t('webDesktopCustomize.density.compact') },
            { value: 'comfortable', label: t('webDesktopCustomize.density.comfortable') },
            { value: 'spacious', label: t('webDesktopCustomize.density.spacious') },
          ]}
          data-testid="customize-density"
        />
      </Row>
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {t('webDesktopCustomize.look.textSize', { n: display?.textSize ?? 100 })}
        </Text>
        <Slider
          min={90}
          max={140}
          step={5}
          value={display?.textSize ?? 100}
          onChangeEnd={(v) => setPrefs({ display: { textSize: v } })}
          marks={[{ value: 90 }, { value: 100 }, { value: 120 }, { value: 140 }]}
          label={(v) => `${v}%`}
          aria-label={t('webDesktopCustomize.look.textSizeLabel')}
          data-testid="customize-text-size"
        />
      </Stack>
      <Row label={t('webDesktopCustomize.look.motion')}>
        <SegmentedControl
          size="xs"
          value={display?.motion ?? 'full'}
          onChange={(v) => setPrefs({ display: { motion: v as 'full' } })}
          data={[
            { value: 'full', label: t('webDesktopCustomize.motion.full') },
            { value: 'less', label: t('webDesktopCustomize.motion.less') },
            { value: 'off', label: t('webDesktopCustomize.motion.off') },
          ]}
          data-testid="customize-motion"
        />
      </Row>
    </div>
  );
}

/* ------------------------------------------------------------------ Dock */

function DockTab({ apps }: { apps: AppItem[] }) {
  const { t } = useT();
  const dock = usePrefsStore((s) => s.effective.dock);
  const pins = useDesktopStore((s) => s.pins);
  const setPins = useDesktopStore((s) => s.setPins);
  const byId = useMemo(() => new Map(apps.map((a) => [a.id, a])), [apps]);
  const pinned = pins.map((id) => byId.get(id)).filter((a): a is AppItem => !!a);
  const addable = apps.filter((a) => !pins.includes(a.id) && a.group !== 'agent' && !a.href.startsWith('#'));
  return (
    <div className="vq-cz__section">
      <Row label={t('webDesktopCustomize.dock.position')}>
        <SegmentedControl
          size="xs"
          value={dock?.position ?? 'bottom'}
          onChange={(v) => setPrefs({ dock: { position: v as 'bottom' } })}
          data={[
            { value: 'left', label: t('webDesktopCustomize.dock.left') },
            { value: 'bottom', label: t('webDesktopCustomize.dock.bottom') },
            { value: 'right', label: t('webDesktopCustomize.dock.right') },
          ]}
          data-testid="customize-dock-position"
        />
      </Row>
      <Row label={t('webDesktopCustomize.dock.size')}>
        <SegmentedControl
          size="xs"
          value={dock?.size ?? 'medium'}
          onChange={(v) => setPrefs({ dock: { size: v as 'medium' } })}
          data={[
            { value: 'small', label: t('webDesktopCustomize.size.small') },
            { value: 'medium', label: t('webDesktopCustomize.size.medium') },
            { value: 'large', label: t('webDesktopCustomize.size.large') },
          ]}
          data-testid="customize-dock-size"
        />
      </Row>
      <Row label={t('webDesktopCustomize.dock.autoHide')} hint={t('webDesktopCustomize.dock.autoHideHint')}>
        <Switch checked={!!dock?.autoHide} onChange={(e) => setPrefs({ dock: { autoHide: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.dock.autoHide')} data-testid="customize-dock-autohide" />
      </Row>
      <Row label={t('webDesktopCustomize.dock.magnify')} hint={t('webDesktopCustomize.dock.magnifyHint')}>
        <Switch checked={dock?.magnify !== false} onChange={(e) => setPrefs({ dock: { magnify: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.dock.magnify')} />
      </Row>
      <Text size="sm" fw={500} mt="xs">
        {t('webDesktopCustomize.dock.pinned')}
      </Text>
      {pinned.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webDesktopCustomize.dock.empty')}
        </Text>
      ) : null}
      <div className="vq-cz__list" data-testid="customize-pins">
        {pinned.map((a, i) => (
          <div key={a.id} className="vq-cz__item" data-app={a.id}>
            {a.renderIcon(24)}
            <span className="vq-cz__item-label">{a.label}</span>
            <ActionIcon variant="subtle" disabled={i === 0} onClick={() => setPins(move(pins, pins.indexOf(a.id), pins.indexOf(a.id) - 1))} aria-label={t('webDesktopCustomize.moveUp', { name: a.label })}>
              <IconArrowUp size={16} />
            </ActionIcon>
            <ActionIcon variant="subtle" disabled={i === pinned.length - 1} onClick={() => setPins(move(pins, pins.indexOf(a.id), pins.indexOf(a.id) + 1))} aria-label={t('webDesktopCustomize.moveDown', { name: a.label })}>
              <IconArrowDown size={16} />
            </ActionIcon>
            <ActionIcon variant="subtle" color="red" onClick={() => setPins(pins.filter((p) => p !== a.id))} aria-label={t('webDesktopCustomize.dock.unpin', { name: a.label })} data-testid={`customize-unpin-${a.id}`}>
              <IconSquareRoundedMinus size={16} />
            </ActionIcon>
          </div>
        ))}
      </div>
      <Select
        placeholder={t('webDesktopCustomize.dock.add')}
        leftSection={<IconPlus size={16} />}
        data={addable.map((a) => ({ value: a.id, label: a.label }))}
        value={null}
        onChange={(v) => v && setPins([...pins, v])}
        searchable
        nothingFoundMessage={t('webDesktopCustomize.nothingFound')}
        aria-label={t('webDesktopCustomize.dock.add')}
        data-testid="customize-pin-add"
      />
    </div>
  );
}

/* ------------------------------------------------------------------ Apps (Launchpad) */

function AppsTab({ apps }: { apps: AppItem[] }) {
  const { t } = useT();
  const prefsApps = usePrefsStore((s) => s.effective.apps);
  const hidden = prefsApps?.hidden ?? [];
  const list = useMemo(() => {
    const rank = new Map((prefsApps?.order ?? []).map((id, i) => [id, i]));
    return apps
      .filter((a) => a.group !== 'agent')
      .map((a, i) => ({ a, i }))
      .sort((x, y) => (rank.get(x.a.id) ?? 1000 + x.i) - (rank.get(y.a.id) ?? 1000 + y.i))
      .map((x) => x.a);
  }, [apps, prefsApps?.order]);
  const ids = list.map((a) => a.id);
  return (
    <div className="vq-cz__section">
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" c="dimmed">
          {t('webDesktopCustomize.apps.hint')}
        </Text>
        <Button size="compact-sm" variant="subtle" leftSection={<IconRestore size={14} />} onClick={() => setPrefs({ apps: null })} disabled={!prefsApps}>
          {t('webDesktopCustomize.apps.reset')}
        </Button>
      </Group>
      <div className="vq-cz__list" data-testid="customize-apps">
        {list.map((a, i) => {
          const isHidden = hidden.includes(a.id);
          return (
            <div key={a.id} className="vq-cz__item" data-hidden={isHidden || undefined} data-app={a.id}>
              {a.renderIcon(24)}
              <span className="vq-cz__item-label">{a.label}</span>
              <ActionIcon variant="subtle" disabled={i === 0} onClick={() => setPrefs({ apps: { order: move(ids, i, i - 1) } })} aria-label={t('webDesktopCustomize.moveUp', { name: a.label })}>
                <IconArrowUp size={16} />
              </ActionIcon>
              <ActionIcon variant="subtle" disabled={i === list.length - 1} onClick={() => setPrefs({ apps: { order: move(ids, i, i + 1) } })} aria-label={t('webDesktopCustomize.moveDown', { name: a.label })}>
                <IconArrowDown size={16} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                onClick={() => setPrefs({ apps: { hidden: isHidden ? hidden.filter((h) => h !== a.id) : [...hidden, a.id] } })}
                aria-label={t(isHidden ? 'webDesktopCustomize.apps.show' : 'webDesktopCustomize.apps.hide', { name: a.label })}
                aria-pressed={!isHidden}
                data-testid={`customize-app-toggle-${a.id}`}
              >
                {isHidden ? <IconEyeOff size={16} /> : <IconEye size={16} />}
              </ActionIcon>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Widgets */

function WidgetsTab({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const widgets = usePrefsStore((s) => s.effective.widgets);
  const items = widgets?.items ?? [];
  const run = (fn: () => void) => {
    onClose();
    window.setTimeout(fn, 120);
  };
  return (
    <div className="vq-cz__section">
      <Text size="sm" c="dimmed">
        {t('webDesktopCustomize.widgets.hint')}
      </Text>
      <Group gap="xs">
        <Button size="sm" leftSection={<IconPlus size={16} />} onClick={() => run(() => sendWidgetCommand({ action: 'gallery' }))} data-testid="customize-widgets-add">
          {t('webDesktopCustomize.widgets.add')}
        </Button>
        <Button size="sm" variant="default" onClick={() => run(() => sendWidgetCommand({ action: 'edit' }))}>
          {t('webDesktopCustomize.widgets.edit')}
        </Button>
        <Button size="sm" variant="default" leftSection={<IconLayoutGrid size={16} />} onClick={() => sendWidgetCommand({ action: 'arrange' })}>
          {t('webDesktopCustomize.widgets.arrange')}
        </Button>
        <Button size="sm" variant="subtle" leftSection={<IconRestore size={16} />} onClick={() => sendWidgetCommand({ action: 'reset' })}>
          {t('webDesktopCustomize.widgets.reset')}
        </Button>
      </Group>
      {items.length === 0 ? (
        <Alert variant="light" title={t('webDesktopCustomize.widgets.emptyTitle')}>
          {t('webDesktopCustomize.widgets.emptyBody')}
        </Alert>
      ) : (
        <div className="vq-cz__list" data-testid="customize-widgets">
          {items.map((it) => {
            const def = WIDGET_BY_KIND[it.kind as WidgetKind];
            if (!def) return null;
            return (
              <div key={it.i} className="vq-cz__item">
                <def.icon size={18} />
                <span className="vq-cz__item-label">{t(def.title)}</span>
                <Select
                  size="xs"
                  w={130}
                  value={it.size}
                  onChange={(v) => v && sendWidgetCommand({ action: 'resize', kind: it.kind as WidgetKind, size: v as WidgetSize })}
                  data={def.sizes.map((s) => ({ value: s, label: t(`webDesktopCustomize.size.${s}` as AppKey) }))}
                  aria-label={t('webDesktopCustomize.widgets.sizeOf', { name: t(def.title) })}
                  allowDeselect={false}
                />
                <ActionIcon variant="subtle" color="red" onClick={() => sendWidgetCommand({ action: 'remove', kind: it.kind as WidgetKind })} aria-label={t('webDesktopCustomize.widgets.remove', { name: t(def.title) })}>
                  <IconSquareRoundedMinus size={16} />
                </ActionIcon>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Desks */

function DesksTab() {
  const { t } = useT();
  const mine = useMyDesks();
  const desksPrefs = usePrefsStore((s) => s.effective.desks);
  const desks = useMemo(() => orderDesks(mine.data?.desks ?? [], desksPrefs?.order), [mine.data?.desks, desksPrefs?.order]);
  const ids = desks.map((d) => d.id);
  return (
    <div className="vq-cz__section">
      <Text size="sm" c="dimmed">
        {t('webDesktopCustomize.desks.hint')}
      </Text>
      <Row label={t('webDesktopCustomize.desks.openOnStart')} hint={t('webDesktopCustomize.desks.openOnStartHint')}>
        <Switch checked={!!desksPrefs?.openOnStart} onChange={(e) => setPrefs({ desks: { openOnStart: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.desks.openOnStart')} />
      </Row>
      {mine.isLoading ? <Text size="sm">{t('webDesktopCustomize.sync.loading')}</Text> : null}
      {mine.isError ? (
        <Alert color="red" variant="light">
          {t('webDesktopCustomize.desks.error')}
        </Alert>
      ) : null}
      {!mine.isLoading && !mine.isError && desks.length === 0 ? (
        <Alert variant="light" title={t('webDesktopCustomize.desks.emptyTitle')}>
          {t(mine.data?.canManage ? 'webDesktopCustomize.desks.emptyOwner' : 'webDesktopCustomize.desks.emptyMember')}
        </Alert>
      ) : null}
      <div className="vq-cz__list" data-testid="customize-desks">
        {desks.map((d, i) => (
          <div key={d.id} className="vq-cz__item">
            <span className="vq-cz__item-label">{deskName(d, t)}</span>
            <ActionIcon variant="subtle" disabled={i === 0} onClick={() => setPrefs({ desks: { order: move(ids, i, i - 1) } })} aria-label={t('webDesktopCustomize.moveUp', { name: deskName(d, t) })}>
              <IconArrowUp size={16} />
            </ActionIcon>
            <ActionIcon variant="subtle" disabled={i === desks.length - 1} onClick={() => setPrefs({ desks: { order: move(ids, i, i + 1) } })} aria-label={t('webDesktopCustomize.moveDown', { name: deskName(d, t) })}>
              <IconArrowDown size={16} />
            </ActionIcon>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Desks in the member's own order (desks they never placed keep the org order, after). */
export function orderDesks<T extends { id: string }>(desks: T[], order: string[] | undefined): T[] {
  if (!order?.length) return desks;
  const rank = new Map(order.map((id, i) => [id, i]));
  return desks
    .map((d, i) => ({ d, i }))
    .sort((a, b) => (rank.get(a.d.id) ?? 1000 + a.i) - (rank.get(b.d.id) ?? 1000 + b.i))
    .map((x) => x.d);
}

/* ------------------------------------------------------------------ Shortcuts */

function ShortcutsTab() {
  const { t } = useT();
  const custom = usePrefsStore((s) => s.effective.shortcuts);
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [clash, setClash] = useState<string | null>(null);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecording(null);
        return;
      }
      const keys = keysFromEvent(e);
      if (!keys) return;
      const text = keys.join('+');
      const other = SHORTCUT_ACTIONS.find((a) => a !== recording && keysFor(a).join('+') === text);
      if (other) {
        setClash(t('webDesktopCustomize.keys.clash', { action: t(ACTION_LABEL[other]) }));
        return;
      }
      setClash(null);
      setPrefs({ shortcuts: { [recording]: keys } });
      setRecording(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, t]);

  return (
    <div className="vq-cz__section">
      <Text size="sm" c="dimmed">
        {t('webDesktopCustomize.keys.hint')}
      </Text>
      {clash ? (
        <Alert color="orange" variant="light">
          {clash}
        </Alert>
      ) : null}
      {SHORTCUT_ACTIONS.map((a) => {
        const changed = !!custom?.[a];
        return (
          <Row key={a} label={t(ACTION_LABEL[a])}>
            <Group gap={6} wrap="nowrap">
              {recording === a ? (
                <span className="vq-cz__kbd-capture" data-testid={`customize-key-recording-${a}`}>
                  {t('webDesktopCustomize.keys.press')}
                </span>
              ) : (
                <Shortcut keys={(custom?.[a] as Key[] | undefined) ?? DEFAULT_SHORTCUTS[a]} />
              )}
              <Button size="compact-xs" variant="default" onClick={() => setRecording(recording === a ? null : a)} data-testid={`customize-key-${a}`}>
                {recording === a ? t('webDesktopCustomize.cancel') : t('webDesktopCustomize.keys.change')}
              </Button>
              {changed ? (
                <Tooltip label={t('webDesktopCustomize.keys.reset')}>
                  <ActionIcon
                    variant="subtle"
                    onClick={() => {
                      const next = { ...(custom ?? {}) };
                      delete next[a];
                      setPrefs({ shortcuts: Object.keys(next).length ? next : null });
                    }}
                    aria-label={t('webDesktopCustomize.keys.reset')}
                  >
                    <IconRestore size={14} />
                  </ActionIcon>
                </Tooltip>
              ) : null}
            </Group>
          </Row>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ Notifications */

function NotificationsTab() {
  const { t } = useT();
  const n = usePrefsStore((s) => s.effective.notifications);
  const quick = usePrefsStore((s) => s.effective.quick);
  const agentName = useAgentIdentity().name;
  return (
    <div className="vq-cz__section">
      <Row label={t('webDesktopCustomize.notify.badges')} hint={t('webDesktopCustomize.notify.badgesHint')}>
        <Switch checked={n?.badges !== false} onChange={(e) => setPrefs({ notifications: { badges: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.notify.badges')} data-testid="customize-badges" />
      </Row>
      <Row label={t('webDesktopCustomize.notify.dnd')} hint={t('webDesktopCustomize.notify.dndHint')}>
        <Switch checked={!!quick?.dnd} onChange={(e) => setPrefs({ quick: { dnd: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.notify.dnd')} />
      </Row>
      <Row label={t('webDesktopCustomize.notify.sounds')}>
        <Switch checked={!!quick?.sounds} onChange={(e) => setPrefs({ quick: { sounds: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.notify.sounds')} />
      </Row>
      <Row label={t('webDesktopCustomize.notify.centerToday')} hint={t('webDesktopCustomize.notify.centerHint')}>
        <Switch checked={n?.centerToday !== false} onChange={(e) => setPrefs({ notifications: { centerToday: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.notify.centerToday')} />
      </Row>
      <Row label={t('webDesktopLife.prefs.nudges', { agent: agentName })} hint={t('webDesktopLife.prefs.nudgesHint')}>
        <Switch checked={n?.agentNudges !== false} onChange={(e) => setPrefs({ notifications: { agentNudges: e.currentTarget.checked } })} aria-label={t('webDesktopLife.prefs.nudges', { agent: agentName })} data-testid="customize-agent-nudges" />
      </Row>
      <Row label={t('webDesktopLife.prefs.speak', { agent: agentName })} hint={t('webDesktopLife.prefs.speakHint')}>
        <Switch checked={!!quick?.speakReplies} onChange={(e) => setPrefs({ quick: { speakReplies: e.currentTarget.checked } })} aria-label={t('webDesktopLife.prefs.speak', { agent: agentName })} data-testid="customize-speak" />
      </Row>
      <Row label={t('webDesktopCustomize.notify.centerAgent')}>
        <Switch checked={n?.centerAgent !== false} onChange={(e) => setPrefs({ notifications: { centerAgent: e.currentTarget.checked } })} aria-label={t('webDesktopCustomize.notify.centerAgent')} />
      </Row>
    </div>
  );
}

/* ------------------------------------------------------------------ Reset, tour, team default */

function TeamTab({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const canManageOrg = usePrefsStore((s) => s.canManageOrg);
  const mine = usePrefsStore((s) => s.mine);
  const [apply, setApply] = useState<'new' | 'everyone'>('new');
  const [busy, setBusy] = useState<'team' | 'clear' | 'reset' | null>(null);
  const [confirm, setConfirm] = useState<'team' | 'reset' | null>(null);

  const shareMine = async () => {
    setBusy('team');
    try {
      // Everything but the tour progress becomes the team default.
      const patch = Object.fromEntries(Object.entries(mine).filter(([k]) => k !== 'onboarding'));
      const res = await saveTeamDefault(patch, apply);
      notifications.show({ color: 'green', message: apply === 'everyone' ? t('webDesktopCustomize.team.savedEveryone', { n: res.membersReset }) : t('webDesktopCustomize.team.saved') });
    } catch {
      notifications.show({ color: 'red', message: t('webDesktopCustomize.failed') });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const clearTeam = async () => {
    setBusy('clear');
    try {
      const sections = ['enabled', 'look', 'display', 'dock', 'apps', 'menubar', 'widgets', 'quick', 'notifications', 'shortcuts', 'windows', 'desks'];
      await saveTeamDefault(Object.fromEntries(sections.map((s) => [s, null])), 'new');
      notifications.show({ color: 'green', message: t('webDesktopCustomize.team.cleared') });
    } catch {
      notifications.show({ color: 'red', message: t('webDesktopCustomize.failed') });
    } finally {
      setBusy(null);
    }
  };

  const resetMine = async () => {
    setBusy('reset');
    try {
      await resetPrefs();
      notifications.show({ color: 'green', message: t('webDesktopCustomize.reset.done') });
    } catch {
      notifications.show({ color: 'red', message: t('webDesktopCustomize.failed') });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  return (
    <div className="vq-cz__section">
      <Row label={t('webDesktopCustomize.tour.title')} hint={t('webDesktopCustomize.tour.hint')}>
        <Button
          size="sm"
          variant="default"
          leftSection={<IconRoute size={16} />}
          onClick={() => {
            onClose();
            window.setTimeout(() => startTour(true), 200);
          }}
          data-testid="customize-tour"
        >
          {t('webDesktopCustomize.tour.start')}
        </Button>
      </Row>
      <Row label={t('webDesktopCustomize.reset.title')} hint={t('webDesktopCustomize.reset.hint')}>
        {confirm === 'reset' ? (
          <Group gap={6}>
            <Button size="sm" color="red" loading={busy === 'reset'} onClick={() => void resetMine()} data-testid="customize-reset-confirm">
              {t('webDesktopCustomize.reset.confirm')}
            </Button>
            <Button size="sm" variant="subtle" onClick={() => setConfirm(null)}>
              {t('webDesktopCustomize.cancel')}
            </Button>
          </Group>
        ) : (
          <Button size="sm" variant="default" leftSection={<IconRestore size={16} />} onClick={() => setConfirm('reset')} data-testid="customize-reset">
            {t('webDesktopCustomize.reset.button')}
          </Button>
        )}
      </Row>
      {canManageOrg ? (
        <Stack gap="xs" mt="md">
          <Text size="sm" fw={600}>
            {t('webDesktopCustomize.team.title')}
          </Text>
          <Text size="sm" c="dimmed">
            {t('webDesktopCustomize.team.hint')}
          </Text>
          <SegmentedControl
            size="xs"
            value={apply}
            onChange={(v) => setApply(v as 'new')}
            data={[
              { value: 'new', label: t('webDesktopCustomize.team.applyNew') },
              { value: 'everyone', label: t('webDesktopCustomize.team.applyEveryone') },
            ]}
            data-testid="customize-team-apply"
          />
          {confirm === 'team' ? (
            <Alert variant="light" color={apply === 'everyone' ? 'orange' : 'blue'} title={t('webDesktopCustomize.team.confirmTitle')}>
              <Text size="sm" mb="xs">
                {t(apply === 'everyone' ? 'webDesktopCustomize.team.confirmEveryone' : 'webDesktopCustomize.team.confirmNew')}
              </Text>
              <Group gap={6}>
                <Button size="sm" loading={busy === 'team'} onClick={() => void shareMine()} data-testid="customize-team-confirm">
                  {t('webDesktopCustomize.team.share')}
                </Button>
                <Button size="sm" variant="subtle" onClick={() => setConfirm(null)}>
                  {t('webDesktopCustomize.cancel')}
                </Button>
              </Group>
            </Alert>
          ) : (
            <Group gap="xs">
              <Button size="sm" leftSection={<IconUsersGroup size={16} />} onClick={() => setConfirm('team')} data-testid="customize-team-share">
                {t('webDesktopCustomize.team.share')}
              </Button>
              <Button size="sm" variant="subtle" loading={busy === 'clear'} onClick={() => void clearTeam()}>
                {t('webDesktopCustomize.team.clear')}
              </Button>
            </Group>
          )}
        </Stack>
      ) : null}
    </div>
  );
}
