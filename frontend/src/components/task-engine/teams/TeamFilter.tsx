'use client';

import React from 'react';
import { Select } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTe } from '@/i18n/task-engine';
import { TaskEngineAdmin } from '@/services/task-engine.service';

/** The org's teams (people sets) for a filter. */
export function useTeams() {
  return useQuery({
    queryKey: ['task-engine-teams'],
    queryFn: () => TaskEngineAdmin.teams(),
    staleTime: 60_000,
  });
}

/** People of the chosen team, or null (no team chosen = everyone). */
export function useTeamPeople(teamId: string | null): Set<string> | null {
  const { data } = useTeams();
  if (!teamId) return null;
  return new Set(
    data?.find((x) => x.id === teamId)?.members.map((m) => m.id) ?? [],
  );
}

/** "All teams" / one team; hidden when the org has no teams. */
export function TeamFilter({
  value,
  onChange,
  w = 200,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  w?: number;
}) {
  const { t } = useTe();
  const { data } = useTeams();
  if (!data?.length) return null;
  return (
    <Select
      aria-label={t('nav.teams')}
      placeholder={t('teams.allTeams')}
      data={data.map((x) => ({ value: x.id, label: x.name }))}
      value={value}
      onChange={onChange}
      clearable
      w={w}
    />
  );
}
