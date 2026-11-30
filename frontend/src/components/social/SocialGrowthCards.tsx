'use client';

import React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Group,
  List,
  RingProgress,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconBulb,
  IconCircleCheck,
  IconMessageQuestion,
  IconRefresh,
  IconSparkles,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import { to12h } from './TimeChips';
import { APP_MESSAGES, useT, type AppKey } from '@/i18n/app';
import { AuditFinding, SocialService, isSocialApprover } from '@/services/social.service';
import { useAuthStore } from '@/store/auth.store';

const LEVEL_COLOR = { critical: 'danger', warn: 'warning', tip: 'info' } as const;

function findingText(t: ReturnType<typeof useT>['t'], f: AuditFinding): string | null {
  const key = `webMore.social.audit_${f.id}`;
  return key in APP_MESSAGES ? t(key as AppKey, f.params) : null;
}

/** Account check: a score and the things to fix, each with a link to where it's fixed. */
export function SocialAuditCard() {
  const { t } = useT();
  const { data } = useQuery({ queryKey: ['social-audit'], queryFn: () => SocialService.audit() });
  if (!data) return null;
  const color = data.score >= 80 ? 'success' : data.score >= 50 ? 'warning' : 'danger';
  const findings = data.findings
    .map((f) => ({ f, text: findingText(t, f) }))
    .filter((x): x is { f: AuditFinding; text: string } => Boolean(x.text));

  return (
    <Card withBorder radius="md" p="md">
      <Group align="flex-start" wrap="nowrap" gap="md">
        <RingProgress
          size={76}
          thickness={7}
          roundCaps
          sections={[{ value: data.score, color }]}
          label={
            <Text ta="center" fw={700} size="lg">
              {data.score}
            </Text>
          }
        />
        <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
          <Text fw={600}>{t('webMore.social.auditTitle')}</Text>
          {findings.length === 0 ? (
            <Group gap={6}>
              <IconCircleCheck size={16} />
              <Text size="sm">{t('webMore.social.auditAllGood')}</Text>
            </Group>
          ) : (
            findings.slice(0, 6).map(({ f, text }) => (
              <Group key={`${f.id}-${f.params?.name ?? ''}`} gap="xs" wrap="nowrap" justify="space-between">
                <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                  <ThemeIcon size={20} radius="xl" variant="light" color={LEVEL_COLOR[f.level]}>
                    {f.level === 'tip' ? <IconBulb size={12} /> : <IconAlertTriangle size={12} />}
                  </ThemeIcon>
                  <Text size="sm">{text}</Text>
                </Group>
                <Button component={Link} href={f.href} size="compact-xs" variant="subtle">
                  {t('webMore.social.auditFix')}
                </Button>
              </Group>
            ))
          )}
        </Stack>
      </Group>
    </Card>
  );
}

