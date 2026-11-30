'use client';

/**
 * Bot Command Center (platform owner / CTO only).
 * FixBot (first): the headless Claude on the owner's PC, live — every step, threads that branch,
 * helper agents with expiry, the check calendar, the watchdog and its memory.
 * AI employees (second): the Leadhood AI employees running on prod.
 */
import React, { useEffect, useState } from 'react';
import { Center, Loader, SegmentedControl, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { get } from '@/components/bot-command-center/api';
import { FixbotConsole } from '@/components/bot-command-center/fixbot/FixbotConsole';
import { AgentsView } from '@/components/bot-command-center/AgentsView';

type View = 'fixbot' | 'agents';

export default function BotCommandCenterPage() {
  const { t } = useT();
  const [view, setView] = useState<View>('fixbot');
  useEffect(() => {
    try {
      if (localStorage.getItem('bcc.view') === 'agents') setView('agents');
    } catch {
      /* private mode */
    }
  }, []);
  const access = useQuery({ queryKey: ['bcc', 'me'], queryFn: () => get<{ ok: boolean }>('/me'), retry: false });

  const pick = (v: View) => {
    setView(v);
    try {
      localStorage.setItem('bcc.view', v);
    } catch {
      /* private mode */
    }
  };
  const switcher = (
    <SegmentedControl
      size="xs"
      value={view}
      onChange={(v) => pick(v as View)}
      data={[
        { value: 'fixbot', label: t('webBotCenter.fx.viewFixbot') },
        { value: 'agents', label: t('webBotCenter.fx.viewAgents') },
      ]}
    />
  );

  if (access.isLoading) {
    return (
      <Center mih="60vh">
        <Loader />
      </Center>
    );
  }
  if (access.isError) {
    return (
      <Center mih="60vh">
        <Stack align="center" gap="xs" maw={440}>
          <Text fw={650}>{t('webBotCenter.ownerOnly')}</Text>
          <Text size="sm" c="dimmed" ta="center">{t('webBotCenter.ownerOnlyHelp')}</Text>
        </Stack>
      </Center>
    );
  }
  if (view === 'fixbot') return <FixbotConsole switcher={switcher} />;
  return (
    <Stack gap="sm">
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{switcher}</div>
      <AgentsView />
    </Stack>
  );
}
