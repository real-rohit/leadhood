'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useMemo, useState } from 'react';
import { ActionIcon, Button, Card, ColorSwatch, Group, Modal, Select, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { IconPencil, IconPlus, IconSearch, IconTrash } from '@tabler/icons-react';
import { TaskEngineAdmin, type WorkGroup } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';
import { GROUPS_KEY, GROUP_COLORS, useWorkGroups } from '../groups';

/** All ids under `id` (its sub-groups, their sub-groups…), so a group can't move inside itself. */
function descendants(groups: WorkGroup[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups) {
      if (g.parentId && out.has(g.parentId) && !out.has(g.id)) {
        out.add(g.id);
        grew = true;
      }
    }
  }
  return out;
}

function GroupModal({
  opened,
  group,
  groups,
  onClose,
}: {
  opened: boolean;
  group: WorkGroup | null;
  groups: WorkGroup[];
  onClose: () => void;
}) {
  const { t } = useTe();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [parentId, setParentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!opened) return;
    setName(group?.name ?? '');
    setColor(group?.color ?? null);
    setParentId(group?.parentId ?? null);
  }, [opened, group]);
  const parents = useMemo(() => {
    const blocked = group ? descendants(groups, group.id) : new Set<string>();
    return [
      { value: '', label: t('groups.parentNone') },
      ...groups.filter((g) => !blocked.has(g.id)).map((g) => ({ value: g.id, label: g.path })),
    ];
  }, [groups, group, t]);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim(), color, parentId: parentId || null };
      if (group) await TaskEngineAdmin.updateGroup(group.id, body);
      else await TaskEngineAdmin.createGroup(body);
      await queryClient.invalidateQueries({ queryKey: GROUPS_KEY });
      notifications.show({ color: 'success', message: t('common.saved') });
      onClose();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened={opened} onClose={onClose} title={group ? group.name : t('groups.add')}>
      <Stack>
        <TextInput
          label={t('groups.name')}
          placeholder={t('groups.namePlaceholder')}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          maxLength={80}
          required
          data-autofocus
        />
        <Select label={t('groups.parent')} data={parents} value={parentId ?? ''} onChange={(v) => setParentId(v || null)} />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t('groups.color')}
          </Text>
          <Group gap={6}>
            {GROUP_COLORS.map((c) => (
              <ColorSwatch
                key={c}
                component="button"
                type="button"
                color={`var(--mantine-color-${c}-6)`}
                onClick={() => setColor(color === c ? null : c)}
                aria-label={c}
                aria-pressed={color === c}
                style={{ cursor: 'pointer', outline: color === c ? '2px solid var(--mantine-color-text)' : undefined, outlineOffset: 2 }}
              />
            ))}
          </Group>
        </Stack>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!name.trim()}>
            {t('common.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Settings → Groups: the owner's own way to sort chains and checklists. */
export function GroupsSettings({ canEdit }: { canEdit: boolean }) {
  const { t } = useTe();
  const queryClient = useQueryClient();
  const { data: groups, isLoading } = useWorkGroups();
  const [editing, setEditing] = useState<WorkGroup | null>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const remove = async (g: WorkGroup) => {
    if (!(await askConfirm(t('groups.deleteConfirm', { name: g.path }), { danger: true }))) return;
    try {
      await TaskEngineAdmin.deleteGroup(g.id);
      await queryClient.invalidateQueries({ queryKey: GROUPS_KEY });
      void queryClient.invalidateQueries({ queryKey: ['task-engine-templates'] });
      void queryClient.invalidateQueries({ queryKey: ['task-engine-checklists'] });
      notifications.show({ color: 'success', message: t('groups.deleted') });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    }
  };

  // Parents first, each followed by its sub-groups.
  const ordered = useMemo(() => [...(groups ?? [])].sort((a, b) => a.path.localeCompare(b.path)), [groups]);
  const q = search.trim().toLowerCase();
  const shown = q ? ordered.filter((g) => g.path.toLowerCase().includes(q)) : ordered;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Text size="sm" c="dimmed" maw={640}>
          {t('groups.intro')}
        </Text>
        {canEdit && (
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            {t('groups.add')}
          </Button>
        )}
      </Group>
      {!isLoading && !ordered.length && (
        <Card withBorder radius="md" p="lg">
          <Text c="dimmed">{t('groups.empty')}</Text>
        </Card>
      )}
      {ordered.length > 0 && (
        <TextInput
          leftSection={<IconSearch size={16} />}
          placeholder={t('groups.search')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
      )}
      {ordered.length > 0 && !shown.length && <Text c="dimmed">{t('common.noSearchMatch')}</Text>}
      {shown.map((g) => (
        <Card key={g.id} withBorder radius="md" p="sm">
          <Group justify="space-between" wrap="nowrap">
            <Group gap="sm" wrap="nowrap">
              <ColorSwatch color={`var(--mantine-color-${g.color || 'gray'}-6)`} size={14} />
              <Stack gap={0}>
                <Text fw={600}>{g.path}</Text>
                <Text size="xs" c="dimmed">
                  {t('groups.counts', { chains: g.chains, checklists: g.checklists })}
                </Text>
              </Stack>
            </Group>
            {canEdit && (
              <Group gap={4} wrap="nowrap">
                <ActionIcon
                  variant="subtle"
                  onClick={() => {
                    setEditing(g);
                    setOpen(true);
                  }}
                  aria-label={t('common.edit')}
                >
                  <IconPencil size={16} />
                </ActionIcon>
                <ActionIcon variant="subtle" color="danger" onClick={() => void remove(g)} aria-label={t('common.delete')}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            )}
          </Group>
        </Card>
      ))}
      <GroupModal opened={open} group={editing} groups={groups ?? []} onClose={() => setOpen(false)} />
    </Stack>
  );
}
