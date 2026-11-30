'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT, type AppKey } from '@/i18n/app';
import { BrowserPlaybooksService } from '@/services/browser-playbooks.service';
import { PlaybookDrawer, usePbText } from './PlaybookDrawer';

/** Browser hands → Setup helpers: one card per playbook (Start / Continue, last run, check status). */
export function SetupHelpersTab() {
  const { t, locale } = useT();
  const tx = usePbText();
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['browser-playbooks'], queryFn: () => BrowserPlaybooksService.list() });

  if (list.isLoading) return <Group justify="center" p="xl"><Loader size="sm" /></Group>;
  if (list.error) return <Alert color="red">{(list.error as Error).message}</Alert>;
  const items = list.data?.items ?? [];
  if (!items.length) return <Text c="dimmed">{t('webBrowserPlaybooks.none')}</Text>;

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t('webBrowserPlaybooks.page.intro')}</Text>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
        {items.map((p) => {
          const last = p.lastRun;
          return (
            <Card key={p.key} withBorder radius="md" p="md">
              <Stack gap={6} h="100%">
                <Group gap={6}>
                  <Badge size="xs" variant="light">{t(p.surface === 'phone' ? 'webBrowserPlaybooks.surface.phone' : 'webBrowserPlaybooks.surface.desktop')}</Badge>
                  {p.guideOnly && <Badge size="xs" variant="light" color="grape">{t('webBrowserPlaybooks.guideOnly')}</Badge>}
                  {last && <Badge size="xs" variant="dot" color={last.status === 'done' ? 'green' : last.status === 'active' ? 'blue' : 'gray'}>{t(`webBrowserPlaybooks.status.${last.status}` as AppKey)}</Badge>}
                </Group>
                <Text fw={600}>{tx(`webBrowserPlaybooks.pb.${p.key}.title`, p.title)}</Text>
                <Text size="sm" c="dimmed" style={{ flex: 1 }}>{tx(`webBrowserPlaybooks.pb.${p.key}.summary`, p.summary)}</Text>
                {!p.available && <Text size="xs" c="orange">{t('webBrowserPlaybooks.needsHelper')}</Text>}
                {last && (
                  <Text size="xs" c="dimmed">
                    {t('webBrowserPlaybooks.lastRun', { when: new Date(last.updatedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}
                  </Text>
                )}
                <Button size="xs" variant={last?.status === 'active' ? 'filled' : 'light'} onClick={() => setOpen(p.key)}>
                  {last?.status === 'active' ? t('webBrowserPlaybooks.resume') : last?.status === 'done' ? t('webBrowserPlaybooks.again') : t('webBrowserPlaybooks.start')}
                </Button>
              </Stack>
            </Card>
          );
        })}
      </SimpleGrid>
      <PlaybookDrawer playbookKey={open} opened={!!open} onClose={() => { setOpen(null); list.refetch(); }} />
    </Stack>
  );
}
