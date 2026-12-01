'use client';

import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  IconChevronLeft,
  IconChevronRight,
  IconDeviceMobile,
  IconLock,
  IconWorld,
} from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { GRANTABLE_PERMISSIONS } from '@/utils/permissions';
import { CardPartsSection } from './CardPartsSection';
import { AiAgentConfigSection } from './AiAgentConfigSection';
import { useT, type AppKey } from '@/i18n/app';
import {
  CONFIG_KEY_LABELS,
  type ConfigKey,
  type MemberConfig,
  type MemberPage,
  type PageCatalogue,
  type ResolvedAppConfig,
  type TaskFilterDef,
  type TasksScope,
  type WorkLanguage,
} from './types';
import { APP_LANGUAGE_SELECT } from '@/i18n/languages';
import { WORK_GROUP_BYS, groupByLabel } from '@/components/task-engine/WorkView';

/** The setup page's tabs that hold form parts (Profile / Details is the page's own). */
export const FORM_SECTIONS = ['pages', 'tasks', 'cards', 'app', 'uploads'] as const;
export type FormSection = (typeof FORM_SECTIONS)[number];

/** Which tab each setting lives on — for the "unsaved" dot on a tab. */
export const SECTION_OF_KEY: Record<ConfigKey, FormSection> = {
  allowedNavSections: 'pages',
  drawer: 'pages',
  tabs: 'pages',
  landingPage: 'pages',
  tasksKinds: 'tasks',
  tasksScope: 'tasks',
  tasksStartTab: 'tasks',
  tasksStartSegment: 'tasks',
  tasksGroupBy: 'tasks',
  tasksFilters: 'tasks',
  tasksTools: 'tasks',
  inboxCard: 'cards',
  tasksCard: 'cards',
  grantedPermissions: 'uploads',
  healthGate: 'app',
  captureCalls: 'app',
  canChangeCallSync: 'app',
  dailyTarget: 'app',
  onboardingTour: 'app',
  workLanguage: 'app',
  aiAgent: 'app',
  aiAgentPanel: 'app',
  aiAgentCallAssist: 'app',
  aiAgentGhostReply: 'app',
  aiAgentSendDirect: 'app',
  aiAgentNudgesPerDay: 'app',
  aiAgentCoaching: 'app',
  aiAgentVoice: 'app',
  aiAgentMotion: 'app',
  aiAgentSounds: 'app',
  aiAgentQuiet: 'app',
  aiAgentSkipPrepUntil: 'app',
  aiAgentSchedules: 'app',
};

export interface MemberConfigFormProps {
  /** Only this tab's part of the form (unset = everything, top to bottom). */
  section?: FormSection;
  config: MemberConfig;
  onChange: (patch: Partial<MemberConfig>) => void;
  /** The member's role; null on a template (any role). */
  role: string | null;
  /** What the phone does with the current draft (for "Default · on"). */
  resolved?: ResolvedAppConfig;
  /** Every page and Tasks option there is (from the preview response). */
  catalogue?: PageCatalogue;
  /** What they may open with the draft (null = everything). */
  access?: string[] | null;
  /** Keys changed by hand on a member following a template. */
  customized?: string[];
  onResetKey?: (key: ConfigKey) => void;
  canEditSections: boolean;
  canEditUploads: boolean;
  canEditGate: boolean;
  canEditApp: boolean;
  sectionsLockedReason?: string;
  /** The member being edited (unset on a template): links to their AI Brain. */
  memberUserId?: string;
}

/** Language names stay as written; only "Organization default" is translated. */
const LANGUAGE_OPTIONS: { value: WorkLanguage; label: string }[] = APP_LANGUAGE_SELECT;

/**
 * Everything the owner sets for one member (or a template), in the order the
 * member meets it: the side menu, the phone's bottom tabs, the page the app
 * opens on, how the Tasks page works, upload access and what the app does.
 * What they may open follows from the pages picked. Edits a draft; the page
 * saves it and shows the live phone preview next to it.
 */
