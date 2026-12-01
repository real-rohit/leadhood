'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Title,
  Text,
  Group,
  Button,
  SimpleGrid,
  Card,
  Badge,
  Menu,
  ActionIcon,
  Skeleton,
  Stack,
  Grid,
  Tooltip,
  Modal,
  ThemeIcon,
  TextInput,
  Select,
  SegmentedControl,
  Chip,
  Table,
  Collapse,
  Autocomplete,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconPlus,
  IconDots,
  IconPencil,
  IconTrash,
  IconPin,
  IconPinnedOff,
  IconLayoutDashboard,
  IconSearch,
  IconFolder,
  IconFolderOff,
  IconChevronDown,
  IconChevronRight,
  IconLayoutGrid,
  IconList,
  IconX,
  IconHelpCircle,
} from '@tabler/icons-react';
import {
  dashboardsApi,
  DASHBOARDS_KEY,
  SOURCE_LABEL,
  type CustomDashboard,
  type CustomDashboardSummary,
  type DashboardSource,
} from '@/components/custom-dashboards/api';
import { DashboardIcon } from '@/components/custom-dashboards/icons';
import { DashboardEditorModal } from '@/components/custom-dashboards/DashboardEditorModal';
import { AiPromptHelp } from '@/components/custom-dashboards/AiPromptHelp';
import { DashboardGuide } from '@/components/custom-dashboards/DashboardGuide';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';

function timeAgo(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

type Audience = 'all' | 'everyone' | 'roles' | 'members';
type SortBy = 'updated' | 'name';
type ViewMode = 'cards' | 'list';
type Prefs = { view: ViewMode; sort: SortBy; collapsed: string[] };

const PREFS_KEY = 'vq.customDashboards.prefs';
const UNGROUPED = '\u0000ungrouped';
/** Below this many dashboards the build guide stays beside the list; above it, behind a button. */
const GUIDE_SIDE_MAX = 3;

function readPrefs(): Prefs {
  const fallback: Prefs = { view: 'cards', sort: 'updated', collapsed: [] };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<Prefs>;
    return {
      view: p.view === 'list' ? 'list' : 'cards',
      sort: p.sort === 'name' ? 'name' : 'updated',
      collapsed: Array.isArray(p.collapsed) ? p.collapsed.filter((x) => typeof x === 'string') : [],
    };
  } catch {
    return fallback;
  }
}

function audienceOf(d: CustomDashboardSummary): Exclude<Audience, 'all'> {
  if ((d.visibleToUserIds?.length ?? 0) > 0) return 'members';
  if (d.visibleToRoles.length > 0) return 'roles';
  return 'everyone';
}

