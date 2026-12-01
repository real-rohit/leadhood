'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Stack,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import api from '@/utils/api';
import {
  FollowupCampaignModal,
  type FollowupCampaign,
} from './FollowupCampaignModal';
import { formatCampaignGap } from './campaign-gap';
import { useT } from '@/i18n/app';

export function FollowupCampaignsPanel() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { t } = useT();
  const [modalOpened, setModalOpened] = useState(false);
  const [editing, setEditing] = useState<FollowupCampaign | null>(null);

  const { data: campaigns = [], isLoading } = useQuery<FollowupCampaign[]>({
    queryKey: ['followup-campaigns'],
    queryFn: () => api.get('/v1/followups/campaigns'),
    refetchInterval: (query) =>
      (query.state.data || []).some((c) => c.kickoffInProgress) ? 4000 : 15000,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/followups/campaigns/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['followup-campaigns'] });
      notifications.show({ color: 'neutral', message: t('webWork.fu.campaignDeleted') });
    },
  });

  const kickoffMutation = useMutation({
    mutationFn: (id: string) => api.post(`/v1/followups/campaigns/${id}/kickoff`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['followup-campaigns'] });
      queryClient.invalidateQueries({ queryKey: ['followup-instance-queues'] });
      notifications.show({
        color: 'success',
        message: t('webWork.fu.kickoffStarted'),
      });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        message: err?.response?.data?.message || t('webWork.fu.kickoffFailed'),
      });
    },
  });

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <div>
          <Title order={5}>{t('webWork.fu.tabCampaigns')}</Title>
          <Text size="xs" c="dimmed">
            {t('webWork.fu.campaignsHint')}
          </Text>
        </div>
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() => {
            setEditing(null);
            setModalOpened(true);
          }}
        >
          {t('webWork.fu.newCampaign')}
        </Button>
      </Group>

      {isLoading ? (
        <Loader />
      ) : campaigns.length === 0 ? (
        <Text c="dimmed" size="sm">
          {t('webWork.fu.noCampaigns')}
        </Text>
      ) : (
        <Stack gap="sm">
          {campaigns.map((c) => (
            <Card key={c.id} withBorder padding="md" radius="md">
              <Group justify="space-between" align="flex-start">
                <Stack gap={4}>
                  <Group gap="xs">
                    <Text fw={600}>{c.name}</Text>
                    <Badge color={c.isActive ? 'primary' : 'neutral'} variant="light">
                      {c.isActive ? t('webWork.fu.active') : t('webWork.fu.paused')}
                    </Badge>
                    <Badge variant="outline" color="neutral">
                      {t('webWork.fu.priorityN', { n: c.priority })}
                    </Badge>
                    <Badge variant="light" color="primary">
                      {t('webWork.fu.perLead', { n: c.maxFollowupsPerLead ?? 1 })}
                    </Badge>
                    <Badge variant="light" color="primary">
                      {t('webWork.fu.everyGap', { gap: formatCampaignGap(c.gapMinutes, t) })}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {c.productSource === 'category'
                      ? t('webWork.fu.categoryProducts')
                      : t('webWork.fu.nProducts', { n: (c.productIds || []).length })}
                    {(c.filterSpec?.filters?.length || 0) > 0
                      ? ` · ${t('webWork.fu.nSmartFilters', { n: c.filterSpec!.filters.length })}`
                      : ''}
                    {` · ${t('webWork.fu.nMatchingLeads', { n: c.matching ?? 0 })}`}
                    {` · ${t('webWork.fu.upToEach', { n: c.maxFollowupsPerLead ?? 1 })}`}
                    {` · ${t('webWork.fu.everyGap', { gap: formatCampaignGap(c.gapMinutes, t) })}`}
                  </Text>
                  <Group gap="md" mt={4}>
                    <UnstyledButton
                      onClick={() =>
                        router.push(
                          `/dashboard/inbox?campaignId=${c.id}&followupOutcome=sent&campaignName=${encodeURIComponent(c.name)}`,
                        )
                      }
                    >
                      <Text size="sm">
                        <Text span fw={700} c="primary">
                          {c.stats?.sent ?? 0}
                        </Text>{' '}
                        <Text span c="dimmed" size="xs">
                          {t('webWork.fu.statSent')}
                        </Text>
                      </Text>
                    </UnstyledButton>
                    <UnstyledButton
                      onClick={() =>
                        router.push(
                          `/dashboard/inbox?campaignId=${c.id}&followupOutcome=failed&campaignName=${encodeURIComponent(c.name)}`,
                        )
                      }
                    >
                      <Text size="sm">
                        <Text span fw={700} c="danger">
                          {c.stats?.failed ?? 0}
                        </Text>{' '}
                        <Text span c="dimmed" size="xs">
                          {t('webWork.fu.statFailed')}
                        </Text>
                      </Text>
                    </UnstyledButton>
                    <Text size="sm">
                      <Text span fw={700}>
                        {c.stats?.replied ?? 0}
                      </Text>{' '}
                      <Text span c="dimmed" size="xs">
                        {t('webWork.fu.statReplied')}
                      </Text>
                    </Text>
                    <Text size="sm">
                      <Text span fw={700}>
                        {c.stats?.scheduled ?? 0}
                      </Text>{' '}
                      <Text span c="dimmed" size="xs">
                        {t('webWork.fu.statQueued')}
                      </Text>
                    </Text>
                    {c.kickoffInProgress && (
                      <Badge color="info" variant="light" size="sm">
                        {t('webWork.fu.queueingLeads')}
                      </Badge>
                    )}
                  </Group>
                  {(c.byRound || []).length > 0 && (
                    <Text size="xs" c="dimmed">
                      {(c.byRound || [])
                        .map(
                          (row) =>
                            t('webWork.fu.roundRow', { leads: row.leads, sent: row.followupsSent }),
                        )
                        .join(' · ')}
                    </Text>
                  )}
                  {(c.byInstance || []).length > 0 && (
                    <Text size="xs" c="dimmed">
                      {(c.byInstance || [])
                        .map(
                          (row) =>
                            t('webWork.fu.instanceRow', { name: row.instanceName, leads: row.leads, queued: row.queued, sent: row.sent }),
                        )
                        .join(' · ')}
                    </Text>
                  )}
                </Stack>
                <Group gap="xs">
                  <Tooltip
                    label={t('webWork.fu.kickoffTip')}
                    multiline
                    w={280}
                  >
                    <Button
                      size="xs"
                      variant="light"
                      loading={
                        c.kickoffInProgress ||
                        (kickoffMutation.isPending &&
                          kickoffMutation.variables === c.id)
                      }
                      onClick={() => kickoffMutation.mutate(c.id)}
                      disabled={!c.isActive}
                    >
                      {t('webWork.fu.queueMatching')}
                    </Button>
                  </Tooltip>
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      setEditing(c);
                      setModalOpened(true);
                    }}
                  >
                    {t('app.edit')}
                  </Button>
                  <Button
                    size="xs"
                    color="danger"
                    variant="subtle"
                    onClick={async () => {
                      if (await askConfirm(t('webWork.fu.deleteCampaignConfirm', { name: c.name }), { danger: true })) {
                        deleteMutation.mutate(c.id);
                      }
                    }}
                  >
                    {t('app.delete')}
                  </Button>
                </Group>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <FollowupCampaignModal
        opened={modalOpened}
        onClose={() => {
          setModalOpened(false);
          setEditing(null);
        }}
        campaign={editing}
      />
    </Stack>
  );
}