export function MemberConfigForm(props: MemberConfigFormProps) {
  const { config, onChange, role, resolved, catalogue, customized = [], onResetKey } = props;
  const isAgentLike = role === null || role === 'agent' || role === 'manager';
  const { t } = useT();
  const languageOptions = [
    { value: 'default', label: t('webSettings.memberConfig.langDefault') },
    ...LANGUAGE_OPTIONS,
  ];

  const mark = (...keys: ConfigKey[]) =>
    keys.some((key) => customized.includes(key)) ? (
      <Group gap={6}>
        <Badge size="xs" color="caution" variant="light">
          {t('webSettings.memberConfig.changedHere')}
        </Badge>
        {onResetKey ? (
          <Button size="compact-xs" variant="subtle" onClick={() => keys.forEach(onResetKey)}>
            {t('webSettings.memberConfig.useTemplate')}
          </Button>
        ) : null}
      </Group>
    ) : null;

  // Members set up before pages: show what their phone has now; the first
  // edit writes both lists so the menu and tabs are the owner's from then on.
  const drawer = config.drawer ?? resolved?.drawer ?? [];
  // Pages the server adds on its own: My dashboards when a dashboard is
  // given to them (by name or role) and shown in the app.
  const autoPages = (resolved?.drawer ?? []).filter(
    (id) => id === 'custom-dashboards' && !drawer.includes(id),
  );
  const tabs = config.tabs ?? resolved?.tabs ?? [];
  const setPages = (next: { drawer?: string[]; tabs?: string[] }) =>
    onChange({ drawer: next.drawer ?? drawer, tabs: next.tabs ?? tabs });

  const pages = catalogue?.pages ?? [];
  const pageLabel = (id: string) => t(`webSettings.memberConfig.page.${id}` as AppKey);
  const phonePages = [
    ...tabs,
    ...drawer.filter((id) => !tabs.includes(id) && pages.find((p) => p.id === id)?.app),
  ];
  const hasTasks = drawer.includes('tasks') || tabs.includes('tasks');
  const lockReason = props.sectionsLockedReason;
  const canPages = props.canEditSections;
  const show = (section: FormSection) => !props.section || props.section === section;
  const hasInbox = drawer.includes('inbox') || tabs.includes('inbox');
  const emptyNote = (key: AppKey) => (
    <Alert color="neutral" variant="light">
      {t(key)}
    </Alert>
  );

  return (
    <Stack gap="lg">
      {show('pages') ? (
      <>
      <ConfigCard
        step={1}
        title={t('webSettings.memberConfig.drawerTitle')}
        description={t('webSettings.memberConfig.drawerHelp')}
        extra={mark('drawer')}
      >
        <Tooltip label={lockReason} disabled={!lockReason}>
          <Box>
            <DrawerPicker
              pages={pages}
              groups={catalogue?.groups ?? []}
              picked={drawer}
              autoPages={autoPages}
              disabled={!canPages || !catalogue}
              label={pageLabel}
              onChange={(next) => setPages({ drawer: next })}
            />
          </Box>
        </Tooltip>
        <AccessLine access={props.access} />
      </ConfigCard>

      <ConfigCard
        step={2}
        title={t('webSettings.memberConfig.tabsTitle')}
        description={t('webSettings.memberConfig.tabsHelp', {
          min: catalogue?.minTabs ?? 2,
          max: catalogue?.maxTabs ?? 4,
        })}
        extra={mark('tabs')}
      >
        <TabsPicker
          options={pages.filter((p) => p.tab).map((p) => p.id)}
          picked={tabs}
          min={catalogue?.minTabs ?? 2}
          disabled={!canPages || !catalogue}
          label={pageLabel}
          onChange={(next) => setPages({ tabs: next })}
        />
      </ConfigCard>

      <ConfigCard
        step={3}
        title={t('webSettings.memberConfig.landingTitle')}
        description={t('webSettings.memberConfig.landingHelp')}
        extra={mark('landingPage')}
      >
        {phonePages.length ? (
          <Select
            maw={360}
            allowDeselect={false}
            disabled={!canPages}
            data={[
              {
                value: 'auto',
                label: t('webSettings.memberConfig.landingAuto', {
                  page: pageLabel(phonePages[0]),
                }),
              },
              ...phonePages.map((id) => ({ value: id, label: pageLabel(id) })),
            ]}
            value={
              config.landingPage && phonePages.includes(config.landingPage)
                ? config.landingPage
                : 'auto'
            }
            onChange={(v) => onChange({ landingPage: !v || v === 'auto' ? null : v })}
          />
        ) : (
          <Alert color="caution" variant="light" p="xs">
            {t('webSettings.memberConfig.landingNone')}
          </Alert>
        )}
      </ConfigCard>
      </>
      ) : null}

      {show('tasks') && props.section && !hasTasks ? emptyNote('webSettings.memberConfig.noTasksPage') : null}
      {show('tasks') && hasTasks && catalogue && resolved ? (
        <TasksPageCard
          config={config}
          role={role}
          resolved={resolved}
          catalogue={catalogue}
          disabled={!canPages}
          onChange={onChange}
          mark={mark}
        />
      ) : null}

      {show('cards') && props.section && !hasInbox && !hasTasks
        ? emptyNote('webSettings.memberConfig.noCardPages')
        : null}
      {show('cards') && catalogue && resolved ? (
        <CardPartsSection
          config={config}
          resolved={resolved}
          catalogue={catalogue}
          hasInbox={hasInbox}
          hasTasks={hasTasks}
          disabled={!props.canEditApp}
          onChange={onChange}
          mark={mark}
          card={(title, description, body) => (
            <ConfigCard title={title} description={description}>
              {body}
            </ConfigCard>
          )}
        />
      ) : null}

      {show('uploads') && isAgentLike ? (
        <ConfigCard
          title={t(CONFIG_KEY_LABELS.grantedPermissions)}
          description={t('webSettings.memberConfig.uploadHelp')}
          extra={mark('grantedPermissions')}
        >
          <Group gap="lg">
            {GRANTABLE_PERMISSIONS.map((grant) => (
              <Tooltip key={grant.id} label={grant.description}>
                <Checkbox
                  label={grant.label}
                  checked={config.grantedPermissions.includes(grant.id)}
                  disabled={!props.canEditUploads}
                  onChange={(e) =>
                    onChange({
                      grantedPermissions: e.currentTarget.checked
                        ? [...new Set([...config.grantedPermissions, grant.id])]
                        : config.grantedPermissions.filter((id) => id !== grant.id),
                    })
                  }
                />
              </Tooltip>
            ))}
          </Group>
        </ConfigCard>
      ) : null}

      {show('app') ? (
      <ConfigCard
        title={t('webSettings.memberConfig.mobileTitle')}
        description={t('webSettings.memberConfig.mobileHelp')}
      >
        <Stack gap="md">
          <Row
            label={t(CONFIG_KEY_LABELS.aiAgent)}
            help={t('webAgent.memberConfig.help')}
            extra={mark('aiAgent')}
          >
            <Switch
              checked={config.aiAgent ?? resolved?.aiAgent ?? true}
              disabled={!props.canEditApp}
              onChange={(e) => onChange({ aiAgent: e.currentTarget.checked })}
              label={
                (config.aiAgent ?? resolved?.aiAgent ?? true)
                  ? t('webAgent.memberConfig.on')
                  : t('webAgent.memberConfig.off')
              }
            />
          </Row>
          <AiAgentConfigSection
            config={config}
            resolved={resolved}
            onChange={onChange}
            disabled={!props.canEditApp}
            memberUserId={props.memberUserId}
            mark={mark}
          />

          <Row
            label={t(CONFIG_KEY_LABELS.captureCalls)}
            help={t('webSettings.memberConfig.captureHelp')}
            extra={mark('captureCalls')}
          >
            <TriState
              value={config.captureCalls}
              defaultOn={resolved?.captureCalls}
              disabled={!props.canEditApp}
              onChange={(v) => onChange({ captureCalls: v })}
            />
          </Row>

          <Row
            label={t(CONFIG_KEY_LABELS.canChangeCallSync)}
            help={t('webSettings.memberConfig.switchHelp')}
            extra={mark('canChangeCallSync')}
          >
            <TriState
              value={config.canChangeCallSync}
              defaultOn={resolved?.canChangeCallSync}
              disabled={!props.canEditApp || config.captureCalls === false}
              onChange={(v) => onChange({ canChangeCallSync: v })}
            />
          </Row>

          {role === null || role === 'agent' ? (
            <Row
              label={t(CONFIG_KEY_LABELS.healthGate)}
              help={t('webSettings.memberConfig.gateHelp')}
              extra={mark('healthGate')}
            >
              <Switch
                checked={config.healthGate}
                disabled={!props.canEditGate || resolved?.captureCalls === false}
                onChange={(e) => onChange({ healthGate: e.currentTarget.checked })}
                label={config.healthGate ? t('webSettings.memberConfig.enforced') : t('webSettings.memberConfig.skipped')}
              />
            </Row>
          ) : null}

          <Row
            label={t(CONFIG_KEY_LABELS.dailyTarget)}
            help={t('webSettings.memberConfig.targetHelp')}
            extra={mark('dailyTarget')}
          >
            <TriState
              value={config.dailyTarget}
              defaultOn={resolved?.dailyTarget}
              disabled={!props.canEditApp}
              onChange={(v) => onChange({ dailyTarget: v })}
            />
          </Row>

          <Row
            label={t(CONFIG_KEY_LABELS.onboardingTour)}
            help={t('webSettings.memberConfig.tourHelp')}
            extra={mark('onboardingTour')}
          >
            <TriState
              value={config.onboardingTour}
              defaultOn={resolved?.onboardingTour}
              disabled={!props.canEditApp}
              onChange={(v) => onChange({ onboardingTour: v })}
            />
          </Row>

          <Row
            label={t(CONFIG_KEY_LABELS.workLanguage)}
            help={t('webSettings.memberConfig.langHelp')}
            extra={mark('workLanguage')}
          >
            <Select
              w={260}
              allowDeselect={false}
              disabled={!props.canEditApp}
              data={languageOptions}
              value={config.workLanguage ?? 'default'}
              onChange={(v) =>
                onChange({ workLanguage: !v || v === 'default' ? null : (v as WorkLanguage) })
              }
            />
          </Row>
        </Stack>
      </ConfigCard>
      ) : null}
    </Stack>
  );
}

