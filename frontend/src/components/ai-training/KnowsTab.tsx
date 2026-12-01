'use client';

import React, { useMemo, useState } from 'react';
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconSearch, IconThumbDown, IconThumbUp } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  LEARNING_QUERY_KEY,
  LEARNING_SOURCES,
  LearningApi,
  PLAYBOOK_KINDS,
  type LearningStatus,
  type PlaybookItem,
} from './learning-api';
import { fmtDate, kindLabel, sourceLabel, whenChips } from './training-text';
import { BrainTextEditor } from './BrainTextEditor';

/** What it knows: business facts, how it sells (playbook + example chats), handbook topics; retire. */
export function KnowsTab({ status, onOpenChat }: { status: LearningStatus; onOpenChat: (conversationId: string) => void }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [retiring, setRetiring] = useState<PlaybookItem | null>(null);
  const [reason, setReason] = useState('');

  const q = useQuery({ queryKey: [...LEARNING_QUERY_KEY, 'playbook'], queryFn: LearningApi.playbook });
  const retire = useMutation({
    mutationFn: () => LearningApi.retire((retiring as PlaybookItem).id, reason.trim() || undefined),
    onSuccess: () => {
      setRetiring(null);
      setReason('');
      qc.invalidateQueries({ queryKey: LEARNING_QUERY_KEY });
    },
  });

  const needle = search.trim().toLowerCase();
  const items = useMemo(
    () =>
      (q.data?.items ?? []).filter(
        (i) =>
          (!kind || i.kind === kind) &&
          (!source || i.source === source) &&
          (!needle || i.doText.toLowerCase().includes(needle) || whenChips(t, i.when).join(' ').toLowerCase().includes(needle)),
      ),
    [q.data, kind, source, needle, t],
  );
  const facts = (q.data?.businessFacts ?? []).filter(
    (f) => !needle || f.key.toLowerCase().includes(needle) || String(f.value).toLowerCase().includes(needle),
  );

  if (q.isLoading)
    return (
      <Group gap="sm">
        <Loader size="sm" />
        <Text c="dimmed" size="sm">{t('webAiTraining.knows.loading')}</Text>
      </Group>
    );
  if (q.isError)
    return (
      <Alert color="danger" variant="light" title={t('webAiTraining.knows.loadError')}>
        <Stack gap="xs">
          <Text size="sm">{readableApiErrorMessage(q.error)}</Text>
          <Button size="xs" variant="light" w="fit-content" onClick={() => q.refetch()}>{t('webAiTraining.common.retry')}</Button>
        </Stack>
      </Alert>
    );

  const pb = q.data!;
  if (!pb.version)
    return (
      <Card withBorder radius="md" p="lg">
        <Text fw={600}>{t('webAiTraining.knows.noVersionTitle')}</Text>
        <Text size="sm" c="dimmed" mt={4}>{t('webAiTraining.knows.noVersionBody')}</Text>
      </Card>
    );

  const full = pb.activeCount >= pb.cap;
  const canRetire = status.can.manageVersions && status.on;

  return (
    <Stack gap="lg">
      <Card withBorder radius="md" p="md">
        <Accordion variant="default" chevronPosition="right">
          <Accordion.Item value="brain" style={{ borderBottom: 0 }}>
            <Accordion.Control px={0}>
              <Text fw={600}>{t('webBrainEditor.title')}</Text>
              <Text size="xs" c="dimmed">{t('webBrainEditor.help')}</Text>
            </Accordion.Control>
            <Accordion.Panel>
              <BrainTextEditor />
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </Card>
      <Card withBorder radius="md" p="md">
        <Group justify="space-between" wrap="wrap" gap="md">
          <div>
            <Text fw={600}>{t('webAiTraining.knows.capTitle', { n: pb.activeCount, cap: pb.cap })}</Text>
            <Text size="xs" c="dimmed">{full ? t('webAiTraining.knows.capFull') : t('webAiTraining.knows.capHelp')}</Text>
          </div>
          <Badge variant="light" color="neutral" tt="none">{t('webAiTraining.knows.version', { n: pb.version.versionNo })}</Badge>
        </Group>
        <Progress mt="sm" value={Math.min(100, (pb.activeCount / pb.cap) * 100)} color={full ? 'warning' : 'primary'} />
      </Card>

      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
        <TextInput
          leftSection={<IconSearch size={14} />}
          placeholder={t('webAiTraining.knows.search')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
        <Select
          clearable
          placeholder={t('webAiTraining.knows.allKinds')}
          value={kind}
          onChange={setKind}
          data={PLAYBOOK_KINDS.map((k) => ({ value: k, label: kindLabel(t, k) }))}
        />
        <Select
          clearable
          placeholder={t('webAiTraining.knows.allSources')}
          value={source}
          onChange={setSource}
          data={LEARNING_SOURCES.map((s) => ({ value: s, label: sourceLabel(t, s) }))}
        />
      </SimpleGrid>

      <Stack gap="xs">
        <Text fw={600}>{t('webAiTraining.knows.howSells', { n: items.length })}</Text>
        {items.length === 0 ? (
          <Text size="sm" c="dimmed">{pb.items.length ? t('webAiTraining.knows.noMatch') : t('webAiTraining.knows.noItems')}</Text>
        ) : (
          items.map((i) => (
            <Card key={i.id} withBorder radius="md" p="sm">
              <Stack gap={6}>
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap', minWidth: 0 }}>{i.doText}</Text>
                  {canRetire && (
                    <Button size="compact-xs" variant="subtle" color="danger" onClick={() => setRetiring(i)} style={{ flexShrink: 0 }}>
                      {t('webAiTraining.knows.retire')}
                    </Button>
                  )}
                </Group>
                <Group gap={6} wrap="wrap">
                  <Badge size="sm" variant="light" color="primary" tt="none">{kindLabel(t, i.kind)}</Badge>
                  {whenChips(t, i.when).map((c) => (
                    <Badge key={c} size="sm" variant="outline" color="neutral" tt="none">{c}</Badge>
                  ))}
                  {i.standing === 'authorized' && (
                    <Badge size="sm" variant="light" color="warning" tt="none">{t('webAiTraining.knows.authorized')}</Badge>
                  )}
                </Group>
                <Group gap="md" wrap="wrap">
                  <Text size="xs" c="dimmed">{t('webAiTraining.knows.source', { source: sourceLabel(t, i.source) })}</Text>
                  <Text size="xs" c="dimmed">
                    {i.lastUsedAt ? t('webAiTraining.knows.lastUsed', { date: fmtDate(i.lastUsedAt, locale) }) : t('webAiTraining.knows.notUsed')}
                  </Text>
                  <Group gap={4}>
                    <IconThumbUp size={12} />
                    <Text size="xs" c="dimmed">{i.helpedCount}</Text>
                    <IconThumbDown size={12} />
                    <Text size="xs" c="dimmed">{i.hurtCount}</Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {i.expiresAt ? t('webAiTraining.knows.expires', { date: fmtDate(i.expiresAt, locale) }) : t('webAiTraining.knows.noExpiry')}
                  </Text>
                  {i.exampleRef?.startsWith('conversations:') && (
                    <Button size="compact-xs" variant="subtle" onClick={() => onOpenChat(i.exampleRef!.slice('conversations:'.length))}>
                      {t('webAiTraining.knows.openChat')}
                    </Button>
                  )}
                </Group>
              </Stack>
            </Card>
          ))
        )}
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>{t('webAiTraining.knows.facts', { n: facts.length })}</Text>
        {facts.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webAiTraining.knows.noFacts')}</Text>
        ) : (
          <Card withBorder radius="md" p={0}>
            <Stack gap={0}>
              {facts.map((f, idx) => (
                <Group
                  key={`${f.key}-${idx}`}
                  p="sm"
                  gap="md"
                  wrap="nowrap"
                  align="flex-start"
                  style={{ borderTop: idx ? '1px solid var(--color-border-default)' : undefined }}
                >
                  <Text size="xs" c="dimmed" w={160} style={{ flexShrink: 0, wordBreak: 'break-word' }}>{f.key}</Text>
                  <Text size="sm" style={{ minWidth: 0, wordBreak: 'break-word' }}>{String(f.value)}</Text>
                </Group>
              ))}
            </Stack>
          </Card>
        )}
        <Text size="xs" c="dimmed">{t('webAiTraining.knows.factsHelp')}</Text>
      </Stack>

      {pb.handbookTopics.length > 0 && (
        <Stack gap="xs">
          <Text fw={600}>{t('webAiTraining.knows.handbook', { n: pb.handbookTopics.length })}</Text>
          <Group gap={6} wrap="wrap">
            {pb.handbookTopics.map((h) => (
              <Badge key={h.topic} variant="light" color="neutral" tt="none">{h.title}</Badge>
            ))}
          </Group>
        </Stack>
      )}

      <Modal opened={!!retiring} onClose={() => setRetiring(null)} title={t('webAiTraining.knows.retireTitle')}>
        <Stack gap="sm">
          <Text size="sm">“{retiring?.doText}”</Text>
          <Text size="xs" c="dimmed">{t('webAiTraining.knows.retireHelp')}</Text>
          <Textarea label={t('webAiTraining.common.reasonOptional')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
          {retire.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(retire.error)}</Alert>}
          <Group justify="flex-end">
            <Button variant="subtle" color="neutral" onClick={() => setRetiring(null)}>{t('webAiTraining.common.cancel')}</Button>
            <Button color="danger" loading={retire.isPending} onClick={() => retire.mutate()}>{t('webAiTraining.knows.retireConfirm')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
