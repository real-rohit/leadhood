'use client';

import React, { useEffect, useState } from 'react';
import { Badge, Group, Select } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { TaskEngineAdmin, type WorkGroup } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';

export const GROUPS_KEY = ['task-engine-groups'];

/** Colours an owner can give a group (Mantine palette names). */
export const GROUP_COLORS = ['blue', 'teal', 'green', 'lime', 'yellow', 'orange', 'red', 'pink', 'grape', 'violet', 'indigo', 'cyan', 'gray'];

/** The owner's groups — any name, any meaning. */
export function useWorkGroups(enabled = true) {
  return useQuery({
    queryKey: GROUPS_KEY,
    queryFn: () => TaskEngineAdmin.groups(),
    staleTime: 60_000,
    enabled,
  });
}

/** Picker rows: "Factory › Cutting". */
export const groupOptions = (groups: WorkGroup[] | undefined) =>
  (groups ?? []).map((g) => ({ value: g.id, label: g.path }));

/** Small coloured badges for the groups of a chain or checklist. */
export function GroupBadges({
  ids,
  groups,
}: {
  ids: string[] | undefined;
  groups: { id: string; name?: string; path?: string; color: string | null }[] | undefined;
}) {
  const byId = new Map((groups ?? []).map((g) => [g.id, g]));
  const list = (ids ?? []).map((id) => byId.get(id)).filter((g): g is NonNullable<typeof g> => !!g);
  if (!list.length) return null;
  return (
    <Group gap={4}>
      {list.map((g) => (
        <Badge key={g.id} size="sm" variant="light" color={g.color || 'gray'}>
          {g.path ?? g.name}
        </Badge>
      ))}
    </Group>
  );
}

/** "none" = work in no group (the server reads it the same way). */
export const NO_GROUP = 'none';

/**
 * The group filter a page shows (G3), remembered per page in this browser.
 * null = all groups. Storage may be blocked — the filter then just isn't kept.
 */
export function useGroupFilter(pageKey: string): [string | null, (v: string | null) => void] {
  const storageKey = `te-group-filter:${pageKey}`;
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    try {
      setValue(window.localStorage.getItem(storageKey) || null);
    } catch {
      // private window / storage blocked
    }
  }, [storageKey]);
  const set = (v: string | null) => {
    setValue(v);
    try {
      if (v) window.localStorage.setItem(storageKey, v);
      else window.localStorage.removeItem(storageKey);
    } catch {
      // private window / storage blocked
    }
  };
  return [value, set];
}

/** Picker: All groups / each group (with its sub-groups) / Not in any group. Hidden with no groups. */
export function GroupFilter({
  value,
  onChange,
  w = 260,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  w?: number;
}) {
  const { t } = useTe();
  const { data: groups } = useWorkGroups();
  if (!groups?.length) return null;
  // A remembered group that was deleted is simply ignored.
  const known = value === NO_GROUP || groups.some((g) => g.id === value);
  return (
    <Select
      aria-label={t('groupFilter.label')}
      placeholder={t('groupFilter.all')}
      data={[...groupOptions(groups), { value: NO_GROUP, label: t('groupsOv.none') }]}
      value={known ? value : null}
      onChange={onChange}
      clearable
      searchable
      w={w}
    />
  );
}
