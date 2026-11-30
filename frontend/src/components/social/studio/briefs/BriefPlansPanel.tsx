'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Alert, Badge, Button, Card, Center, Group, Loader, Stack, Switch, Text, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEye, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioConfig } from '@/services/video-studio.service';
import {
  canManageBriefPlan,
  isOwnSinglePlan,
  STUDIO_BRIEF_PLANS_KEY,
  type StudioBriefPlanView,
  videoStudioBriefsService,
} from '@/services/video-studio-briefs.service';
import { BriefPlanEditor } from './BriefPlanEditor';
import { briefDaysLabel, briefModeLabel } from './useBriefRefs';

export function useBriefPlans(enabled = true) {
  return useQuery({
    queryKey: STUDIO_BRIEF_PLANS_KEY,
    queryFn: () => videoStudioBriefsService.listPlans(),
    enabled,
    retry: false,
  });
}

/**
 * "Morning briefs" tab of the Studio list page: my plan(s) and, for owner / admin, every plan.
 * Members manage only plans whose only recipient is themself; others show read-only.
 */
export function BriefPlansPanel({
  config,
  userId,
  startNew = false,
  onStartNewHandled,
}: {
  config: StudioConfig;
  userId: string | null;
  /** Open a new plan when the tab mounts ("Set up my morning brief" in My morning brief). */
  startNew?: boolean;
  onStartNewHandled?: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const plansQuery = useBriefPlans();
  const isAdmin = plansQuery.data?.canManageAll ?? config.canEditSettings;
  const plans = plansQuery.data?.plans ?? [];
  const [editor, setEditor] = useState<{ plan: StudioBriefPlanView | null; key: number } | null>(() =>
    startNew ? { plan: null, key: 1 } : null,
  );
  useEffect(() => {
    if (startNew) onStartNewHandled?.();
  }, [startNew, onStartNewHandled]);

  const toggle = useMutation({
    mutationFn: (p: StudioBriefPlanView) => videoStudioBriefsService.updatePlan(p.id, { enabled: !p.enabled }),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_BRIEF_PLANS_KEY });
      notifications.show({
        color: 'success',
        message: saved?.enabled ? t('webStudioBriefs.plans.turnedOn') : t('webStudioBriefs.plans.turnedOff'),
      });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const remove = useMutation({
    mutationFn: (p: StudioBriefPlanView) => videoStudioBriefsService.deletePlan(p.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_BRIEF_PLANS_KEY });
      notifications.show({ color: 'success', message: t('webStudioBriefs.plans.deleted') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const hasOwn = plans.some((p) => isOwnSinglePlan(p.recipients, userId));
  const editorPlan = editor?.plan ?? null;

  return (
    <Stack gap="md" maw={920}>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <Stack gap={2} style={{ flex: 1 }} miw={240}>
          <Title order={4}>{t('webStudioBriefs.plans.title')}</Title>
          <Text size="sm" c="dimmed">{t('webStudioBriefs.plans.subtitle')}</Text>
          <Text size="xs" c="dimmed">
            {isAdmin ? t('webStudioBriefs.plans.adminNote') : t('webStudioBriefs.plans.memberNote')}
          </Text>
        </Stack>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setEditor({ plan: null, key: Date.now() })}>
          {isAdmin || hasOwn ? t('webStudioBriefs.plans.new') : t('webStudioBriefs.plans.newMine')}
        </Button>
      </Group>

      {plansQuery.isLoading ? (
        <Center mih={120}>
          <Loader size="sm" />
        </Center>
      ) : plansQuery.isError ? (
        <Alert color="danger" title={t('webStudioBriefs.plans.loadError')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{(plansQuery.error as Error)?.message || t('webStudio.error.loadBody')}</Text>
            <Button size="xs" variant="light" onClick={() => plansQuery.refetch()}>{t('webStudio.action.retry')}</Button>
          </Stack>
        </Alert>
      ) : plans.length === 0 ? (
        <Card withBorder radius="md" p="lg">
          <Stack gap="sm" align="flex-start">
            <Text size="sm" c="dimmed">{t('webStudioBriefs.plans.empty')}</Text>
            <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setEditor({ plan: null, key: Date.now() })}>
              {t('webStudioBriefs.plans.newMine')}
            </Button>
          </Stack>
        </Card>
      ) : (
        <Stack gap="sm">
          {plans.map((p) => {
            const manage = canManageBriefPlan(p, userId, isAdmin);
            const own = isOwnSinglePlan(p.recipients, userId);
            const r = p.recipients ?? { userIds: [], teamIds: [], workGroupIds: [] };
            return (
              <Card key={p.id} withBorder radius="md" p="sm">
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                  <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600} truncate>{p.name || t('webStudioBriefs.plans.untitled')}</Text>
                      <Badge size="sm" variant="light" color={p.enabled ? 'success' : 'neutral'}>
                        {p.enabled ? t('webStudioBriefs.plans.on') : t('webStudioBriefs.plans.off')}
                      </Badge>
                      <Badge size="sm" variant="light" color="primary">{briefModeLabel(t, p.mode)}</Badge>
                      {!manage && (
                        <Badge size="sm" variant="outline" color="neutral">{t('webStudioBriefs.plans.readOnly')}</Badge>
                      )}
                    </Group>
                    <Text size="sm" c="dimmed">
                      {t('webStudioBriefs.plans.summary', { count: p.count, time: p.time, days: briefDaysLabel(t, p.days) })}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {own
                        ? t('webStudioBriefs.plans.onlyMe')
                        : t('webStudioBriefs.plans.recipients', {
                            people: r.userIds.length,
                            teams: r.teamIds.length,
                            groups: r.workGroupIds.length,
                          })}
                    </Text>
                    {p.members?.length > 0 && !own && (
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {p.members.map((m) => m.name || t('webStudioBriefs.preview.member')).join(', ')}
                      </Text>
                    )}
                    {p.instructions && (
                      <Text size="xs" lineClamp={2}>{p.instructions}</Text>
                    )}
                  </Stack>
                  <Group gap={6} wrap="nowrap">
                    {manage && (
                      <Switch
                        aria-label={t('webStudioBriefs.field.enabled')}
                        checked={p.enabled}
                        disabled={toggle.isPending && toggle.variables?.id === p.id}
                        onChange={() => toggle.mutate(p)}
                      />
                    )}
                    <Tooltip label={manage ? t('webStudioBriefs.plans.edit') : t('webStudioBriefs.plans.view')} withArrow>
                      <ActionIcon
                        variant="subtle"
                        color="neutral"
                        aria-label={manage ? t('webStudioBriefs.plans.edit') : t('webStudioBriefs.plans.view')}
                        onClick={() => setEditor({ plan: p, key: Date.now() })}
                      >
                        {manage ? <IconPencil size={16} /> : <IconEye size={16} />}
                      </ActionIcon>
                    </Tooltip>
                    {manage && (
                      <Tooltip label={t('webStudioBriefs.plans.delete')} withArrow>
                        <ActionIcon
                          variant="subtle"
                          color="danger"
                          aria-label={t('webStudioBriefs.plans.delete')}
                          loading={remove.isPending && remove.variables?.id === p.id}
                          onClick={() => {
                            void askConfirm(t('webStudioBriefs.plans.deleteConfirm', { name: p.name || t('webStudioBriefs.plans.untitled') }), { danger: true }).then(
                              (ok) => ok && remove.mutate(p),
                            );
                          }}
                        >
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Group>
              </Card>
            );
          })}
        </Stack>
      )}

      <BriefPlanEditor
        key={editor?.key ?? 0}
        opened={editor !== null}
        plan={editorPlan}
        canEdit={editorPlan ? canManageBriefPlan(editorPlan, userId, isAdmin) : true}
        isAdmin={isAdmin}
        userId={userId}
        config={config}
        onClose={() => setEditor(null)}
      />
    </Stack>
  );
}