export default function CustomDashboardsPage() {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: DASHBOARDS_KEY, queryFn: dashboardsApi.list });
  const [editing, setEditing] = useState<CustomDashboard | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const guideRef = useRef<HTMLDivElement>(null);
  const { hasPermission } = usePermissions();
  const [toDelete, setToDelete] = useState<CustomDashboardSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Search + filters
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<DashboardSource | 'all'>('all');
  const [audience, setAudience] = useState<Audience>('all');
  const [inAppOnly, setInAppOnly] = useState(false);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>({ view: 'cards', sort: 'updated', collapsed: [] });
  useEffect(() => setPrefs(readPrefs()), []);
  const savePrefs = (next: Partial<Prefs>) =>
    setPrefs((p) => {
      const merged = { ...p, ...next };
      try {
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
      } catch {
        /* private window: prefs just aren't kept */
      }
      return merged;
    });

  // Groups (owner / admin)
  const [moving, setMoving] = useState<CustomDashboardSummary | null>(null);
  const [groupDraft, setGroupDraft] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [removingGroup, setRemovingGroup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const canManage = !!data?.canManage;
  const dashboards = useMemo(() => data?.dashboards || [], [data]);
  const refresh = () => qc.invalidateQueries({ queryKey: DASHBOARDS_KEY });

  const groupNames = useMemo(
    () => [...new Set(dashboards.map((d) => d.groupName).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b)),
    [dashboards],
  );
  const showGroups = canManage && groupNames.length > 0;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = dashboards.filter(
      (d) =>
        (!q || `${d.displayName || d.name} ${d.description ?? ''} ${d.groupName ?? ''}`.toLowerCase().includes(q)) &&
        (source === 'all' || d.source === source) &&
        (audience === 'all' || audienceOf(d) === audience) &&
        (!inAppOnly || d.showInApp) &&
        (!pinnedOnly || d.pinned),
    );
    return rows.sort((a, b) =>
      a.pinned !== b.pinned
        ? a.pinned
          ? -1
          : 1
        : prefs.sort === 'name'
          ? (a.displayName || a.name).localeCompare(b.displayName || b.name)
          : b.updatedAt.localeCompare(a.updatedAt),
    );
  }, [dashboards, query, source, audience, inAppOnly, pinnedOnly, prefs.sort]);

  const filtersOn = !!query.trim() || source !== 'all' || audience !== 'all' || inAppOnly || pinnedOnly;
  const clearFilters = () => {
    setQuery('');
    setSource('all');
    setAudience('all');
    setInAppOnly(false);
    setPinnedOnly(false);
  };

  // Sections: one per group (A-Z), ungrouped last. Without groups: one plain section.
  const sections = useMemo(() => {
    if (!showGroups) return [{ key: UNGROUPED, title: null as string | null, items: filtered }];
    const byGroup = new Map<string, CustomDashboardSummary[]>();
    for (const d of filtered) {
      const k = d.groupName || UNGROUPED;
      byGroup.set(k, [...(byGroup.get(k) || []), d]);
    }
    const keys = [...byGroup.keys()].sort((a, b) => (a === UNGROUPED ? 1 : b === UNGROUPED ? -1 : a.localeCompare(b)));
    return keys.map((k) => ({ key: k, title: k === UNGROUPED ? t('webMore.dashboards.ungrouped') : k, items: byGroup.get(k)! }));
  }, [filtered, showGroups, t]);

  const openCreate = () => {
    setEditing(null);
    setEditorOpen(true);
  };

  const openEdit = async (d: CustomDashboardSummary) => {
    try {
      setEditing(await dashboardsApi.get(d.id));
      setEditorOpen(true);
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('webMore.dashboards.openFailed') });
    }
  };

  const togglePin = async (d: CustomDashboardSummary) => {
    try {
      await dashboardsApi.update(d.id, { pinned: !d.pinned });
      refresh();
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('webMore.materials.updateFailed') });
    }
  };

  const setGroup = async (d: CustomDashboardSummary, groupName: string | null) => {
    setBusy(true);
    try {
      await dashboardsApi.update(d.id, { groupName: groupName?.trim() || null });
      setMoving(null);
      refresh();
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('webMore.materials.updateFailed') });
    } finally {
      setBusy(false);
    }
  };

  const renameGroup = async (from: string, to: string) => {
    setBusy(true);
    try {
      await dashboardsApi.renameGroup(from, to.trim());
      setRenaming(null);
      setRemovingGroup(null);
      refresh();
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('webMore.materials.updateFailed') });
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await dashboardsApi.remove(toDelete.id);
      setToDelete(null);
      refresh();
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('webMore.productParts.couldNotDelete') });
    } finally {
      setDeleting(false);
    }
  };

  const open = (d: CustomDashboardSummary) => router.push(`/dashboard/custom-dashboards/${d.id}`);

  const audienceLabel = (d: CustomDashboardSummary) => {
    const a = audienceOf(d);
    if (a === 'members')
      return d.visibleToUserIds.length === 1 ? t('webMore.groups.oneMember') : t('webMore.groups.nMembers', { n: d.visibleToUserIds.length });
    if (a === 'roles')
      return d.visibleToRoles.map((r) => (r === 'manager' ? t('webMore.dashboards.managers') : t('webMore.dashboards.agents'))).join(' + ');
    return t('webMore.dashboards.audienceAll');
  };

  const actionsMenu = (d: CustomDashboardSummary) =>
    canManage && (
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon variant="subtle" color="neutral" onClick={(e) => e.stopPropagation()} aria-label={t('webMore.dashboards.actions')}>
            <IconDots size={16} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
          <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => openEdit(d)}>
            {t('app.edit')}
          </Menu.Item>
          <Menu.Item leftSection={d.pinned ? <IconPinnedOff size={14} /> : <IconPin size={14} />} onClick={() => togglePin(d)}>
            {d.pinned ? t('webMore.dashboards.unpin') : t('webMore.dashboards.pin')}
          </Menu.Item>
          <Menu.Item
            leftSection={<IconFolder size={14} />}
            onClick={() => {
              setGroupDraft(d.groupName || '');
              setMoving(d);
            }}
          >
            {t('webMore.dashboards.moveToGroup')}
          </Menu.Item>
          {d.groupName && (
            <Menu.Item leftSection={<IconFolderOff size={14} />} onClick={() => setGroup(d, null)}>
              {t('webMore.dashboards.removeFromGroup')}
            </Menu.Item>
          )}
          <Menu.Divider />
          <Menu.Item color="danger" leftSection={<IconTrash size={14} />} onClick={() => setToDelete(d)}>
            {t('app.delete')}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    );

  const card = (d: CustomDashboardSummary) => (
    <Card key={d.id} className="glass-panel premium-card" radius="lg" p="md" style={{ cursor: 'pointer' }} onClick={() => open(d)}>
      <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
        <Group gap={10} wrap="nowrap" style={{ minWidth: 0 }} align="flex-start">
          <ThemeIcon variant="light" size={30} radius="md">
            <DashboardIcon name={d.displayIcon} size={18} />
          </ThemeIcon>
          <div style={{ minWidth: 0 }}>
            <Group gap={6} wrap="nowrap">
              <Text fw={600} lineClamp={1} style={{ overflowWrap: 'anywhere' }}>
                {d.displayName || d.name}
              </Text>
              {d.pinned && (
                <Tooltip label={t('webMore.dashboards.pinned')}>
                  <IconPin size={13} style={{ flexShrink: 0, opacity: 0.6 }} />
                </Tooltip>
              )}
            </Group>
            {d.description && (
              <Text size="sm" c="dimmed" lineClamp={2} mt={2}>
                {d.description}
              </Text>
            )}
          </div>
        </Group>
        {actionsMenu(d)}
      </Group>
      <Group gap={6} mt="sm" justify="space-between" wrap="nowrap">
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          <Badge variant="outline" color="neutral" size="sm" style={{ textTransform: 'none' }}>
            {audienceLabel(d)}
          </Badge>
          {d.showInApp && (
            <Badge variant="light" color="success" size="sm" style={{ textTransform: 'none' }}>
              {t('webMore.dashboards.inApp')}
            </Badge>
          )}
        </Group>
        <Tooltip label={`${SOURCE_LABEL[d.source] || 'HTML'} · v${d.version}${d.updatedByName ? ` · ${d.updatedByName}` : ''}`}>
          <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
            {timeAgo(d.updatedAt)}
          </Text>
        </Tooltip>
      </Group>
    </Card>
  );

  const listTable = (items: CustomDashboardSummary[]) => (
    <Card className="glass-panel" radius="lg" p={0} style={{ overflowX: 'auto' }}>
      <Table highlightOnHover verticalSpacing="xs" horizontalSpacing="md" style={{ minWidth: 640 }}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webMore.dashboards.colName')}</Table.Th>
            <Table.Th>{t('webMore.dashboards.colVisible')}</Table.Th>
            <Table.Th>{t('webMore.dashboards.colBuilt')}</Table.Th>
            <Table.Th>{t('webMore.dashboards.colUpdated')}</Table.Th>
            <Table.Th w={40} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((d) => (
            <Table.Tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => open(d)}>
              <Table.Td>
                <Group gap={8} wrap="nowrap">
                  <DashboardIcon name={d.displayIcon} size={16} />
                  <Text size="sm" fw={500} lineClamp={1}>
                    {d.displayName || d.name}
                  </Text>
                  {d.pinned && <IconPin size={12} style={{ flexShrink: 0, opacity: 0.6 }} />}
                  {d.showInApp && (
                    <Badge variant="light" color="success" size="xs" style={{ textTransform: 'none' }}>
                      {t('webMore.dashboards.inApp')}
                    </Badge>
                  )}
                </Group>
              </Table.Td>
              <Table.Td>
                <Text size="sm" c="dimmed">{audienceLabel(d)}</Text>
              </Table.Td>
              <Table.Td>
                <Text size="sm" c="dimmed">{`${SOURCE_LABEL[d.source] || 'HTML'} · v${d.version}`}</Text>
              </Table.Td>
              <Table.Td>
                <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                  {timeAgo(d.updatedAt)}
                  {d.updatedByName ? ` · ${d.updatedByName}` : ''}
                </Text>
              </Table.Td>
              <Table.Td>{actionsMenu(d)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Card>
  );

  const sectionBody = (items: CustomDashboardSummary[]) =>
    prefs.view === 'list' ? (
      listTable(items)
    ) : (
      <SimpleGrid cols={{ base: 1, sm: 2, xl: guideBeside ? 2 : 3 }} spacing="md">
        {items.map(card)}
      </SimpleGrid>
    );

  const guideBeside = canManage && dashboards.length < GUIDE_SIDE_MAX;

  const toolbar = (
    <Stack gap="xs" mb="lg">
      <Group gap="xs" wrap="wrap">
        <TextInput
          placeholder={t('webMore.dashboards.search')}
          leftSection={<IconSearch size={15} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          rightSection={
            query ? (
              <ActionIcon variant="subtle" color="neutral" size="sm" onClick={() => setQuery('')} aria-label={t('app.clear')}>
                <IconX size={14} />
              </ActionIcon>
            ) : null
          }
          style={{ flex: '1 1 220px', maxWidth: 360 }}
        />
        <Select
          aria-label={t('webMore.dashboards.colBuilt')}
          value={source}
          onChange={(v) => setSource((v as DashboardSource | 'all') || 'all')}
          data={[
            { value: 'all', label: t('webMore.dashboards.anySource') },
            { value: 'claude', label: 'Claude' },
            { value: 'chatgpt', label: 'ChatGPT' },
            { value: 'other', label: 'HTML' },
          ]}
          allowDeselect={false}
          w={140}
        />
        <Select
          aria-label={t('webMore.dashboards.colVisible')}
          value={audience}
          onChange={(v) => setAudience((v as Audience) || 'all')}
          data={[
            { value: 'all', label: t('webMore.dashboards.anyAudience') },
            { value: 'everyone', label: t('webMore.dashboards.audienceAll') },
            { value: 'roles', label: t('webMore.dashboards.audienceRoles') },
            { value: 'members', label: t('webMore.dashboards.audiencePeople') },
          ]}
          allowDeselect={false}
          w={180}
        />
        <Chip size="sm" checked={inAppOnly} onChange={setInAppOnly} variant="outline">
          {t('webMore.dashboards.inAppOnly')}
        </Chip>
        <Chip size="sm" checked={pinnedOnly} onChange={setPinnedOnly} variant="outline">
          {t('webMore.dashboards.pinnedOnly')}
        </Chip>
        <Group gap="xs" ml="auto" wrap="nowrap">
          <Select
            aria-label={t('webMore.dashboards.sortUpdated')}
            value={prefs.sort}
            onChange={(v) => savePrefs({ sort: v === 'name' ? 'name' : 'updated' })}
            data={[
              { value: 'updated', label: t('webMore.dashboards.sortUpdated') },
              { value: 'name', label: t('webMore.dashboards.sortName') },
            ]}
            allowDeselect={false}
            w={170}
          />
          <SegmentedControl
            value={prefs.view}
            onChange={(v) => savePrefs({ view: v === 'list' ? 'list' : 'cards' })}
            data={[
              {
                value: 'cards',
                label: (
                  <Tooltip label={t('webMore.dashboards.viewCards')}>
                    <IconLayoutGrid size={16} aria-label={t('webMore.dashboards.viewCards')} style={{ display: 'block' }} />
                  </Tooltip>
                ),
              },
              {
                value: 'list',
                label: (
                  <Tooltip label={t('webMore.dashboards.viewList')}>
                    <IconList size={16} aria-label={t('webMore.dashboards.viewList')} style={{ display: 'block' }} />
                  </Tooltip>
                ),
              },
            ]}
          />
        </Group>
      </Group>
      {filtersOn && (
        <Group gap="xs">
          <Text size="xs" c="dimmed">
            {t('webMore.dashboards.countOf', { n: filtered.length, total: dashboards.length })}
          </Text>
          <Button variant="subtle" size="compact-xs" onClick={clearFilters}>
            {t('webMore.dashboards.clearFilters')}
          </Button>
        </Group>
      )}
    </Stack>
  );

  const listArea = isLoading ? (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} height={110} radius="lg" />
      ))}
    </SimpleGrid>
  ) : dashboards.length === 0 ? (
    <Card className="glass-panel" radius="lg" p="xl">
      <Stack align="flex-start" gap="xs">
        <IconLayoutDashboard size={32} stroke={1.5} />
        <Text fw={700}>{t('webMore.dashboards.empty')}</Text>
        <Text size="sm" c="dimmed">
          {canManage ? t('webMore.dashboards.emptyManage') : t('webMore.dashboards.emptyView')}
        </Text>
      </Stack>
    </Card>
  ) : (
    <>
      {toolbar}
      {filtered.length === 0 ? (
        <Card className="glass-panel" radius="lg" p="xl">
          <Stack align="flex-start" gap="xs">
            <Text fw={600}>{t('webMore.dashboards.noMatch')}</Text>
            <Button variant="default" size="xs" onClick={clearFilters}>
              {t('webMore.dashboards.clearFilters')}
            </Button>
          </Stack>
        </Card>
      ) : (
        <Stack gap="lg">
          {sections.map((sec) => {
            if (!sec.title) return <div key={sec.key}>{sectionBody(sec.items)}</div>;
            // While searching, every matching group stays open.
            const collapsed = !filtersOn && prefs.collapsed.includes(sec.key);
            const toggle = () =>
              savePrefs({ collapsed: collapsed ? prefs.collapsed.filter((k) => k !== sec.key) : [...prefs.collapsed, sec.key] });
            return (
              <div key={sec.key}>
                <Group justify="space-between" mb="xs" wrap="nowrap">
                  <UnstyledButton onClick={toggle} aria-expanded={!collapsed} style={{ minWidth: 0 }}>
                    <Group gap={6} wrap="nowrap">
                      {collapsed ? <IconChevronRight size={16} /> : <IconChevronDown size={16} />}
                      {sec.key === UNGROUPED ? <IconFolderOff size={16} opacity={0.6} /> : <IconFolder size={16} opacity={0.6} />}
                      <Text fw={600} size="sm" truncate>
                        {sec.title}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {sec.items.length}
                      </Text>
                    </Group>
                  </UnstyledButton>
                  {sec.key !== UNGROUPED && (
                    <Menu position="bottom-end" withinPortal>
                      <Menu.Target>
                        <ActionIcon variant="subtle" color="neutral" size="sm" aria-label={t('webMore.dashboards.groupActions')}>
                          <IconDots size={14} />
                        </ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item
                          leftSection={<IconPencil size={14} />}
                          onClick={() => {
                            setRenameDraft(sec.key);
                            setRenaming(sec.key);
                          }}
                        >
                          {t('webMore.dashboards.renameGroup')}
                        </Menu.Item>
                        <Menu.Item color="danger" leftSection={<IconFolderOff size={14} />} onClick={() => setRemovingGroup(sec.key)}>
                          {t('webMore.dashboards.removeGroup')}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  )}
                </Group>
                <Collapse expanded={!collapsed}>{sectionBody(sec.items)}</Collapse>
              </div>
            );
          })}
        </Stack>
      )}
    </>
  );

  return (
    <div>
      <Group justify="space-between" mb="lg" align="flex-end" wrap="wrap" gap="sm">
        <div>
          <Title order={2}>{t('webMore.dashboards.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webMore.dashboards.subtitle')}
          </Text>
        </div>
        {canManage && (
          <Group gap="xs">
            {!guideBeside && !isLoading && (
              <Button
                variant="default"
                leftSection={<IconHelpCircle size={16} />}
                onClick={() => guideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              >
                {t('webMore.dashboards.howToBuild')}
              </Button>
            )}
            <Button leftSection={<IconPlus size={16} />} onClick={openCreate}>
              {t('webMore.dashboards.new')}
            </Button>
          </Group>
        )}
      </Group>

      {guideBeside ? (
        <Grid gap="lg">
          <Grid.Col span={{ base: 12, lg: 8 }}>{listArea}</Grid.Col>
          <Grid.Col span={{ base: 12, lg: 4 }}>
            <AiPromptHelp onOpenGuide={() => guideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
          </Grid.Col>
        </Grid>
      ) : (
        listArea
      )}

      {canManage && !isLoading && (
        <div ref={guideRef} style={{ marginTop: 'var(--mantine-spacing-xl)', scrollMarginTop: 80 }}>
          <DashboardGuide
            canOpenLiveConnect={hasPermission(Permission.MANAGE_SETTINGS)}
            defaultOpen={dashboards.length === 0 ? ['connect', 'create', 'prompts'] : ['connect']}
          />
        </div>
      )}

      <Modal opened={!!moving} onClose={() => setMoving(null)} title={t('webMore.dashboards.moveToGroup')} centered>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (moving) setGroup(moving, groupDraft);
          }}
        >
          <Text size="sm" fw={500} mb="xs">
            {moving?.displayName || moving?.name}
          </Text>
          <Autocomplete
            label={t('webMore.dashboards.groupLabel')}
            placeholder={t('webMore.dashboards.groupPlaceholder')}
            description={t('webMore.dashboards.groupHelp')}
            data={groupNames}
            value={groupDraft}
            onChange={setGroupDraft}
            maxLength={60}
            data-autofocus
          />
          <Group justify="flex-end" mt="lg">
            <Button variant="default" onClick={() => setMoving(null)}>
              {t('app.cancel')}
            </Button>
            <Button type="submit" loading={busy}>
              {t('app.save')}
            </Button>
          </Group>
        </form>
      </Modal>

      <Modal opened={!!renaming} onClose={() => setRenaming(null)} title={t('webMore.dashboards.renameGroup')} centered>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (renaming && renameDraft.trim()) renameGroup(renaming, renameDraft);
          }}
        >
          <TextInput
            label={t('webMore.dashboards.groupLabel')}
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.currentTarget.value)}
            maxLength={60}
            data-autofocus
          />
          <Group justify="flex-end" mt="lg">
            <Button variant="default" onClick={() => setRenaming(null)}>
              {t('app.cancel')}
            </Button>
            <Button type="submit" loading={busy} disabled={!renameDraft.trim()}>
              {t('app.save')}
            </Button>
          </Group>
        </form>
      </Modal>

      <Modal opened={!!removingGroup} onClose={() => setRemovingGroup(null)} title={t('webMore.dashboards.removeGroup')} centered>
        <Text size="sm">{t('webMore.dashboards.removeGroupWarn', { name: removingGroup ?? '' })}</Text>
        <Group justify="flex-end" mt="lg">
          <Button variant="default" onClick={() => setRemovingGroup(null)}>
            {t('app.cancel')}
          </Button>
          <Button color="danger" loading={busy} onClick={() => removingGroup && renameGroup(removingGroup, '')}>
            {t('webMore.dashboards.removeGroup')}
          </Button>
        </Group>
      </Modal>

      <Modal opened={!!toDelete} onClose={() => setToDelete(null)} title={t('webMore.dashboards.deleteTitle')} centered>
        <Text size="sm">{t('webMore.dashboards.deleteWarn', { name: toDelete?.displayName || toDelete?.name })}</Text>
        <Group justify="flex-end" mt="lg">
          <Button variant="default" onClick={() => setToDelete(null)}>
            {t('app.cancel')}
          </Button>
          <Button color="danger" loading={deleting} onClick={doDelete}>
            {t('app.delete')}
          </Button>
        </Group>
      </Modal>

      <DashboardEditorModal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        dashboard={editing}
        onSaved={(saved) => {
          refresh();
          if (!editing) router.push(`/dashboard/custom-dashboards/${saved.id}`);
        }}
      />
    </div>
  );
}