/** Why this draft cannot be saved (null = fine). */
export function configProblem(config: MemberConfig): AppKey | null {
  if (config.tabs && config.tabs.length === 1) return 'webSettings.memberConfig.oneTab';
  if (config.tasksKinds && config.tasksKinds.length === 0) return 'webSettings.memberConfig.noKinds';
  return null;
}

function ConfigCard({
  step,
  title,
  description,
  extra,
  action,
  children,
}: {
  step?: number;
  title: string;
  description?: string;
  extra?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card withBorder radius="md" padding="lg">
      <Group justify="space-between" align="flex-start" mb="md" wrap="nowrap">
        <Box>
          <Group gap="xs">
            {step ? (
              <Badge size="lg" circle variant="light">
                {step}
              </Badge>
            ) : null}
            <Text fw={700}>{title}</Text>
            {extra}
          </Group>
          {description ? (
            <Text size="sm" c="dimmed">
              {description}
            </Text>
          ) : null}
        </Box>
        {action ? <Box style={{ flexShrink: 0 }}>{action}</Box> : null}
      </Group>
      {children}
    </Card>
  );
}

function Row({
  label,
  help,
  extra,
  children,
}: {
  label: string;
  help: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
      <Box style={{ flex: '1 1 260px', minWidth: 0 }}>
        <Group gap="xs">
          <Text size="sm" fw={600}>
            {label}
          </Text>
          {extra}
        </Group>
        <Text size="xs" c="dimmed">
          {help}
        </Text>
      </Box>
      {children}
    </Group>
  );
}