/** The latest weekly brief, with a refresh button for owners/admins. */
export function SocialBriefCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const approver = isSocialApprover(useAuthStore((s) => s.userProfile?.role));
  const { data } = useQuery({ queryKey: ['social-brief'], queryFn: () => SocialService.brief() });
  const refresh = useMutation({
    mutationFn: () => SocialService.refreshBrief(),
    onSuccess: (res) => queryClient.setQueryData(['social-brief'], res),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const brief = data?.brief;

  const section = (title: string, items: string[]) =>
    items.length ? (
      <div>
        <Text size="xs" fw={600} c="dimmed" tt="uppercase" mb={4}>
          {title}
        </Text>
        <List size="sm" spacing={2}>
          {items.map((item) => (
            <List.Item key={item}>{item}</List.Item>
          ))}
        </List>
      </div>
    ) : null;

  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" mb="xs" wrap="nowrap">
        <Group gap={8}>
          <IconSparkles size={18} />
          <Text fw={600}>{t('webMore.social.briefTitle')}</Text>
          {brief && (
            <Badge variant="light" size="sm">
              {t('webMore.social.briefMeta', {
                from: dayjs(brief.periodFrom).format('D MMM'),
                to: dayjs(brief.periodTo).format('D MMM'),
                source: brief.source === 'ai' ? t('webMore.social.briefByAi') : t('webMore.social.briefPlain'),
              })}
            </Badge>
          )}
        </Group>
        {approver && (
          <Button
            size="compact-sm"
            variant="subtle"
            leftSection={<IconRefresh size={14} />}
            loading={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            {t('webMore.social.briefRefresh')}
          </Button>
        )}
      </Group>
      {!brief ? (
        <Text size="sm" c="dimmed">
          {t('webMore.social.briefNone')}
        </Text>
      ) : (
        <Stack gap="sm">
          <Text fw={500}>{brief.summary.headline}</Text>
          <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
            {section(t('webMore.social.briefWorked'), brief.summary.worked)}
            {section(t('webMore.social.briefImprove'), brief.summary.improve)}
            {section(t('webMore.social.briefActions'), brief.summary.actions)}
          </SimpleGrid>
        </Stack>
      )}
    </Card>
  );
}

/** AI planner tab: what the planner learned from this business's own results. */
export function SocialLearningCard({ formatLabels }: { formatLabels: Record<string, string> }) {
  const { t } = useT();
  const { data } = useQuery({ queryKey: ['social-learning'], queryFn: () => SocialService.learning() });
  if (!data) return null;
  const factors = Object.entries(data.formatFactors);
  const more = factors.filter(([, f]) => f > 1.05).sort((a, b) => b[1] - a[1]);
  const less = factors.filter(([, f]) => f < 0.95).sort((a, b) => a[1] - b[1]);
  const name = (id: string) => formatLabels[id] ?? id;

  return (
    <Card withBorder radius="md" p="md">
      <Group gap={8} mb={6}>
        <IconSparkles size={18} />
        <Text fw={600}>{t('webMore.social.learnTitle')}</Text>
      </Group>
      <Stack gap={6}>
        {factors.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webMore.social.learnNotYet')}
          </Text>
        ) : (
          <>
            <Text size="xs" c="dimmed">
              {t('webMore.social.learnFrom', { n: data.measuredPosts })}
            </Text>
            {more.length > 0 && (
              <Group gap={6}>
                <Text size="sm" fw={500}>
                  {t('webMore.social.learnMore')}:
                </Text>
                {more.map(([id, f]) => (
                  <Badge key={id} color="success" variant="light">
                    {name(id)} ×{f}
                  </Badge>
                ))}
              </Group>
            )}
            {less.length > 0 && (
              <Group gap={6}>
                <Text size="sm" fw={500}>
                  {t('webMore.social.learnLess')}:
                </Text>
                {less.map(([id, f]) => (
                  <Badge key={id} color="neutral" variant="light">
                    {name(id)} ×{f}
                  </Badge>
                ))}
              </Group>
            )}
          </>
        )}
        {data.bestHours.length > 0 && (
          <Text size="sm">
            {t('webMore.social.learnHours', {
              hours: data.bestHours.map((h) => to12h(`${String(h.hour).padStart(2, '0')}:00`)).join(', '),
            })}{' '}
            <Text span size="xs" c="dimmed">
              {t('webMore.social.learnHoursHelp')}
            </Text>
          </Text>
        )}
        {data.topPosts[0] && (
          <Text size="sm" c="dimmed" lineClamp={2}>
            {t('webMore.social.learnTop')} “{data.topPosts[0].caption}”
          </Text>
        )}
      </Stack>
    </Card>
  );
}

/** AI planner: what customers keep asking (G2.2), each topic one click away from a post. */
export function SocialIdeasCard({ onWritePost }: { onWritePost: (brief: string) => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['social-ideas'], queryFn: () => SocialService.ideas() });
  const refresh = useMutation({
    mutationFn: () => SocialService.refreshIdeas(),
    onSuccess: (res) => queryClient.setQueryData(['social-ideas'], res),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const ideas = data?.ideas;

  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" mb={4} wrap="nowrap">
        <Group gap={8}>
          <IconMessageQuestion size={18} />
          <Text fw={600}>{t('webMore.social.ideasTitle')}</Text>
        </Group>
        <Button
          size="compact-sm"
          variant="light"
          leftSection={<IconRefresh size={14} />}
          loading={refresh.isPending}
          onClick={() => refresh.mutate()}
        >
          {ideas ? t('webMore.social.ideasRefresh') : t('webMore.social.ideasFind')}
        </Button>
      </Group>
      <Text size="xs" c="dimmed" mb="sm">
        {t('webMore.social.ideasHelp')}
      </Text>
      {!ideas ? (
        <Text size="sm" c="dimmed">
          {t('webMore.social.ideasNone')}
        </Text>
      ) : (
        <Stack gap="xs">
          <Text size="xs" c="dimmed">
            {t('webMore.social.ideasMeta', {
              n: ideas.questionsFound,
              days: ideas.periodDays,
              when: dayjs(ideas.createdAt).format('D MMM, HH:mm'),
            })}
          </Text>
          {ideas.topics.map((topic) => (
            <Card key={topic.title} withBorder radius="sm" p="xs">
              <Group justify="space-between" wrap="wrap" align="flex-start" gap="xs">
                {/* Text takes the room; the button keeps its full label (wraps below on phones). */}
                <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                  <Group gap={6}>
                    <Text size="sm" fw={600}>
                      {topic.title}
                    </Text>
                    <Badge size="xs" variant="light">
                      {t('webMore.social.ideasAsked', { n: topic.asked })}
                    </Badge>
                  </Group>
                  {topic.example && (
                    <Text size="xs" c="dimmed" fs="italic" lineClamp={1}>
                      “{topic.example}”
                    </Text>
                  )}
                  <Text size="sm">{topic.postIdea}</Text>
                </div>
                <Button size="xs" variant="light" style={{ flexShrink: 0 }} onClick={() => onWritePost(topic.postIdea)}>
                  {t('webMore.social.ideasWrite')}
                </Button>
              </Group>
            </Card>
          ))}
        </Stack>
      )}
    </Card>
  );
}
