'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPhoto, IconStar } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { SocialService, isSocialApprover, type ReviewRequestStatus } from '@/services/social.service';
import { useAuthStore } from '@/store/auth.store';

const STATUS_COLOR: Record<ReviewRequestStatus, string> = {
  sending: 'neutral',
  sent: 'info',
  replied: 'warning',
  used: 'success',
  skipped: 'neutral',
  failed: 'danger',
};

/** Performance tab: photo/review requests sent after won deals and what came back (G2.4). */
export function SocialReviewsCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const approver = isSocialApprover(useAuthStore((s) => s.userProfile?.role));
  const { data } = useQuery({ queryKey: ['social-reviews'], queryFn: () => SocialService.reviews.list() });
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['social-reviews'] });
  const use = useMutation({
    mutationFn: (id: string) => SocialService.reviews.use(id),
    onSuccess: (r) => {
      notifications.show({ message: r.postId ? t('webMore.social.reviewsUsed') : t('webMore.social.reviewsUsedNoPost') });
      refresh();
    },
    onError,
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => SocialService.reviews.dismiss(id),
    onSuccess: refresh,
    onError,
  });
  if (!data || data.requests.length === 0) return null;
  const c = data.counts;

  return (
    <Card withBorder radius="md" p="md">
      <Group gap={8} mb={4}>
        <IconStar size={18} />
        <Text fw={600}>{t('webMore.social.reviewsTitle')}</Text>
      </Group>
      <Text size="xs" c="dimmed" mb="sm">
        {t('webMore.social.reviewsCounts', {
          sent: c.sent + c.replied + c.used,
          replied: c.replied + c.used,
          used: c.used,
        })}
      </Text>
      <Stack gap="xs">
        {data.requests.slice(0, 12).map((r) => (
          <Group key={r.id} justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
            <div style={{ minWidth: 0 }}>
              <Group gap={6}>
                <Text size="sm" fw={500}>
                  {r.customerName}
                </Text>
                <Badge size="xs" variant="light" color={STATUS_COLOR[r.status]}>
                  {t(`webMore.social.reviewsStatus_${r.status}` as never)}
                </Badge>
                {r.photoCount > 0 && (
                  <Group gap={2}>
                    <IconPhoto size={12} />
                    <Text size="xs">{r.photoCount}</Text>
                  </Group>
                )}
                <Text size="xs" c="dimmed">
                  {dayjs(r.repliedAt ?? r.sentAt ?? undefined).format('D MMM')}
                </Text>
              </Group>
              {r.replyText && (
                <Text size="sm" lineClamp={2}>
                  “{r.replyText}”
                </Text>
              )}
              {r.error && !r.postId && (
                <Text size="xs" c="dimmed">
                  {r.error}
                </Text>
              )}
            </div>
            {approver && r.status === 'replied' && (r.replyText || r.photoCount > 0) && (
              <Group gap={4} wrap="nowrap">
                <Button size="compact-xs" variant="light" loading={use.isPending} onClick={() => use.mutate(r.id)}>
                  {t('webMore.social.reviewsUse')}
                </Button>
                <Button size="compact-xs" variant="subtle" color="neutral" onClick={() => dismiss.mutate(r.id)}>
                  {t('webMore.social.reviewsDismiss')}
                </Button>
              </Group>
            )}
          </Group>
        ))}
      </Stack>
      {approver && c.replied > 0 && (
        <Text size="xs" c="dimmed" mt="sm">
          {t('webMore.social.reviewsUseHelp')}
        </Text>
      )}
    </Card>
  );
}
