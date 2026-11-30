'use client';

import { Badge, Card, Group, Stack, Text } from '@mantine/core';
import { IconUsersGroup } from '@tabler/icons-react';
import { useT, type AppT } from '@/i18n/app';
import type { StudioBriefPlanRecipients } from '@/services/video-studio-briefs.service';
import { briefDaysLabel, briefModeLabel, type BriefDraft, type BriefRefs } from './useBriefRefs';

export interface BriefPerson {
  id: string;
  name: string;
  /** Where the person comes from: "Picked", "Team Showroom" … */
  via: string[];
}

/** The people a plan reaches that the web can name: picked members plus every member of the picked teams. */
export function resolveBriefPeople(t: AppT, r: StudioBriefPlanRecipients, refs: BriefRefs): BriefPerson[] {
  const people = new Map<string, BriefPerson>();
  const add = (id: string, name: string | null, via: string) => {
    const row = people.get(id) ?? { id, name: name || t('webStudioBriefs.preview.member'), via: [] };
    if (!row.via.includes(via)) row.via.push(via);
    people.set(id, row);
  };
  for (const id of r.userIds) add(id, refs.memberName(id), t('webStudioBriefs.preview.viaPicked'));
  for (const teamId of r.teamIds) {
    const team = refs.teams.find((x) => x.id === teamId);
    if (!team) continue;
    const via = t('webStudioBriefs.preview.viaTeam', { name: team.name });
    for (const m of team.members) add(m.id, m.name || refs.memberName(m.id), via);
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** "Who gets what": every person the plan reaches and the drafts each gets every morning. */
export function BriefWhoGetsWhat({
  draft,
  refs,
  serverMembers,
}: {
  draft: BriefDraft;
  refs: BriefRefs;
  /** The server's resolved people for the saved recipients (includes work-group doers); null = not saved yet. */
  serverMembers?: { userId: string; name: string | null }[] | null;
}) {
  const { t } = useT();
  const local = resolveBriefPeople(t, draft.recipients, refs);
  const people: BriefPerson[] = serverMembers
    ? serverMembers
        .map((m) => ({
          id: m.userId,
          name: m.name || refs.memberName(m.userId) || t('webStudioBriefs.preview.member'),
          via: local.find((p) => p.id === m.userId)?.via ?? [],
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : local;
  const groups = (serverMembers ? [] : draft.recipients.workGroupIds).map(
    (id) => refs.groups.find((g) => g.id === id)?.path || refs.groups.find((g) => g.id === id)?.name || t('webStudioBriefs.preview.workGroup'),
  );
  const empty = people.length === 0 && groups.length === 0;

  return (
    <Card withBorder radius="md" p="sm">
      <Stack gap="xs">
        <Group gap={6}>
          <IconUsersGroup size={16} />
          <Text size="sm" fw={600}>{t('webStudioBriefs.preview.title')}</Text>
        </Group>
        {empty ? (
          <Text size="sm" c="dimmed">{t('webStudioBriefs.preview.empty')}</Text>
        ) : (
          <>
            <Text size="sm">
              {t('webStudioBriefs.preview.each', {
                count: draft.count,
                mode: briefModeLabel(t, draft.mode),
                seconds: draft.targetSeconds,
                aspect: draft.aspect,
                time: draft.time,
                days: briefDaysLabel(t, draft.days),
              })}
            </Text>
            <Stack gap={4}>
              {people.map((p) => (
                <Group key={p.id} gap="xs" justify="space-between" wrap="nowrap">
                  <Text size="sm" truncate>{p.name}</Text>
                  <Group gap={4} wrap="wrap" justify="flex-end">
                    {p.via.map((v) => (
                      <Badge key={v} size="xs" variant="light" color="neutral">{v}</Badge>
                    ))}
                  </Group>
                </Group>
              ))}
              {groups.map((name, i) => (
                <Text key={`${name}-${i}`} size="sm" c="dimmed">{t('webStudioBriefs.preview.group', { name })}</Text>
              ))}
            </Stack>
            {people.length > 0 && (
              <Text size="xs" c="dimmed">
                {t('webStudioBriefs.preview.total', { people: people.length, scripts: people.length * draft.count })}
              </Text>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}