/** Default (follows the role) / On / Off. */
function TriState({
  value,
  defaultOn,
  disabled,
  onChange,
}: {
  value: boolean | null;
  defaultOn?: boolean;
  disabled?: boolean;
  onChange: (v: boolean | null) => void;
}) {
  const { t } = useT();
  const current = value === null ? 'default' : value ? 'on' : 'off';
  const defaultLabel =
    value === null && defaultOn !== undefined
      ? t('webSettings.memberConfig.defaultIs', { state: defaultOn ? t('webSettings.memberConfig.onLower') : t('webSettings.memberConfig.offLower') })
      : t('webSettings.memberConfig.default');
  return (
    <SegmentedControl
      size="xs"
      disabled={disabled}
      value={current}
      onChange={(v) => onChange(v === 'default' ? null : v === 'on')}
      data={[
        { value: 'default', label: defaultLabel },
        { value: 'on', label: t('webSettings.escalations.on') },
        { value: 'off', label: t('webSettings.escalations.off') },
      ]}
    />
  );
}

const GROUP_TITLE: Record<MemberPage['group'], AppKey> = {
  sales: 'webSettings.memberConfig.group.sales',
  work: 'webSettings.memberConfig.group.work',
  products: 'webSettings.memberConfig.group.products',
  reports: 'webSettings.memberConfig.group.reports',
  admin: 'webSettings.memberConfig.group.admin',
};

