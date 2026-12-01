'use client';

import React from 'react';
import Link from 'next/link';
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  IconPlugConnected,
  IconWand,
  IconMessages,
  IconUpload,
  IconShieldCheck,
  IconTool,
  IconAlertTriangle,
  IconExternalLink,
} from '@tabler/icons-react';
import { CopyLine, CREATE_PROMPT, editPrompt } from './AiPromptHelp';
import { useT, type AppT } from '@/i18n/app';

const LIVE_CONNECT_HREF = '/dashboard/settings/organization/live-connect';

/** title / when are shown (translated); text is what people paste into the AI and stays English. */
type Prompt = { title: string; when: string; text: string };

const SAVE_LINE =
  'Show me a preview first. When I say "save", save it to Leadhood with the create_custom_dashboard tool.';

const PROMPTS = (t: AppT): Prompt[] => [
  {
    title: t('webMore.dashboards.p1Title'),
    when: t('webMore.dashboards.p1When'),
    text: CREATE_PROMPT,
  },
  {
    title: t('webMore.dashboards.p2Title'),
    when: t('webMore.dashboards.p2When'),
    text: `Look at my Operations forms in Leadhood (list_ops_forms).
Read the entries of these forms (list_ops_form_submissions): <form names, e.g. Block Form, Cutting, Dispatch>
Build a live dashboard that shows: <e.g. which stage each block is at, how many days it has been stuck, how much stock is left>

Rules:
- Find forms by name; don't hard-code form IDs.
- Read every page of entries (use page and limit until the total is reached).
- No demo data, one HTML file, simple labels.

${SAVE_LINE}`,
  },
  {
    title: t('webMore.dashboards.p3Title'),
    when: t('webMore.dashboards.p3When'),
    text: `Using the Leadhood connector, build a live leads and follow-ups dashboard.
Tools: get_leads_overview, search_leads, list_followups, get_followup_buckets
Show: <e.g. new leads today / this week, count by stage, today's and overdue follow-ups, leads per agent>

Rules: show counts only, no demo data, one HTML file, simple labels, works on mobile.
${SAVE_LINE}`,
  },
  {
    title: t('webMore.dashboards.p4Title'),
    when: t('webMore.dashboards.p4When'),
    text: `Using the Leadhood connector, build a live team performance dashboard.
Tools: get_team_performance, get_agent_reports_summary, get_calls_summary, get_tasks_summary
Show: <e.g. calls, tasks completed and reply time per agent, today vs yesterday>
Add a date filter (today, 7 days, 30 days).

Rules: no demo data, one HTML file, simple labels.
${SAVE_LINE}`,
  },
  {
    title: t('webMore.dashboards.p5Title'),
    when: t('webMore.dashboards.p5When'),
    text: `Save the dashboard we built in this chat to Leadhood with the create_custom_dashboard tool, named "<dashboard name>".
If the code has any demo or sample data, remove it. All data must come live from the Leadhood tools.
Pin it to the sidebar: <yes / no>`,
  },
  {
    title: t('webMore.dashboards.p6Title'),
    when: t('webMore.dashboards.p6When'),
    text: `This dashboard uses demo data. Keep the same design and layout, but read all data live from the Leadhood connector tools and remove the demo data completely.
Make it one HTML file, then save it to Leadhood with create_custom_dashboard, named "<dashboard name>".`,
  },
  {
    title: t('webMore.dashboards.p7Title'),
    when: t('webMore.dashboards.p7When'),
    text: editPrompt(),
  },
  {
    title: t('webMore.dashboards.p8Title'),
    when: t('webMore.dashboards.p8When'),
    text: `Open my "<dashboard name>" dashboard in Leadhood (get_custom_dashboard).
The problem: <e.g. stock shows 0, or one tab is empty>
Run the tools this dashboard uses to check the real data, find the mistake and fix it.
Then save it with update_custom_dashboard and add a note saying what you fixed.`,
  },
  {
    title: t('webMore.dashboards.p9Title'),
    when: t('webMore.dashboards.p9When'),
    text: `Show me the versions of my "<dashboard name>" dashboard in Leadhood (list_custom_dashboard_versions).
Then restore version <number> (restore_custom_dashboard_version).`,
  },
];

const TROUBLESHOOTING = (t: AppT): [string, string][] => [
  [t('webMore.dashboards.tq1'), t('webMore.dashboards.ta1')],
  [t('webMore.dashboards.tq2'), t('webMore.dashboards.ta2')],
  [t('webMore.dashboards.tq3'), t('webMore.dashboards.ta3')],
  [t('webMore.dashboards.tq4'), t('webMore.dashboards.ta4')],
  [t('webMore.dashboards.tq5'), t('webMore.dashboards.ta5')],
  [t('webMore.dashboards.tq6'), t('webMore.dashboards.ta6')],
];

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <Badge circle size="lg" variant="light" style={{ flexShrink: 0 }}>
        {n}
      </Badge>
      <div style={{ minWidth: 0, paddingTop: 2 }}>{children}</div>
    </Group>
  );
}

