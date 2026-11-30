'use client';

import './side.css';
import { useCallback, useEffect, useState } from 'react';
import { ActionIcon, Badge, Drawer, Group, Text, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconAdjustments,
  IconArrowLeft,
  IconCalendarTime,
  IconLayoutSidebarRightCollapse,
  IconLayoutSidebarRightExpand,
  IconListCheck,
  IconSparkles,
  IconUsersGroup,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { useMotionMs } from '@/components/assistant/motion';
import { useStoredFlag } from '@/components/assistant/voice';
import { BriefCustomizeModal } from '@/components/assistant/brief/BriefCustomizeModal';
import { AgentSettingsCard } from '@/components/assistant/settings/AgentSettingsCard';
import { ApprovalsInbox } from '@/components/assistant/employees/v2/ApprovalsInbox';
import { DailyReport } from '@/components/assistant/employees/v2/DailyReport';
import { EmployeeDetailDrawer } from '@/components/assistant/employees/v2/EmployeeDetailDrawer';
import { StopAllButton } from '@/components/assistant/employees/v2/StopAllButton';
import { EmployeeThreadDrawer } from '@/components/assistant/employees/EmployeeThread';
import type { EmployeeCard } from '@/services/ai-employees.service';
import {
  CapabilitiesSection,
  EmployeesSection,
  SchedulesSection,
  SettingsSection,
  type VoiceControls,
} from './sections';
import { useEmployeesAccess } from './useEmployeesAccess';

/** Desktop = the panel sits beside the thread; below this width it is a bottom sheet. Same as Mantine `md`. */
export const PANEL_DESKTOP_QUERY = '(min-width: 62em)';
const OPEN_KEY = 'vq.agent.panel.open';
const VIEW_KEY = 'vq.agent.panel.view';

export type PanelView =
  | 'home'
  | 'settings'
  | 'schedules'
  | 'capabilities'
  | 'employees';
const VIEWS: PanelView[] = [
  'home',
  'settings',
  'schedules',
  'capabilities',
  'employees',
];

export type AgentSidePanelProps = {
  canDirect: boolean;
  voice: VoiceControls;
  refreshingEdition: boolean;
  onRefreshEdition: () => void;
  onAlertsOn: (() => void) | null;
  /** "Try it": put the example into the composer (never sends). */
  onTry: (prompt: string) => void;
  /** Open the v2 hire wizard (blank). */
  onHire: () => void;
  /** Phone width: the bottom sheet (opened from the Agent tools button in the hero). */
  sheetOpen: boolean;
  onSheetChange: (open: boolean) => void;
};

function useStoredView(): [PanelView, (v: PanelView) => void] {
  const [view, setView] = useState<PanelView>('home');
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(VIEW_KEY) as PanelView | null;
      if (raw && VIEWS.includes(raw)) setView(raw);
    } catch {
      /* storage blocked */
    }
  }, []);
  const set = useCallback((v: PanelView) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage blocked */
    }
  }, []);
  return [view, set];
}

type NavItem = {
  view: PanelView | 'approvals';
  icon: typeof IconAdjustments;
  label: AppKey;
  help: AppKey;
  count?: number;
};

/**
 * The AI Agent page's side panel: one button (icon + label) per area — Agent settings, Schedules,
 * What can the agent do?, AI Employees, Approvals and Stop all (owner / admin). Collapsible, the
 * open / closed state and the last section are remembered; a bottom sheet at phone width.
 * Rendered only while the agent is on for this member.
 */
