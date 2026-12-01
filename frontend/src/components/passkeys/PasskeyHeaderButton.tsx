'use client';

import { ActionIcon, Indicator, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconFingerprint } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { passkeysService } from '@/services/dev-access.service';
import { addPasskey, passkeyCancelled, passkeysSupported } from '@/utils/passkey';

/**
 * Header passkey button for every user: a dot while no passkey is saved; one click makes one.
 * With a passkey it opens nothing new (Settings → Passkeys lists and removes them).
 */
export function PasskeyHeaderButton() {
  const { t } = useT();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['passkeys'], queryFn: passkeysService.list, staleTime: 5 * 60_000, retry: false });
  const add = useMutation({
    mutationFn: () => addPasskey(),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webDevAccess.passkeys.added') });
      qc.invalidateQueries({ queryKey: ['passkeys'] });
    },
    onError: (e) =>
      notifications.show({
        color: passkeyCancelled(e) ? 'gray' : 'danger',
        message: passkeyCancelled(e) ? t('webDevAccess.passkeys.cancelled') : e instanceof Error ? e.message : String(e),
      }),
  });
  if (!passkeysSupported() || list.isLoading || list.error) return null;
  const has = (list.data?.length ?? 0) > 0;
  const label = has ? t('webDevAccess.header.set') : `${t('webDevAccess.header.setup')} · ${t('webDevAccess.header.tip')}`;
  return (
    <Tooltip label={label} multiline w={260}>
      <Indicator disabled={has} color="caution" size={8} offset={6}>
        <ActionIcon
          variant="subtle"
          color={has ? 'success' : 'neutral'}
          size="lg"
          radius="xl"
          aria-label={has ? t('webDevAccess.header.set') : t('webDevAccess.header.setup')}
          loading={add.isPending}
          onClick={() => (has ? window.location.assign('/dashboard/settings/passkeys') : add.mutate())}
        >
          <IconFingerprint size={20} stroke={1.6} />
        </ActionIcon>
      </Indicator>
    </Tooltip>
  );
}