export function DashboardGuide({
  canOpenLiveConnect,
  defaultOpen,
}: {
  /** Owner/admin can open Live Connect; others ask them. */
  canOpenLiveConnect: boolean;
  defaultOpen?: string[];
}) {
  const { t } = useT();
  return (
    <Paper className="glass-panel" p="lg" radius="lg">
      <Stack gap="xs" mb="md">
        <Title order={4}>{t('webMore.dashboards.gTitle')}</Title>
        <Text size="sm" c="dimmed">
          {t('webMore.dashboards.gIntro')}
        </Text>
      </Stack>

      <Accordion multiple variant="separated" radius="md" defaultValue={defaultOpen ?? ['connect']}>
        <Accordion.Item value="connect">
          <Accordion.Control icon={<IconPlugConnected size={18} />}>
            <Group gap="xs">
              <Text fw={600}>{t('webMore.dashboards.gStep1')}</Text>
              <Badge color="danger" variant="light" size="sm">
                {t('app.required')}
              </Badge>
            </Group>
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="md">
              <Alert variant="light" color="warning" icon={<IconAlertTriangle size={16} />} p="sm">
                <Text size="sm">{t('webMore.dashboards.gNoConnector')}</Text>
              </Alert>

              <Group>
                {canOpenLiveConnect ? (
                  <Button
                    component={Link}
                    href={LIVE_CONNECT_HREF}
                    leftSection={<IconExternalLink size={16} />}
                    variant="light"
                    h="auto"
                    py={6}
                    styles={{ label: { whiteSpace: 'normal', textAlign: 'left' } }}
                  >
                    {t('webMore.dashboards.gOpenLive')}
                  </Button>
                ) : (
                  <Text size="sm">{t('webMore.dashboards.gAskForUrl')}</Text>
                )}
              </Group>

              <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                <Paper withBorder p="md" radius="md">
                  <Text fw={700} mb="xs">
                    {t('webMore.dashboards.gInClaude')}
                  </Text>
                  <Stack gap="xs">
                    <Step n={1}>
                      <Text size="sm">{t('webMore.dashboards.gC1')}</Text>
                    </Step>
                    <Step n={2}>
                      <Text size="sm">{t('webMore.dashboards.gC2')}</Text>
                    </Step>
                    <Step n={3}>
                      <Text size="sm">{t('webMore.dashboards.gC3')}</Text>
                    </Step>
                    <Step n={4}>
                      <Text size="sm">{t('webMore.dashboards.gC4')}</Text>
                    </Step>
                  </Stack>
                </Paper>
                <Paper withBorder p="md" radius="md">
                  <Text fw={700} mb="xs">
                    {t('webMore.dashboards.gInChatgpt')}
                  </Text>
                  <Stack gap="xs">
                    <Step n={1}>
                      <Text size="sm">{t('webMore.dashboards.gG1')}</Text>
                    </Step>
                    <Step n={2}>
                      <Text size="sm">{t('webMore.dashboards.gG2')}</Text>
                    </Step>
                    <Step n={3}>
                      <Text size="sm">{t('webMore.dashboards.gG3')}</Text>
                    </Step>
                    <Step n={4}>
                      <Text size="sm">{t('webMore.dashboards.gG4')}</Text>
                    </Step>
                  </Stack>
                </Paper>
              </SimpleGrid>

              <Text size="sm">
                <b>{t('webMore.dashboards.gCheckBold')}</b> {t('webMore.dashboards.gCheck')}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webMore.dashboards.gNoKey')}
              </Text>
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="create">
          <Accordion.Control icon={<IconWand size={18} />}>
            <Text fw={600}>{t('webMore.dashboards.gStep2')}</Text>
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="xs">
              {(['gB1', 'gB2', 'gB3', 'gB4', 'gB5'] as const).map((k, i) => (
                <Step key={k} n={i + 1}>
                  <Text size="sm">{t(`webMore.dashboards.${k}`)}</Text>
                </Step>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="prompts">
          <Accordion.Control icon={<IconMessages size={18} />}>
            <Text fw={600}>{t('webMore.dashboards.gReady')}</Text>
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="lg">
              {PROMPTS(t).map((p) => (
                <div key={p.title}>
                  <Group gap="xs" mb={6}>
                    <Text fw={600} size="sm">
                      {p.title}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {p.when}
                    </Text>
                  </Group>
                  <CopyLine text={p.text} />
                </div>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="upload">
          <Accordion.Control icon={<IconUpload size={18} />}>
            <Text fw={600}>{t('webMore.dashboards.gUploadTitle')}</Text>
          </Accordion.Control>
          <Accordion.Panel>
            <List size="sm" spacing={6}>
              <List.Item>
                <b>{t('webMore.dashboards.gU1Bold')}</b> {t('webMore.dashboards.gU1')}
              </List.Item>
              <List.Item>
                <b>{t('webMore.dashboards.gU2Bold')}</b> {t('webMore.dashboards.gU2')}
              </List.Item>
              <List.Item>{t('webMore.dashboards.gU3')}</List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="safety">
          <Accordion.Control icon={<IconShieldCheck size={18} />}>
            <Text fw={600}>{t('webMore.dashboards.gSafetyTitle')}</Text>
          </Accordion.Control>
          <Accordion.Panel>
            <List size="sm" spacing={6}>
              <List.Item>{t('webMore.dashboards.gS1')}</List.Item>
              <List.Item>{t('webMore.dashboards.gS2')}</List.Item>
              <List.Item>{t('webMore.dashboards.gS3')}</List.Item>
              <List.Item>{t('webMore.dashboards.gS4')}</List.Item>
              <List.Item>{t('webMore.dashboards.gS5')}</List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="help">
          <Accordion.Control icon={<IconTool size={18} />}>
            <Text fw={600}>{t('webMore.dashboards.gTrouble')}</Text>
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              {TROUBLESHOOTING(t).map(([q, a]) => (
                <div key={q}>
                  <Text size="sm" fw={600}>
                    {q}
                  </Text>
                  <Text size="sm" c="dimmed">
                    {a}
                  </Text>
                </div>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Paper>
  );
}