/** Where a page shows: phone, web or both. */
function Where({ page }: { page: MemberPage }) {
  const { t } = useT();
  return (
    <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
      {page.app ? (
        <Tooltip label={t('webSettings.memberConfig.onPhone')}>
          <IconDeviceMobile size={13} stroke={1.6} color="var(--mantine-color-dimmed)" />
        </Tooltip>
      ) : null}
      {page.web ? (
        <Tooltip label={t('webSettings.memberConfig.onWeb')}>
          <IconWorld size={13} stroke={1.6} color="var(--mantine-color-dimmed)" />
        </Tooltip>
      ) : null}
    </Group>
  );
}

function DrawerPicker({
  pages,
  groups,
  picked,
  autoPages = [],
  disabled,
  label,
  onChange,
}: {
  pages: MemberPage[];
  groups: MemberPage['group'][];
  picked: string[];
  /** Shown whatever is ticked (a dashboard given to them). */
  autoPages?: string[];
  disabled: boolean;
  label: (id: string) => string;
  onChange: (next: string[]) => void;
}) {
  const { t } = useT();
  const set = (next: string[]) =>
    onChange(pages.map((p) => p.id).filter((id) => next.includes(id)));
  return (
    <Stack gap="md">
      {groups.map((group) => {
        const ids = pages.filter((p) => p.group === group).map((p) => p.id);
        const on = ids.filter((id) => picked.includes(id));
        return (
          <Box key={group}>
            <Group justify="space-between" mb={6}>
              <Text size="xs" tt="uppercase" fw={700} c="dimmed">
                {t(GROUP_TITLE[group])} · {on.length}/{ids.length}
              </Text>
              <Group gap={4}>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  disabled={disabled || on.length === ids.length}
                  onClick={() => set([...picked, ...ids])}
                >
                  {t('app.all')}
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  disabled={disabled || !on.length}
                  onClick={() => set(picked.filter((id) => !ids.includes(id)))}
                >
                  {t('app.none')}
                </Button>
              </Group>
            </Group>
            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing={6} verticalSpacing={6}>
              {pages
                .filter((p) => p.group === group)
                .map((page) => (
                  <Group key={page.id} gap={6} wrap="nowrap" justify="space-between">
                    <Checkbox
                      size="sm"
                      label={label(page.id)}
                      description={
                        autoPages.includes(page.id)
                          ? t('webSettings.memberConfig.dashboardsShared')
                          : undefined
                      }
                      checked={picked.includes(page.id) || autoPages.includes(page.id)}
                      disabled={disabled || autoPages.includes(page.id)}
                      onChange={(e) =>
                        set(
                          e.currentTarget.checked
                            ? [...picked, page.id]
                            : picked.filter((x) => x !== page.id),
                        )
                      }
                    />
                    <Where page={page} />
                  </Group>
                ))}
            </SimpleGrid>
          </Box>
        );
      })}
      {picked.length === 0 ? (
        <Text size="xs" c="dimmed">
          {t('webSettings.memberConfig.drawerEmpty')}
        </Text>
      ) : null}
    </Stack>
  );
}

