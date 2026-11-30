'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Badge, Box, Button, Card, CloseButton, Group, Loader, SimpleGrid, Stack, Tabs, Text, Title } from '@mantine/core';
import { IconBook2, IconChartLine, IconChecklist, IconSchool, IconSearch, IconSettings } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { LEARNING_QUERY_KEY, LearningApi } from '@/components/ai-training/learning-api';
import { TrainTab } from '@/components/ai-training/TrainTab';
import { KnowsTab } from '@/components/ai-training/KnowsTab';
import { ApprovalsTab, type OpenChat } from '@/components/ai-training/ApprovalsTab';
import { DoingTab } from '@/components/ai-training/DoingTab';
import { SearchCorrectionsTab } from '@/components/search-feedback/SearchCorrectionsTab';
import { ChatDrawer } from '@/components/ai-training/ChatDrawer';
import { TrainingSettingsDrawer } from '@/components/ai-training/TrainingSettingsDrawer';

const TABS = ['train', 'knows', 'approvals', 'doing', 'search'] as const;
type Tab = (typeof TABS)[number];
const INTRO_KEY = 'ventaiq.aiTraining.introDismissed';

/**
 * Automation → Train your AI (chat brain v3 P10). Four areas on /api/learning: teach, what it knows,
 * approvals, how each version is doing. Reading needs workflow access (sidebar); deciding, rollback and
 * settings follow the server's owner / admin checks (`can` on /learning/status).
 */
export default function AiTrainingPage() {
  const { t } = useT();
  const [tab, setTab] = useState<Tab>('train');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chat, setChat] = useState<OpenChat | null>(null);
  const [introOpen, setIntroOpen] = useState(false);
  useMcpHintsTab(tab);

  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('tab');
      if (q && (TABS as readonly string[]).includes(q)) setTab(q as Tab);
      setIntroOpen(localStorage.getItem(INTRO_KEY) !== '1');
    } catch {
      setIntroOpen(true);
    }
  }, []);

  const status = useQuery({ queryKey: [...LEARNING_QUERY_KEY, 'status'], queryFn: LearningApi.status });
  const pending = useQuery({
    queryKey: [...LEARNING_QUERY_KEY, 'candidates', 'open'],
    queryFn: () => LearningApi.candidates(['pending_approval', 'deferred', 'conflict']),
    enabled: status.isSuccess,
  });

  const changeTab = (v: string | null) => {
    if (!v) return;
    setTab(v as Tab);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', v);
      window.history.replaceState(null, '', url.toString());
    } catch {
      /* ignore */
    }
  };
  const dismissIntro = () => {
    setIntroOpen(false);
    try {
      localStorage.setItem(INTRO_KEY, '1');
    } catch {
      /* private mode */
    }
  };

  if (status.isLoading)
    return (
      <Box p="md">
        <Group gap="sm">
          <Loader size="sm" />
          <Text c="dimmed">{t('webAiTraining.page.loading')}</Text>
        </Group>
      </Box>
    );
  if (status.isError || !status.data)
    return (
      <Box p="md">
        <Alert color="danger" variant="light" title={t('webAiTraining.page.loadError')}>
          <Stack gap="xs">
            <Text size="sm">{status.error ? readableApiErrorMessage(status.error) : ''}</Text>
            <Button size="xs" variant="light" w="fit-content" onClick={() => status.refetch()}>{t('webAiTraining.common.retry')}</Button>
          </Stack>
        </Alert>
      </Box>
    );

  const st = status.data;
  const waiting = (pending.data ?? []).filter((c) => c.status !== 'conflict').length;

  return (
    <Box p="md" maw={1200}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <div style={{ flex: 1, minWidth: 240 }}>
            <Group gap="xs">
              <IconSchool size={20} />
              <Title order={3}>{t('webAiTraining.page.title')}</Title>
              {!st.on && <Badge color="warning" variant="light" tt="none">{t('webAiTraining.off.badge')}</Badge>}
            </Group>
            <Text size="sm" c="dimmed" mt={4} maw={760}>{t('webAiTraining.page.intro')}</Text>
          </div>
          <Group gap="xs">
            {!introOpen && (
              <Button variant="subtle" color="neutral" size="sm" onClick={() => setIntroOpen(true)}>
                {t('webAiTraining.intro.show')}
              </Button>
            )}
            <Button variant="light" size="sm" leftSection={<IconSettings size={16} />} onClick={() => setSettingsOpen(true)}>
              {t('webAiTraining.settings.button')}
            </Button>
          </Group>
        </Group>

        {introOpen && (
          <Card withBorder radius="md" p="md" bg="var(--color-bg-subtle)">
            <Group justify="space-between" align="flex-start" wrap="nowrap">
              <Text fw={600}>{t('webAiTraining.intro.title')}</Text>
              <CloseButton aria-label={t('webAiTraining.common.close')} onClick={dismissIntro} />
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="md" mt="sm">
              {(['train', 'knows', 'approvals', 'doing'] as const).map((k, i) => (
                <Stack key={k} gap={2}>
                  <Text size="sm" fw={600}>{i + 1}. {t(`webAiTraining.tab.${k}` as 'webAiTraining.tab.train')}</Text>
                  <Text size="xs" c="dimmed">{t(`webAiTraining.intro.${k}` as 'webAiTraining.intro.train')}</Text>
                </Stack>
              ))}
            </SimpleGrid>
            <Text size="xs" c="dimmed" mt="sm">{t('webAiTraining.intro.safety')}</Text>
          </Card>
        )}

        <Tabs value={tab} onChange={changeTab} keepMounted={false}>
          <Tabs.List style={{ flexWrap: 'nowrap', overflowX: 'auto' }}>
            <Tabs.Tab value="train" leftSection={<IconSchool size={16} />}>{t('webAiTraining.tab.train')}</Tabs.Tab>
            <Tabs.Tab value="knows" leftSection={<IconBook2 size={16} />}>{t('webAiTraining.tab.knows')}</Tabs.Tab>
            <Tabs.Tab
              value="approvals"
              leftSection={<IconChecklist size={16} />}
              rightSection={waiting ? <Badge size="xs" variant="filled" color="primary" circle>{waiting}</Badge> : null}
            >
              {t('webAiTraining.tab.approvals')}
            </Tabs.Tab>
            <Tabs.Tab value="doing" leftSection={<IconChartLine size={16} />}>{t('webAiTraining.tab.doing')}</Tabs.Tab>
            <Tabs.Tab value="search" leftSection={<IconSearch size={16} />}>{t('webSearchFeedback.tab')}</Tabs.Tab>
          </Tabs.List>
          <Box pt="md">
            <Tabs.Panel value="train"><TrainTab status={st} /></Tabs.Panel>
            <Tabs.Panel value="knows"><KnowsTab status={st} onOpenChat={(id) => setChat({ conversationId: id })} /></Tabs.Panel>
            <Tabs.Panel value="approvals"><ApprovalsTab status={st} onOpenChat={setChat} /></Tabs.Panel>
            <Tabs.Panel value="doing"><DoingTab status={st} /></Tabs.Panel>
            <Tabs.Panel value="search"><SearchCorrectionsTab onOpenChat={(id) => setChat({ conversationId: id })} /></Tabs.Panel>
          </Box>
        </Tabs>
      </Stack>

      <ChatDrawer conversationId={chat?.conversationId ?? null} highlightId={chat?.messageId} onClose={() => setChat(null)} />
      <TrainingSettingsDrawer opened={settingsOpen} onClose={() => setSettingsOpen(false)} status={st} />
    </Box>
  );
}