export function AgentSidePanel(p: AgentSidePanelProps) {
  const { t } = useT();
  const desktop = useMediaQuery(PANEL_DESKTOP_QUERY, true, {
    getInitialValueInEffect: false,
  });
  const [open, setOpen] = useStoredFlag(OPEN_KEY, true);
  const [view, setView] = useStoredView();
  const sheetMs = useMotionMs('spatial');
  const drawerMs = useMotionMs('standard');
  const role = useAuthStore((s) => s.userProfile?.role);
  const superAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const isOwner = role === 'owner';
  const isAdmin = superAdmin || role === 'owner' || role === 'admin';
  const access = useEmployeesAccess();

  const [briefOpen, setBriefOpen] = useState(false);
  const [watchOpen, setWatchOpen] = useState(false);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [digestOpen, setDigestOpen] = useState(false);
  const [detail, setDetail] = useState<{
    id: string;
    tab: 'powers' | 'diary';
  } | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);

  // A section the member cannot use any more (lost employees access) falls back to the buttons.
  const current: PanelView =
    view === 'employees' && !access.visible && !access.loading ? 'home' : view;

  const nav: NavItem[] = [
    {
      view: 'settings',
      icon: IconAdjustments,
      label: 'webAgentPanel.nav.settings',
      help: 'webAgentPanel.nav.settings.help',
    },
    {
      view: 'schedules',
      icon: IconCalendarTime,
      label: 'webAgentPanel.nav.schedules',
      help: 'webAgentPanel.nav.schedules.help',
    },
    {
      view: 'capabilities',
      icon: IconSparkles,
      label: 'webAgentPanel.nav.capabilities',
      help: 'webAgentPanel.nav.capabilities.help',
    },
    ...(access.visible
      ? [
          {
            view: 'employees' as const,
            icon: IconUsersGroup,
            label: 'webAgentPanel.nav.employees' as AppKey,
            help: 'webAgentPanel.nav.employees.help' as AppKey,
            count: access.canManage
              ? access.pending
              : access.cards.reduce((n, c) => n + c.unread, 0),
          },
        ]
      : []),
    ...(access.canManage
      ? [
          {
            view: 'approvals' as const,
            icon: IconListCheck,
            label: 'webAgentPanel.nav.approvals' as AppKey,
            help: 'webAgentPanel.nav.approvals.help' as AppKey,
            count: access.pending,
          },
        ]
      : []),
  ];

  const go = (v: NavItem['view']) => {
    if (v === 'approvals') {
      setApprovalsOpen(true);
      return;
    }
    if (!open) setOpen(true);
    setView(v);
  };
  const tryPrompt = (prompt: string) => {
    p.onTry(prompt);
    if (!desktop) p.onSheetChange(false);
  };
  const hire = () => {
    p.onHire();
    if (!desktop) p.onSheetChange(false);
  };

  const collapsed = desktop && !open;
  const sectionTitle = nav.find((n) => n.view === current)?.label;

  const body = (
    <>
      {current === 'home' || collapsed ? (
        <nav className="vq-side__nav" aria-label={t('webAgentPanel.title')}>
          {nav.map((n) => {
            const Icon = n.icon;
            const btn = (
              <button
                key={n.view}
                type="button"
                className="vq-side__btn"
                data-active={
                  !collapsed && n.view === current ? 'true' : undefined
                }
                onClick={() => go(n.view)}
                aria-label={
                  collapsed
                    ? `${t(n.label)}${n.count ? ` (${t('webAgentPanel.count', { n: n.count })})` : ''}`
                    : undefined
                }
              >
                <span className="vq-side__icon">
                  <Icon size={18} stroke={1.8} />
                </span>
                {collapsed ? (
                  n.count ? (
                    <Badge
                      key={n.count}
                      className="vq-pop vq-side__dot"
                      size="xs"
                      circle
                      color="warning"
                      variant="filled"
                    >
                      {n.count}
                    </Badge>
                  ) : null
                ) : (
                  <>
                    <span className="vq-side__label">
                      <span className="vq-side__name">{t(n.label)}</span>
                      <span className="vq-side__help">{t(n.help)}</span>
                    </span>
                    {n.count ? (
                      <Badge
                        key={n.count}
                        className="vq-pop"
                        size="sm"
                        circle
                        color="warning"
                        variant="filled"
                        aria-label={t('webAgentPanel.count', { n: n.count })}
                      >
                        {n.count}
                      </Badge>
                    ) : null}
                  </>
                )}
              </button>
            );
            return collapsed ? (
              <Tooltip
                key={n.view}
                label={t(n.label)}
                position="left"
                withArrow
              >
                {btn}
              </Tooltip>
            ) : (
              btn
            );
          })}
          {access.canManage ? (
            <StopAllButton fullWidth iconOnly={collapsed} />
          ) : null}
        </nav>
      ) : (
        <div className="vq-side__view" key={current}>
          <Group gap={6} wrap="nowrap">
            <ActionIcon
              variant="subtle"
              color="neutral"
              onClick={() => setView('home')}
              aria-label={t('webAgentPanel.back')}
            >
              <IconArrowLeft size={18} />
            </ActionIcon>
            <Text fw={700} size="sm">
              {sectionTitle ? t(sectionTitle) : ''}
            </Text>
          </Group>
          {current === 'settings' ? (
            <SettingsSection
              voice={p.voice}
              refreshingEdition={p.refreshingEdition}
              onRefreshEdition={p.onRefreshEdition}
              onCustomizeBrief={() => setBriefOpen(true)}
              onWatchSettings={isAdmin ? () => setWatchOpen(true) : null}
              onNudges={() => setView('schedules')}
              onAlertsOn={p.onAlertsOn}
            />
          ) : current === 'schedules' ? (
            <SchedulesSection />
          ) : current === 'capabilities' ? (
            <CapabilitiesSection
              canDirect={p.canDirect}
              isOwner={isOwner}
              canHire={access.canManage}
              onTry={tryPrompt}
            />
          ) : current === 'employees' ? (
            <EmployeesSection
              access={access}
              onHire={hire}
              onOpenEmployee={(id, tab) => setDetail({ id, tab })}
              onOpenThread={setThreadId}
              onDigest={() => setDigestOpen(true)}
              onApprovals={() => setApprovalsOpen(true)}
            />
          ) : null}
        </div>
      )}
    </>
  );

  const detailEmployee = detail
    ? (access.employees.find((e) => e.id === detail.id) ?? null)
    : null;
  const threadCard: EmployeeCard | null = threadId
    ? (access.cards.find((c) => c.id === threadId) ??
      (() => {
        const e = access.employees.find((x) => x.id === threadId);
        return e
          ? {
              id: e.id,
              name: e.name,
              title: e.title,
              avatar: e.avatar,
              status: e.status,
              relation: 'boss' as const,
              unread: 0,
              lastText: '',
              lastAt: null,
            }
          : null;
      })())
    : null;
  const sidePos = desktop ? 'right' : 'bottom';

  return (
    <>
      {desktop ? (
        <aside
          className="vq-side"
          data-collapsed={collapsed ? 'true' : 'false'}
          aria-label={t('webAgentPanel.title')}
        >
          <div className="vq-side__head">
            {collapsed ? null : (
              <span className="vq-side__title">{t('webAgentPanel.title')}</span>
            )}
            <Tooltip
              label={
                open ? t('webAgentPanel.collapse') : t('webAgentPanel.open')
              }
              position="left"
              withArrow
            >
              <ActionIcon
                variant="subtle"
                color="neutral"
                onClick={() => setOpen(!open)}
                aria-label={
                  open ? t('webAgentPanel.collapse') : t('webAgentPanel.open')
                }
                aria-expanded={open}
              >
                {open ? (
                  <IconLayoutSidebarRightCollapse size={18} />
                ) : (
                  <IconLayoutSidebarRightExpand size={18} />
                )}
              </ActionIcon>
            </Tooltip>
          </div>
          {body}
        </aside>
      ) : (
        <Drawer
          opened={p.sheetOpen}
          onClose={() => p.onSheetChange(false)}
          position="bottom"
          size="85%"
          radius="lg"
          title={t('webAgentPanel.title')}
          className="vq-side-sheet"
          transitionProps={{ duration: sheetMs, transition: 'slide-up' }}
          closeButtonProps={{ 'aria-label': t('webAgentPanel.close') }}
        >
          {body}
        </Drawer>
      )}

      {briefOpen ? (
        <BriefCustomizeModal
          onClose={() => setBriefOpen(false)}
          onSaved={p.onRefreshEdition}
        />
      ) : null}
      <Drawer
        opened={watchOpen}
        onClose={() => setWatchOpen(false)}
        position={sidePos}
        size={desktop ? 'xl' : '90%'}
        title={t('webAgentPanel.settings.watchEdit')}
        transitionProps={{ duration: drawerMs }}
      >
        {watchOpen ? <AgentSettingsCard /> : null}
      </Drawer>
      <Drawer
        opened={approvalsOpen}
        onClose={() => setApprovalsOpen(false)}
        position={sidePos}
        size={desktop ? 'xl' : '90%'}
        title={t('webAgentPanel.nav.approvals')}
        transitionProps={{ duration: drawerMs }}
      >
        {approvalsOpen ? <ApprovalsInbox /> : null}
      </Drawer>
      <Drawer
        opened={digestOpen}
        onClose={() => setDigestOpen(false)}
        position={sidePos}
        size={desktop ? 'xl' : '90%'}
        title={t('webAgentPanel.emp.digest')}
        transitionProps={{ duration: drawerMs }}
      >
        {digestOpen ? <DailyReport /> : null}
      </Drawer>
      {access.canManage ? (
        <EmployeeDetailDrawer
          employee={detailEmployee}
          summary={detail ? access.summaryOf(detail.id) : null}
          opened={Boolean(detailEmployee)}
          onClose={() => setDetail(null)}
          isOwner={access.isOwner}
          canManage={access.canManage}
          initialTab={detail?.tab ?? 'powers'}
        />
      ) : null}
      <EmployeeThreadDrawer
        employee={threadCard}
        opened={Boolean(threadCard)}
        onClose={() => setThreadId(null)}
      />
    </>
  );
}
