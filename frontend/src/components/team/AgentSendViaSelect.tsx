'use client';

import { MultiSelect, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type WaInstance = {
  id: string;
  name: string;
  phoneNumber?: string | null;
  status?: string;
};

/**
 * Manager/admin MultiSelect: which WhatsApp numbers an agent may Send via.
 * Separate from instance ownership (auto-assign).
 */
export function AgentSendViaSelect({
  organizationId,
  userId,
  agentName,
}: {
  organizationId: string;
  userId: string;
  agentName: string;
}) {
  const queryClient = useQueryClient();
  const { t } = useT();

  const { data: instances = [], isLoading: loadingInstances } = useQuery({
    queryKey: ['whatsapp-instances', organizationId],
    queryFn: () =>
      api.get<WaInstance[]>(
        `/organizations/${organizationId}/whatsapp-instances`,
      ),
    // Status-only numbers never send chats (select keeps the shared cache complete).
    select: (rows) => rows.filter((i: any) => i.purpose !== 'status_only'),
    enabled: !!organizationId,
  });

  const { data: allowlist, isLoading: loadingAllowlist } = useQuery({
    queryKey: ['member-wa-allowlist', userId],
    queryFn: () =>
      api.get<{ instanceIds: string[] }>(
        `/organizations/members/${userId}/whatsapp-instances`,
      ),
    enabled: !!userId,
  });

  const saveMutation = useMutation({
    mutationFn: (instanceIds: string[]) =>
      api.put(`/organizations/members/${userId}/whatsapp-instances`, {
        instanceIds,
      }),
    onSuccess: (_data, instanceIds) => {
      queryClient.setQueryData(['member-wa-allowlist', userId], {
        instanceIds,
      });
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.sendVia.saved', { name: agentName }),
        color: 'success',
      });
    },
    onError: (err: Error) => {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webSettings.sendVia.failed'),
        color: 'danger',
      });
    },
  });

  const options = instances.map((i) => ({
    value: i.id,
    label: i.phoneNumber
      ? `${i.name} (${i.phoneNumber})`
      : i.name,
  }));

  return (
    <div>
      <MultiSelect
        size="xs"
        label={t('webSettings.sendVia.label')}
        description={t('webSettings.sendVia.help')}
        placeholder={
          options.length === 0 ? t('webSettings.sendVia.none') : t('webSettings.sendVia.pick')
        }
        data={options}
        value={allowlist?.instanceIds ?? []}
        onChange={(vals) => saveMutation.mutate(vals)}
        disabled={
          loadingInstances ||
          loadingAllowlist ||
          saveMutation.isPending ||
          options.length === 0
        }
        searchable
        clearable
      />
      {options.length === 0 && !loadingInstances && (
        <Text size="xs" c="dimmed" mt={4}>
{t('webSettings.sendVia.addFirst')}        </Text>
      )}
    </div>
  );
}
