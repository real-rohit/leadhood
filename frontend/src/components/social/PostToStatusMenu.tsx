'use client';

import { Button, Menu } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconBrandWhatsapp } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type Overview = { numbers: Array<{ id: string; name: string; status: string }> };

/**
 * Puts a Marketing Materials photo/video on a WhatsApp Web number's Status within a minute.
 * A labelled button (not icon-only) so it reads on phones; hidden when no number is connected.
 */
export function PostToStatusMenu({ materialId }: { materialId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['whatsapp-status'],
    queryFn: () => api.get<Overview>('whatsapp-status'),
    staleTime: 60_000,
  });
  const post = useMutation({
    mutationFn: (whatsappInstanceId: string) => api.post('whatsapp-status/posts', { whatsappInstanceId, materialId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      notifications.show({ color: 'success', message: t('webMore.heygen.statusQueued') });
    },
    onError: (e) => notifications.show({ color: 'danger', message: (e as Error)?.message || '' }),
  });
  const numbers = (data?.numbers || []).filter((n) => n.status === 'CONNECTED');
  if (!numbers.length) return null;
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Button
          size="xs"
          variant="light"
          color="success"
          leftSection={<IconBrandWhatsapp size={14} />}
          loading={post.isPending}
        >
          {t('webVideo.lib.toStatus')}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('webMore.heygen.toStatusPick')}</Menu.Label>
        {numbers.map((n) => (
          <Menu.Item key={n.id} onClick={() => post.mutate(n.id)}>
            {n.name}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
