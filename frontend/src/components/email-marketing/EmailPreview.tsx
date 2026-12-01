'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Card, Group, Loader, SegmentedControl, Stack, Text } from '@mantine/core';
import { IconDeviceDesktop, IconDeviceMobile } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import type { EmailBlock } from './types';

type Rendered = { subject: string; html: string; text: string };

/** Live preview of an email (server-rendered, exactly what is sent) at desktop or phone width. */
export function EmailPreview({ subject, preheader, blocks, leadId }: { subject: string; preheader: string; blocks: EmailBlock[]; leadId?: string | null }) {
  const { t } = useT();
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [body, setBody] = useState({ subject, preheader, blocks, leadId });
  // Debounce: re-render 600 ms after the last change.
  useEffect(() => {
    const h = window.setTimeout(() => setBody({ subject, preheader, blocks, leadId }), 600);
    return () => window.clearTimeout(h);
  }, [subject, preheader, blocks, leadId]);

  const { data, isFetching, error } = useQuery<Rendered>({
    queryKey: ['email-preview', body],
    queryFn: () => api.post('/v1/email-marketing/preview', { ...body, leadId: body.leadId || undefined }),
    placeholderData: (prev) => prev,
  });

  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <SegmentedControl
          size="xs"
          value={device}
          onChange={(v) => setDevice(v as 'desktop' | 'mobile')}
          data={[
            { value: 'desktop', label: <Group gap={4} wrap="nowrap"><IconDeviceDesktop size={14} />{t('webEmailMarketing.preview.desktop')}</Group> },
            { value: 'mobile', label: <Group gap={4} wrap="nowrap"><IconDeviceMobile size={14} />{t('webEmailMarketing.preview.mobile')}</Group> },
          ]}
        />
        {isFetching && <Loader size="xs" />}
      </Group>
      {error ? <Alert color="danger">{(error as Error).message}</Alert> : null}
      <Card withBorder padding="xs" radius="md">
        <Text size="xs" c="dimmed">{t('webEmailMarketing.preview.subject')}</Text>
        <Text size="sm" fw={600} lineClamp={2}>{data?.subject || t('webEmailMarketing.preview.noSubject')}</Text>
      </Card>
      <Box
        style={{
          width: device === 'mobile' ? 375 : '100%',
          maxWidth: '100%',
          margin: '0 auto',
          border: '1px solid var(--mantine-color-default-border)',
          borderRadius: device === 'mobile' ? 24 : 8,
          overflow: 'hidden',
          background: 'var(--color-bg-page)',
        }}
      >
        {data ? (
          <iframe
            title={t('webEmailMarketing.preview.title')}
            srcDoc={data.html}
            sandbox=""
            style={{ width: '100%', height: device === 'mobile' ? 640 : 720, border: 0, display: 'block', background: 'var(--color-bg-page)' }}
          />
        ) : (
          <Group justify="center" p="xl"><Loader size="sm" /></Group>
        )}
      </Box>
      <Text size="xs" c="dimmed">{t('webEmailMarketing.preview.note')}</Text>
    </Stack>
  );
}
