'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AppT } from '@/i18n/app';
import { useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { TaskEngineAdmin, type WorkGroup, type WorkTeam } from '@/services/task-engine.service';
import { SitesService } from '@/services/sites.service';
import { SocialService } from '@/services/social.service';
import { STUDIO_BRIEF_ALL_DAYS, type StudioBriefPlan, type StudioBriefPlanInput } from '@/services/video-studio-briefs.service';

export interface BriefRefOption {
  value: string;
  label: string;
}

/**
 * Names for the brief plan screens: members (everyone), teams + work groups (owner / admin pick
 * them), categories and live offers (the plan's focus). Each list loads once and is shared.
 */
export function useBriefRefs({ isAdmin, focus }: { isAdmin: boolean; focus: boolean }) {
  const members = useTeamMembers();
  const teams = useQuery<WorkTeam[]>({
    queryKey: ['te-teams'],
    queryFn: () => TaskEngineAdmin.teams(),
    enabled: isAdmin,
    staleTime: 60_000,
    retry: false,
  });
  const groups = useQuery<WorkGroup[]>({
    queryKey: ['te-groups'],
    queryFn: () => TaskEngineAdmin.groups(),
    enabled: isAdmin,
    staleTime: 60_000,
    retry: false,
  });
  const categories = useQuery({
    queryKey: ['studio-brief-categories'],
    queryFn: () => SitesService.categories(),
    enabled: focus,
    staleTime: 60_000,
    retry: false,
  });
  const offers = useQuery({
    queryKey: ['studio-new-offers'],
    queryFn: () => SocialService.offers.list(),
    enabled: focus,
    staleTime: 60_000,
    retry: false,
  });

  return useMemo(() => {
    const memberName = new Map((members.data ?? []).map((m) => [m.id, m.name]));
    return {
      members: (members.data ?? []).map((m) => ({ value: m.id, label: m.name })) as BriefRefOption[],
      memberName: (id: string) => memberName.get(id) ?? null,
      teams: teams.data ?? [],
      teamOptions: (teams.data ?? []).map((t) => ({ value: t.id, label: t.name })) as BriefRefOption[],
      groups: groups.data ?? [],
      groupOptions: (groups.data ?? []).map((g) => ({ value: g.id, label: g.path || g.name })) as BriefRefOption[],
      categoryOptions: (Array.isArray(categories.data) ? categories.data : []).map((c) => ({ value: c.id, label: c.name })) as BriefRefOption[],
      offerOptions: (offers.data ?? [])
        .filter((o) => o.state === 'live')
        .map((o) => ({ value: o.id, label: o.title })) as BriefRefOption[],
    };
  }, [members.data, teams.data, groups.data, categories.data, offers.data]);
}

export type BriefRefs = ReturnType<typeof useBriefRefs>;

/** "every day", "Mon, Wed, Fri" … */
export function briefDaysLabel(t: AppT, days: number[] | undefined): string {
  const set = [...new Set(days ?? [])].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  if (set.length === 0) return t('webStudioBriefs.days.none');
  if (set.length === STUDIO_BRIEF_ALL_DAYS.length) return t('webStudioBriefs.days.all');
  return set.map((d) => t(`webStudioBriefs.day.${d}` as Parameters<AppT>[0])).join(', ');
}

/** On camera / Faceless / Avatar / Mixed. */
export function briefModeLabel(t: AppT, mode: StudioBriefPlan['mode'] | undefined): string {
  if (mode === 'mixed') return t('webStudioBriefs.mode.mixed');
  return t(`webStudio.mode.${mode ?? 'on_camera'}` as Parameters<AppT>[0]);
}

/** Plan input with every key present (a saved plan or a new draft). */
export type BriefDraft = Required<StudioBriefPlanInput>;
