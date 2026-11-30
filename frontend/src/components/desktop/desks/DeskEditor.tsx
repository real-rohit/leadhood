'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Alert, Button, Group, Modal, MultiSelect, NavLink, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useDashboards } from '../widgets/data';
import { useGalleryWidgets } from '@/components/custom-widgets/api';
import { DashboardIcon } from '@/components/custom-dashboards/icons';
import { WIDGET_BY_KIND } from '../widgets/registry';
import type { WidgetKind, WidgetSize } from '../widgets/types';
import { useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { SHORTCUTS, Shortcut, matches } from '../shortcuts';
import { DESK_ROLES, DESK_WIDGET_KINDS, deskName, useAllDesks, useDeskMutations, type DashboardDesk, type DeskWidget } from './api';

const SIZE_KEY: Record<WidgetSize, AppKey> = {
  small: 'webDesktopWidgets.menu.small',
  medium: 'webDesktopWidgets.menu.medium',
  large: 'webDesktopWidgets.menu.large',
  xlarge: 'webDesktopWidgets.menu.xlarge',
};
const ROLE_KEY: Record<(typeof DESK_ROLES)[number], AppKey> = {
  owner: 'webSettings.role.owner',
  admin: 'webSettings.role.admin',
  manager: 'webSettings.role.manager',
  agent: 'webSettings.role.agent',
};

type Draft = { id?: string; name: string; preset: DashboardDesk['preset']; dashboardIds: string[]; widgets: DeskWidget[]; roles: string[]; members: string[]; givenTo: string[] };

const blank = (): Draft => ({ name: '', preset: null, dashboardIds: [], widgets: [], roles: [], members: [], givenTo: [] });

/**
 * "Edit desks" (owner / admin): the desks on the left, the chosen one on the right — its name,
 * dashboards (in order), widgets with a size each, the roles that get it and members it is also
 * given to. Members given a desk by name are kept on their member config (assign endpoint).
 */
export function DeskEditor({ opened, onClose, initialId }: { opened: boolean; onClose: () => void; initialId?: string | null }) {
  const { t } = useT();
  const all = useAllDesks(opened);
  const dashboards = useDashboards();
  const customWidgets = useGalleryWidgets(opened);
  const { data: members = [] } = useTeamMembers();
  const { save, remove, assign } = useDeskMutations();
  const desks = useMemo(() => all.data?.desks ?? [], [all.data]);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);

  // Open on the desk that was on screen (or the first).
  useEffect(() => {
    if (!opened || !desks.length) return;
    setSelected((s) => (s && (s === 'new' || desks.some((d) => d.id === s)) ? s : initialId && desks.some((d) => d.id === initialId) ? initialId : desks[0].id));
  }, [opened, desks, initialId]);

  useEffect(() => {
    if (selected === 'new') return setDraft(blank());
    const d = desks.find((x) => x.id === selected);
    if (!d) return;
    setDraft({
      id: d.id,
      name: deskName(d, t),
      preset: d.preset,
      dashboardIds: d.dashboardIds,
      widgets: d.widgets,
      roles: d.roles,
      members: Array.from(new Set([...d.userIds, ...d.givenTo])),
      givenTo: d.givenTo,
    });
    // t is stable per locale; a re-render must not reset the form being edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, desks]);

  const toggleWidget = (kind: WidgetKind, on: boolean) =>
    setDraft((d) => ({ ...d, widgets: on ? [...d.widgets, { kind, size: WIDGET_BY_KIND[kind].defaultSize === 'xlarge' ? 'large' : WIDGET_BY_KIND[kind].defaultSize }] : d.widgets.filter((w) => w.kind !== kind) }));
  const sizeWidget = (kind: WidgetKind, size: WidgetSize) => setDraft((d) => ({ ...d, widgets: d.widgets.map((w) => (w.kind === kind ? { ...w, size } : w)) }));

  // Widget Studio widgets, one entry each (by widgetId).
  const toggleCustom = (widgetId: string, size: WidgetSize, on: boolean) =>
    setDraft((d) => ({ ...d, widgets: on ? [...d.widgets, { kind: 'custom', size, widgetId }] : d.widgets.filter((w) => !(w.kind === 'custom' && w.widgetId === widgetId)) }));
  const sizeCustom = (widgetId: string, size: WidgetSize) =>
    setDraft((d) => ({ ...d, widgets: d.widgets.map((w) => (w.kind === 'custom' && w.widgetId === widgetId ? { ...w, size } : w)) }));

  const onSave = async () => {
    try {
      const saved = await save.mutateAsync({
        id: draft.id,
        name: draft.name.trim(),
        preset: draft.preset,
        dashboardIds: draft.dashboardIds,
        widgets: draft.widgets,
        roles: draft.roles,
        userIds: draft.members,
      });
      // Members taken off the list also lose a desk that was given to them one by one.
      const dropped = draft.givenTo.filter((u) => !draft.members.includes(u));
      await Promise.all(dropped.map((userId) => assign.mutateAsync({ id: saved.id, userId, give: false })));
      setSelected(saved.id);
      notifications.show({ color: 'green', message: t('webDesktopDesks.editor.saved') });
    } catch {
      notifications.show({ color: 'red', message: t('webDesktopDesks.editor.failed') });
    }
  };
  // ⌘/Ctrl+S saves the desk while the editor is open.
  const saveRef = useRef(onSave);
  useEffect(() => {
    saveRef.current = onSave;
  });
  const canSave = !!draft.name.trim() && !save.isPending;
  useEffect(() => {
    if (!opened) return;
    const onKey = (e: KeyboardEvent) => {
      if (!matches(e, SHORTCUTS.save)) return;
      e.preventDefault();
      if (canSave) void saveRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, canSave]);

  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setConfirmDelete(false), [selected]);
  const onDelete = async () => {
    const id = draft.id;
    if (!id) return;
    if (!confirmDelete) return setConfirmDelete(true);
    try {
      await remove.mutateAsync(id);
      setSelected(null);
      notifications.show({ message: t('webDesktopDesks.editor.deleted') });
    } catch {
      notifications.show({ color: 'red', message: t('webDesktopDesks.editor.failed') });
    }
  };

  const dashOptions = (dashboards.data?.dashboards ?? []).map((d) => ({ value: d.id, label: d.displayName }));
  const sizeData = (kind: WidgetKind) => WIDGET_BY_KIND[kind].sizes.filter((s) => s !== 'xlarge').map((s) => ({ value: s, label: t(SIZE_KEY[s]) }));

  return (
    <Modal opened={opened} onClose={onClose} title={t('webDesktopDesks.editor.title')} size="xl" radius="lg" data-testid="desk-editor">
      <Text size="sm" c="dimmed" mb="md">
        {t('webDesktopDesks.editor.intro')}
      </Text>
      {all.data && !all.data.saved ? (
        <Alert mb="md" variant="light">
          {t('webDesktopDesks.editor.presetNote')}
        </Alert>
      ) : null}
      <Group align="flex-start" gap="lg" wrap="nowrap">
        <Stack gap={2} w={200} style={{ flexShrink: 0 }}>
          {desks.map((d) => (
            <NavLink key={d.id} label={deskName(d, t)} active={selected === d.id} onClick={() => setSelected(d.id)} data-testid={`desk-editor-item-${d.id}`} />
          ))}
          <Button variant="subtle" leftSection={<IconPlus size={16} />} justify="flex-start" onClick={() => setSelected('new')} data-testid="desk-editor-new">
            {t('webDesktopDesks.editor.new')}
          </Button>
        </Stack>

        <Stack gap="md" style={{ flex: 1, minWidth: 0 }}>
          <TextInput label={t('webDesktopDesks.editor.name')} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })} maxLength={60} required data-testid="desk-editor-name" />
          <MultiSelect
            label={t('webDesktopDesks.editor.dashboards')}
            description={t('webDesktopDesks.editor.dashboardsHint')}
            data={dashOptions}
            value={draft.dashboardIds}
            onChange={(v) => setDraft({ ...draft, dashboardIds: v.slice(0, 8) })}
            searchable
            clearable
            data-testid="desk-editor-dashboards"
          />
          <div>
            <Text size="sm" fw={500} mb={6}>
              {t('webDesktopDesks.editor.widgets')}
            </Text>
            <Stack gap={6}>
              {DESK_WIDGET_KINDS.map((kind) => {
                const on = draft.widgets.find((w) => w.kind === kind);
                return (
                  <Group key={kind} justify="space-between" wrap="nowrap">
                    <Switch label={t(WIDGET_BY_KIND[kind].title)} checked={!!on} onChange={(e) => toggleWidget(kind, e.currentTarget.checked)} data-testid={`desk-editor-widget-${kind}`} />
                    {on ? (
                      <Select size="xs" w={140} aria-label={t('webDesktopDesks.editor.size')} data={sizeData(kind)} value={on.size} onChange={(v) => v && sizeWidget(kind, v as WidgetSize)} allowDeselect={false} />
                    ) : null}
                  </Group>
                );
              })}
            </Stack>
          </div>
          {(customWidgets.data?.widgets.length ?? 0) > 0 ? (
            <div data-testid="desk-editor-custom">
              <Text size="sm" fw={500} mb={2}>
                {t('webWidgetStudio.desk.title')}
              </Text>
              <Text size="xs" c="dimmed" mb={6}>
                {t('webWidgetStudio.desk.hint')}
              </Text>
              <Stack gap={6}>
                {customWidgets.data!.widgets.map((cw) => {
                  const on = draft.widgets.find((w) => w.kind === 'custom' && w.widgetId === cw.id);
                  return (
                    <Group key={cw.id} justify="space-between" wrap="nowrap">
                      <Switch
                        label={
                          <Group gap={6} wrap="nowrap">
                            <DashboardIcon name={cw.icon} size={15} />
                            <span>{cw.name}</span>
                          </Group>
                        }
                        checked={!!on}
                        onChange={(e) => toggleCustom(cw.id, cw.defaultSize === 'xlarge' ? 'large' : cw.defaultSize, e.currentTarget.checked)}
                        data-testid={`desk-editor-custom-${cw.id}`}
                      />
                      {on ? (
                        <Select size="xs" w={140} aria-label={t('webDesktopDesks.editor.size')} data={cw.sizes.filter((s) => s !== 'xlarge').map((s) => ({ value: s, label: t(SIZE_KEY[s]) }))} value={on.size} onChange={(v) => v && sizeCustom(cw.id, v as WidgetSize)} allowDeselect={false} />
                      ) : null}
                    </Group>
                  );
                })}
              </Stack>
            </div>
          ) : null}
          <MultiSelect
            label={t('webDesktopDesks.editor.roles')}
            description={t('webDesktopDesks.editor.rolesHint')}
            data={DESK_ROLES.map((r) => ({ value: r, label: t(ROLE_KEY[r]) }))}
            value={draft.roles}
            onChange={(v) => setDraft({ ...draft, roles: v })}
            data-testid="desk-editor-roles"
          />
          <MultiSelect
            label={t('webDesktopDesks.editor.members')}
            data={members.map((m) => ({ value: m.id, label: m.name }))}
            value={draft.members}
            onChange={(v) => setDraft({ ...draft, members: v })}
            searchable
            clearable
          />
          <Group justify="space-between">
            {draft.id ? (
              confirmDelete ? (
                <Group gap="xs">
                  <Text size="sm">{t('webDesktopDesks.editor.deleteConfirm')}</Text>
                  <Button size="xs" color="red" onClick={onDelete} loading={remove.isPending} data-testid="desk-editor-delete-confirm">
                    {t('webDesktopDesks.editor.delete')}
                  </Button>
                  <Button size="xs" variant="default" onClick={() => setConfirmDelete(false)}>
                    {t('app.cancel')}
                  </Button>
                </Group>
              ) : (
                <ActionIcon variant="subtle" color="red" size="lg" aria-label={t('webDesktopDesks.editor.delete')} onClick={onDelete} data-testid="desk-editor-delete">
                  <IconTrash size={18} />
                </ActionIcon>
              )
            ) : (
              <span />
            )}
            <Button onClick={onSave} loading={save.isPending} disabled={!draft.name.trim()} data-testid="desk-editor-save" rightSection={<Shortcut keys={SHORTCUTS.save} className="vq-kbd--on-primary" />}>
              {t('webDesktopDesks.editor.save')}
            </Button>
          </Group>
        </Stack>
      </Group>
    </Modal>
  );
}