/** Bottom tabs in bar order: click to add at the end, arrows to move. */
function TabsPicker({
  options,
  picked,
  min,
  disabled,
  label,
  onChange,
}: {
  options: string[];
  picked: string[];
  min: number;
  disabled: boolean;
  label: (id: string) => string;
  onChange: (next: string[]) => void;
}) {
  const { t } = useT();
  const move = (i: number, by: number) => {
    const next = [...picked];
    const [id] = next.splice(i, 1);
    next.splice(i + by, 0, id);
    onChange(next);
  };
  return (
    <Stack gap="sm">
      <Group gap="xs">
        {options.map((id) => {
          const at = picked.indexOf(id);
          return (
            <Button
              key={id}
              size="xs"
              radius="xl"
              disabled={disabled}
              variant={at >= 0 ? 'filled' : 'default'}
              leftSection={at >= 0 ? <Badge size="xs" circle variant="white">{at + 1}</Badge> : null}
              onClick={() =>
                onChange(at >= 0 ? picked.filter((x) => x !== id) : [...picked, id])
              }
            >
              {label(id)}
            </Button>
          );
        })}
      </Group>
      {picked.length > 1 ? (
        <Group gap={6}>
          <Text size="xs" c="dimmed">
            {t('webSettings.memberConfig.tabsOrder')}
          </Text>
          {picked.map((id, i) => (
            <Group key={id} gap={0} wrap="nowrap">
              <ActionIcon
                size="xs"
                variant="subtle"
                disabled={disabled || i === 0}
                onClick={() => move(i, -1)}
                aria-label={t('webSettings.memberConfig.moveLeft')}
              >
                <IconChevronLeft size={12} />
              </ActionIcon>
              <Text size="xs" fw={600}>
                {label(id)}
              </Text>
              <ActionIcon
                size="xs"
                variant="subtle"
                disabled={disabled || i === picked.length - 1}
                onClick={() => move(i, 1)}
                aria-label={t('webSettings.memberConfig.moveRight')}
              >
                <IconChevronRight size={12} />
              </ActionIcon>
            </Group>
          ))}
        </Group>
      ) : null}
      {picked.length === 0 ? (
        <Text size="xs" c="dimmed">
          {t('webSettings.memberConfig.tabsNone')}
        </Text>
      ) : picked.length < min ? (
        <Text size="xs" c="danger">
          {t('webSettings.memberConfig.oneTab')}
        </Text>
      ) : null}
    </Stack>
  );
}

/** What the member may open with this setup — the result of the picks. */
function AccessLine({ access }: { access?: string[] | null }) {
  const { t } = useT();
  if (access === undefined) return null;
  const names =
    access === null
      ? t('webSettings.memberConfig.accessAll')
      : access
          .filter((id) => id !== 'notifications')
          .map((id) => t(`webSettings.memberConfig.section.${id}` as AppKey))
          .join(', ') || t('webSettings.memberConfig.accessNone');
  return (
    <Group gap={6} mt="md" wrap="nowrap" align="flex-start">
      <IconLock size={14} style={{ marginTop: 3, flexShrink: 0 }} color="var(--mantine-color-dimmed)" />
      <Text size="xs" c="dimmed">
        {t('webSettings.memberConfig.accessLine', { list: names })}
      </Text>
    </Group>
  );
}

const KIND_LABEL: Record<string, AppKey> = {
  agent: 'webSettings.memberConfig.kind.agent',
  delegation: 'webSettings.memberConfig.kind.delegation',
  fms: 'webSettings.memberConfig.kind.fms',
  checklist: 'webSettings.memberConfig.kind.checklist',
  help_slip: 'webSettings.memberConfig.kind.help_slip',
};
const KIND_HELP: Record<string, AppKey> = {
  agent: 'webSettings.memberConfig.kindHelp.agent',
  delegation: 'webSettings.memberConfig.kindHelp.delegation',
  fms: 'webSettings.memberConfig.kindHelp.fms',
  checklist: 'webSettings.memberConfig.kindHelp.checklist',
  help_slip: 'webSettings.memberConfig.kindHelp.help_slip',
};

/** Ready-made kinds for the usual kinds of member. */
const KIND_PRESETS: { id: string; label: AppKey; kinds: string[] }[] = [
  { id: 'sales', label: 'webSettings.memberConfig.preset.sales', kinds: ['agent', 'delegation'] },
  {
    id: 'fms',
    label: 'webSettings.memberConfig.preset.fms',
    kinds: ['delegation', 'fms', 'checklist', 'help_slip'],
  },
  {
    id: 'both',
    label: 'webSettings.memberConfig.preset.both',
    kinds: ['agent', 'delegation', 'fms', 'checklist', 'help_slip'],
  },
];

const FILTER_GROUP_TITLE: Record<TaskFilterDef['group'], AppKey> = {
  common: 'webSettings.memberConfig.filterGroup.common',
  sales: 'webSettings.memberConfig.filterGroup.sales',
  fms: 'webSettings.memberConfig.filterGroup.fms',
};

/**
 * How the Tasks page works for them: which work it shows, whose, where it
 * opens, which filters it offers and which extras. Everyone works from this
 * page, so each member gets only what their work needs.
 */
