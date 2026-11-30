'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBulb, IconPlus, IconSparkles, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService, type BlogBrief, type BlogIdea, type BlogLanguage, type IdeaSource } from '@/services/blog.service';

const SOURCE_COLOR: Record<IdeaSource, string> = {
  search: 'blue',
  questions: 'teal',
  season: 'orange',
  product: 'grape',
  industry: 'gray',
  manual: 'gray',
};

type IdeaPick = Pick<BlogIdea, 'source' | 'title' | 'target'>;

function DraftModal({ idea, onClose }: { idea: IdeaPick | null; onClose: () => void }) {
  const { t } = useT();
  const router = useRouter();
  const [language, setLanguage] = useState<BlogLanguage>('English');
  const [brief, setBrief] = useState<BlogBrief | null>(null);
  const [experience, setExperience] = useState('');
  const fail = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const makeBrief = useMutation({
    mutationFn: () => BlogService.brief(idea!, language),
    onSuccess: setBrief,
    onError: fail,
  });
  const write = useMutation({
    mutationFn: () => BlogService.draft({ idea: idea!, brief: brief!, language, experience: experience.trim() || undefined }),
    onSuccess: (post) => router.push(`/dashboard/website/blog/${post.id}`),
    onError: fail,
  });
  const close = () => {
    setBrief(null);
    setExperience('');
    onClose();
  };
  const setOutline = (outline: string[]) => brief && setBrief({ ...brief, outline });

  return (
    <Modal opened={!!idea} onClose={close} title={idea?.title} size="lg">
      <Stack gap="sm">
        <div>
          <Text size="sm" fw={500} mb={4}>
            {t('webBlogAi.language')}
          </Text>
          <SegmentedControl
            value={language}
            onChange={(v) => setLanguage(v as BlogLanguage)}
            data={[
              { value: 'English', label: 'English' },
              { value: 'Hindi', label: 'हिंदी' },
              { value: 'Hinglish', label: 'Hinglish' },
            ]}
          />
        </div>
        {!brief ? (
          <>
            <Text size="sm" c="dimmed">
              {t('webBlogAi.briefHelp')}
            </Text>
            <Group justify="flex-end">
              <Button leftSection={<IconBulb size={16} />} loading={makeBrief.isPending} onClick={() => makeBrief.mutate()}>
                {t('webBlogAi.makeBrief')}
              </Button>
            </Group>
          </>
        ) : (
          <>
            <TextInput
              label={t('webBlogAi.target')}
              description={t('webBlogAi.targetHelp')}
              value={brief.target}
              maxLength={200}
              onChange={(e) => setBrief({ ...brief, target: e.currentTarget.value })}
            />
            {brief.audience ? (
              <Text size="sm">
                <b>{t('webBlogAi.audience')}:</b> {brief.audience}
              </Text>
            ) : null}
            {brief.angle ? (
              <Text size="sm">
                <b>{t('webBlogAi.angle')}:</b> {brief.angle}
              </Text>
            ) : null}
            <div>
              <Text size="sm" fw={500} mb={4}>
                {t('webBlogAi.outline')}
              </Text>
              <Stack gap={6}>
                {brief.outline.map((h, i) => (
                  <Group key={i} gap={6} wrap="nowrap">
                    <TextInput
                      style={{ flex: 1 }}
                      size="xs"
                      maxLength={120}
                      aria-label={t('webBlogAi.heading', { n: i + 1 })}
                      value={h}
                      onChange={(e) => setOutline(brief.outline.map((x, j) => (j === i ? e.currentTarget.value : x)))}
                    />
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={t('webBlogAi.removeHeading')}
                      disabled={brief.outline.length <= 1}
                      onClick={() => setOutline(brief.outline.filter((_, j) => j !== i))}
                    >
                      <IconTrash size={14} />
                    </ActionIcon>
                  </Group>
                ))}
                {brief.outline.length < 8 ? (
                  <Button variant="subtle" size="xs" leftSection={<IconPlus size={14} />} w="fit-content" onClick={() => setOutline([...brief.outline, ''])}>
                    {t('webBlogAi.addHeading')}
                  </Button>
                ) : null}
              </Stack>
            </div>
            <Textarea
              label={t('webBlogAi.experience')}
              description={t('webBlogAi.experienceHelp')}
              placeholder={t('webBlogAi.experiencePlaceholder')}
              autosize
              minRows={2}
              maxLength={1500}
              value={experience}
              onChange={(e) => setExperience(e.currentTarget.value)}
            />
            <Alert variant="light" color="blue">
              {t('webBlogAi.draftNote')}
            </Alert>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setBrief(null)}>
                {t('webBlogAi.back')}
              </Button>
              <Button
                leftSection={<IconSparkles size={16} />}
                loading={write.isPending}
                disabled={!brief.outline.some((h) => h.trim())}
                onClick={() => write.mutate()}
              >
                {t('webBlogAi.writeDraft')}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}

/** G9.2: ranked post ideas, and the brief → draft flow (capped per week, never published by itself). */
export function BlogIdeas() {
  const { t } = useT();
  const [picked, setPicked] = useState<IdeaPick | null>(null);
  const [own, setOwn] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['blog-ideas'], queryFn: () => BlogService.ideas() });
  if (isLoading || !data) return null;
  const full = data.usage.used >= data.usage.cap;

  return (
    <Card withBorder radius="md" p="md" mb="md">
      <Group justify="space-between" align="flex-start" mb="xs" wrap="wrap">
        <div>
          <Title order={4}>{t('webBlogAi.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webBlogAi.subtitle')}
          </Text>
        </div>
        <Badge variant="light" color={full ? 'orange' : 'blue'}>
          {t('webBlogAi.usage', { used: data.usage.used, cap: data.usage.cap })}
        </Badge>
      </Group>
      {full ? (
        <Alert variant="light" color="orange" mb="sm">
          {t('webBlogAi.full', { date: dayjs(data.usage.nextAt).format('D MMM') })}
        </Alert>
      ) : null}
      {!data.hasSearchConsole ? (
        <Text size="xs" c="dimmed" mb="sm">
          {t('webBlogAi.connectSearch')}{' '}
          <Anchor component={Link} href="/dashboard/website/search" size="xs">
            {t('webBlogAi.connectSearchLink')}
          </Anchor>
        </Text>
      ) : null}
      <Stack gap={6}>
        {data.ideas.slice(0, 8).map((idea) => (
          <Group key={idea.key} justify="space-between" wrap="nowrap" gap="sm">
            <div style={{ minWidth: 0 }}>
              <Group gap={6} wrap="nowrap" align="flex-start">
                <Badge size="xs" variant="light" color={SOURCE_COLOR[idea.source]} mt={3} style={{ flexShrink: 0, maxWidth: 'none' }}>
                  {t(`webBlogAi.source.${idea.source}`)}
                </Badge>
                <Text size="sm" fw={600} lineClamp={2} title={idea.title}>
                  {idea.title}
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                {idea.why}
              </Text>
            </div>
            <Button size="xs" variant="light" disabled={full} onClick={() => setPicked(idea)} style={{ flexShrink: 0 }}>
              {t('webBlogAi.writeThis')}
            </Button>
          </Group>
        ))}
      </Stack>
      <Group gap="xs" mt="sm" align="flex-end">
        <TextInput
          style={{ flex: 1 }}
          size="xs"
          label={t('webBlogAi.ownTopic')}
          placeholder={t('webBlogAi.ownTopicPlaceholder')}
          maxLength={200}
          value={own}
          onChange={(e) => setOwn(e.currentTarget.value)}
        />
        <Button
          size="xs"
          variant="default"
          disabled={full || !own.trim()}
          onClick={() => setPicked({ source: 'manual', title: own.trim(), target: own.trim() })}
        >
          {t('webBlogAi.writeThis')}
        </Button>
      </Group>
      <DraftModal idea={picked} onClose={() => setPicked(null)} />
    </Card>
  );
}
