'use client';

import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Group, ScrollArea, Stack, Text, TextInput } from '@mantine/core';
import { IconPencilCheck } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { videoStudioService, type StudioProjectDetail } from '@/services/video-studio.service';

/** The caption words of a timeline, once each, in the order they are first said. */
export function distinctCaptionWords(words: Array<{ text: string }> | undefined, max = 200): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words ?? []) {
    const core = String(w.text ?? '').replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '');
    const key = core.toLowerCase();
    if (!core || seen.has(key)) continue;
    seen.add(key);
    out.push(core);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * FR-32 "Fix a caption word" (shabd sudharo): tap a wrong word in the captions, write it right;
 * every match in this video changes and the next render shows it. An owner / admin's fix is also
 * kept in the brand words, so later videos get it right by themselves.
 */
export function CaptionWordFix({ detail, onChanged }: { detail: StudioProjectDetail; onChanged: () => void }) {
  const { t } = useT();
  const { project } = detail;
  const words = useMemo(() => distinctCaptionWords(project.timeline?.captions?.words), [project.timeline]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const busy = project.status === 'processing' || project.status === 'rendering';

  const fix = useMutation({
    mutationFn: () => videoStudioService.fixCaptionWord(project.id, { from: from.trim(), to: to.trim() }),
    onSuccess: (r) => {
      notifications.show({
        color: 'success',
        message: `${t('webStudioTrust.fix.done', { n: r.changed })}${r.remembered ? ` ${t('webStudioTrust.fix.remembered')}` : ''}`,
      });
      setFrom('');
      setTo('');
      onChanged();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', title: t('webStudioTrust.fix.failed'), message: e.message }),
  });

  return (
    <Card withBorder radius="md" p="sm" data-testid="studio-caption-fix">
      <Stack gap="xs">
        <Group gap="xs" wrap="nowrap">
          <IconPencilCheck size={18} />
          <Text fw={600} size="sm">{t('webStudioTrust.fix.title')}</Text>
        </Group>
        {!words.length ? (
          <Text size="xs" c="dimmed">{t('webStudioTrust.fix.noCaptions')}</Text>
        ) : (
          <>
            <Text size="xs" c="dimmed">{t('webStudioTrust.fix.help')}</Text>
            <ScrollArea.Autosize mah={96} type="auto">
              <Group gap={4}>
                {words.map((w) => (
                  <Badge
                    key={w}
                    variant={w === from ? 'filled' : 'light'}
                    style={{ cursor: 'pointer', textTransform: 'none' }}
                    onClick={() => {
                      setFrom(w);
                      setTo(w);
                    }}
                  >
                    {w}
                  </Badge>
                ))}
              </Group>
            </ScrollArea.Autosize>
            <Group gap="xs" align="flex-end" wrap="wrap">
              <TextInput size="xs" label={t('webStudioTrust.fix.from')} value={from} maxLength={120} onChange={(e) => setFrom(e.currentTarget.value)} />
              <TextInput size="xs" label={t('webStudioTrust.fix.to')} value={to} maxLength={60} onChange={(e) => setTo(e.currentTarget.value)} />
              <Button
                size="xs"
                loading={fix.isPending}
                disabled={busy || !from.trim() || !to.trim() || from.trim() === to.trim()}
                onClick={() => fix.mutate()}
                data-testid="studio-caption-fix-apply"
              >
                {t('webStudioTrust.fix.apply')}
              </Button>
            </Group>
          </>
        )}
        {fix.isError && (
          <Alert color="danger" p="xs">
            <Text size="sm">{(fix.error as Error).message}</Text>
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