function TasksPageCard({
  config,
  role,
  resolved,
  catalogue,
  disabled,
  onChange,
  mark,
}: {
  config: MemberConfig;
  role: string | null;
  resolved: ResolvedAppConfig;
  catalogue: PageCatalogue;
  disabled: boolean;
  onChange: (patch: Partial<MemberConfig>) => void;
  mark: (...keys: ConfigKey[]) => ReactNode;
}) {
  const { t } = useT();
  const kinds = config.tasksKinds ?? resolved.tasks.kinds;
  const agent = role === 'agent';
  const scope: TasksScope = agent ? 'own' : (config.tasksScope ?? resolved.tasks.scope);
  const fits = (f: TaskFilterDef) =>
    (!f.kinds || f.kinds.some((k) => kinds.includes(k))) && (!f.team || scope === 'team');
  const fitting = catalogue.taskFilters.filter(fits);
  const filterOn = (id: string) => !config.tasksFilters || config.tasksFilters.includes(id);
  const setFilter = (id: string, on: boolean) => {
    const all = catalogue.taskFilters.map((f) => f.id);
    const current = config.tasksFilters ?? all;
    const next = on ? [...new Set([...current, id])] : current.filter((x) => x !== id);
    onChange({ tasksFilters: all.every((x) => next.includes(x)) ? null : next });
  };
  const toolOn = (id: string) => !config.tasksTools || config.tasksTools.includes(id);
  const setTool = (id: string, on: boolean) => {
    const all = catalogue.taskTools.map((x) => x.id);
    const current = config.tasksTools ?? all;
    const next = on ? [...new Set([...current, id])] : current.filter((x) => x !== id);
    onChange({ tasksTools: all.every((x) => next.includes(x)) ? null : next });
  };
  const setKinds = (next: string[]) =>
    onChange({ tasksKinds: catalogue.taskKinds.filter((k) => next.includes(k)) });
  const preset = KIND_PRESETS.find(
    (p) => p.kinds.length === kinds.length && p.kinds.every((k) => kinds.includes(k)),
  );
  const startTab = config.tasksStartTab && (config.tasksStartTab === 'all' || kinds.includes(config.tasksStartTab))
    ? config.tasksStartTab
    : 'last';

  return (
    <ConfigCard
      title={t('webSettings.memberConfig.tasksTitle')}
      description={t('webSettings.memberConfig.tasksHelp')}
    >
      <Stack gap="lg">
        <Box>
          <Group gap="xs" mb={4}>
            <Text size="sm" fw={600}>
              {t('webSettings.memberConfig.key.tasksKinds')}
            </Text>
            {mark('tasksKinds')}
          </Group>
          <Group gap={6} mb="xs">
            {KIND_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="compact-xs"
                radius="xl"
                variant={preset?.id === p.id ? 'filled' : 'light'}
                disabled={disabled}
                onClick={() => setKinds(p.kinds)}
              >
                {t(p.label)}
              </Button>
            ))}
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={8} verticalSpacing={8}>
            {catalogue.taskKinds.map((k) => (
              <Checkbox
                key={k}
                size="sm"
                label={t(KIND_LABEL[k])}
                description={t(KIND_HELP[k])}
                checked={kinds.includes(k)}
                disabled={disabled}
                onChange={(e) =>
                  setKinds(e.currentTarget.checked ? [...kinds, k] : kinds.filter((x) => x !== k))
                }
              />
            ))}
          </SimpleGrid>
          {kinds.length === 0 ? (
            <Text size="xs" c="danger" mt={4}>
              {t('webSettings.memberConfig.noKinds')}
            </Text>
          ) : null}
        </Box>

        <Row
          label={t('webSettings.memberConfig.key.tasksScope')}
          help={
            agent
              ? t('webSettings.memberConfig.scopeAgent')
              : scope === 'own'
                ? t('webSettings.memberConfig.scopeOwn')
                : role === 'manager'
                  ? t('webSettings.memberConfig.scopeTeamManager')
                  : t('webSettings.memberConfig.scopeTeam')
          }
          extra={mark('tasksScope')}
        >
          <SegmentedControl
            size="xs"
            disabled={disabled || agent}
            value={scope}
            onChange={(v) => onChange({ tasksScope: v as TasksScope })}
            data={[
              { value: 'own', label: t('webSettings.memberConfig.scope.own') },
              { value: 'team', label: t('webSettings.memberConfig.scope.team') },
            ]}
          />
        </Row>

        <Row
          label={t('webSettings.memberConfig.key.tasksStart')}
          help={t('webSettings.memberConfig.startHelp')}
          extra={mark('tasksStartTab', 'tasksStartSegment')}
        >
          <Group gap="xs">
            <Select
              w={170}
              size="xs"
              allowDeselect={false}
              disabled={disabled}
              value={startTab}
              data={[
                { value: 'last', label: t('webSettings.memberConfig.startLast') },
                ...(kinds.length > 1 ? [{ value: 'all', label: t('app.all') }] : []),
                ...kinds.map((k) => ({ value: k, label: t(KIND_LABEL[k]) })),
              ]}
              onChange={(v) => onChange({ tasksStartTab: !v || v === 'last' ? null : v })}
            />
            <Select
              w={140}
              size="xs"
              allowDeselect={false}
              disabled={disabled}
              value={config.tasksStartSegment ?? 'last'}
              data={[
                { value: 'last', label: t('webSettings.memberConfig.startLast') },
                { value: 'today', label: t('app.today') },
                { value: 'overdue', label: t('webSettings.memberConfig.segment.overdue') },
                { value: 'upcoming', label: t('webSettings.memberConfig.segment.upcoming') },
              ]}
              onChange={(v) => onChange({ tasksStartSegment: !v || v === 'last' ? null : v })}
            />
          </Group>
        </Row>

        {scope === 'team' && kinds.some((k) => k !== 'agent') && (
          <Row
            label={t('webSettings.memberConfig.key.tasksGroupBy')}
            help={t('webSettings.memberConfig.groupByHelp')}
            extra={mark('tasksGroupBy')}
          >
            <Select
              w={190}
              size="xs"
              allowDeselect={false}
              disabled={disabled}
              value={config.tasksGroupBy ?? 'default'}
              data={[
                { value: 'default', label: t('webSettings.memberConfig.groupByDefault') },
                ...WORK_GROUP_BYS.map((g) => ({ value: g, label: groupByLabel(t, g) })),
              ]}
              onChange={(v) => onChange({ tasksGroupBy: !v || v === 'default' ? null : v })}
            />
          </Row>
        )}

        <Box>
          <Group gap="xs" mb={4} justify="space-between">
            <Group gap="xs">
              <Text size="sm" fw={600}>
                {t('webSettings.memberConfig.key.tasksFilters')}
              </Text>
              {mark('tasksFilters')}
            </Group>
            <Button
              size="compact-xs"
              variant="subtle"
              disabled={disabled || !config.tasksFilters}
              onClick={() => onChange({ tasksFilters: null })}
            >
              {t('webSettings.memberConfig.filtersAll')}
            </Button>
          </Group>
          <Text size="xs" c="dimmed" mb="xs">
            {t('webSettings.memberConfig.filtersHelp')}
          </Text>
          <Stack gap="sm">
            {(['common', 'sales', 'fms'] as const).map((group) => {
              const list = fitting.filter((f) => f.group === group);
              if (!list.length) return null;
              return (
                <Box key={group}>
                  <Text size="xs" tt="uppercase" fw={700} c="dimmed" mb={4}>
                    {t(FILTER_GROUP_TITLE[group])}
                  </Text>
                  <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing={6} verticalSpacing={6}>
                    {list.map((f) => (
                      <Checkbox
                        key={f.id}
                        size="xs"
                        label={t(`webSettings.memberConfig.filter.${f.id}` as AppKey)}
                        checked={filterOn(f.id)}
                        disabled={disabled}
                        onChange={(e) => setFilter(f.id, e.currentTarget.checked)}
                      />
                    ))}
                  </SimpleGrid>
                </Box>
              );
            })}
          </Stack>
        </Box>

        <Box>
          <Group gap="xs" mb={4}>
            <Text size="sm" fw={600}>
              {t('webSettings.memberConfig.key.tasksTools')}
            </Text>
            {mark('tasksTools')}
          </Group>
          <SimpleGrid cols={{ base: 1, xs: 2 }} spacing={6} verticalSpacing={6}>
            {catalogue.taskTools.map((tool) => (
              <Checkbox
                key={tool.id}
                size="xs"
                label={t(`webSettings.memberConfig.tool.${tool.id}` as AppKey)}
                checked={toolOn(tool.id)}
                disabled={disabled}
                onChange={(e) => setTool(tool.id, e.currentTarget.checked)}
              />
            ))}
          </SimpleGrid>
        </Box>
      </Stack>
    </ConfigCard>
  );
}
