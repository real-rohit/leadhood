'use client';

import React, { useState } from 'react';
import { ActionIcon, Accordion, Badge, Button, Group, Loader, Menu, Select, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconDots, IconPencil, IconPlus, IconRefresh, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import {
  BUYER_MIND_FIELDS,
  CUSTOMER_FILE_KEY,
  CustomerFileService,
  FACT_TOPICS,
  type BuyerMindField,
  type CustomerFileFact,
  type FactTopic,
  type Standing,
} from '@/services/customer-file.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const STANDING_COLOR: Record<string, string> = { verified: 'success', confirmed: 'success', stated: 'primary', inferred: 'warning', statistical: 'neutral' };

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text size="xs" fw={700} c="dimmed" style={{ letterSpacing: '0.05em', textTransform: 'uppercase' }}>
      {children}
    </Text>
  );
}

/** One fact row: text, where it came from and how sure, plus edit / confirm / mark wrong. */
function FactRow({ leadId, fact, onDone }: { leadId: string; fact: CustomerFileFact; onDone: () => void }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const fix = useMutation({
    mutationFn: (body: { action: 'edit' | 'confirm' | 'wrong'; text?: string }) => CustomerFileService.correctFact(leadId, fact.id, body),
    onSuccess: () => {
      setEditing(false);
      onDone();
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('webCustomerFile.saveFailed'), message: errText(e) }),
  });
  const standingKey = `webCustomerFile.class.${fact.factClass}` as AppKey;
  const sourceKey = `webCustomerFile.source.${fact.provenance}` as AppKey;

  if (editing) {
    return (
      <Stack gap={4}>
        <Textarea size="xs" autosize minRows={1} maxRows={4} value={text} onChange={(e) => setText(e.currentTarget.value)} maxLength={400} />
        <Group gap={6}>
          <Button size="compact-xs" loading={fix.isPending} disabled={!text.trim()} onClick={() => fix.mutate({ action: 'edit', text })}>
            {t('app.save')}
          </Button>
          <Button size="compact-xs" variant="subtle" onClick={() => setEditing(false)}>
            {t('webCustomerFile.cancel')}
          </Button>
        </Group>
      </Stack>
    );
  }
  return (
    <Group gap={6} wrap="nowrap" align="flex-start" justify="space-between">
      <Stack gap={2} style={{ minWidth: 0 }}>
        <Text size="xs" style={{ wordBreak: 'break-word' }}>
          {fact.text}
        </Text>
        <Group gap={4}>
          <Badge size="xs" variant="light" color={STANDING_COLOR[fact.factClass] || 'neutral'} style={{ textTransform: 'none' }}>
            {t(standingKey)}
          </Badge>
          <Text size="10px" c="dimmed">
            {t(sourceKey)}
            {fact.usedCount ? ` · ${t('webCustomerFile.usedTimes', { n: fact.usedCount })}` : ''}
          </Text>
        </Group>
      </Stack>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon size="sm" variant="subtle" color="neutral" aria-label={t('webCustomerFile.factActions')} loading={fix.isPending}>
            <IconDots size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setEditing(true)}>
            {t('webCustomerFile.edit')}
          </Menu.Item>
          {fact.factClass !== 'verified' && (
            <Menu.Item leftSection={<IconCheck size={14} />} onClick={() => fix.mutate({ action: 'confirm' })}>
              {t('webCustomerFile.confirm')}
            </Menu.Item>
          )}
          <Menu.Item color="danger" leftSection={<IconX size={14} />} onClick={() => fix.mutate({ action: 'wrong' })}>
            {t('webCustomerFile.markWrong')}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Group>
  );
}

function AddFact({ leadId, onDone }: { leadId: string; onDone: () => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [topic, setTopic] = useState<FactTopic>('other');
  const add = useMutation({
    mutationFn: () => CustomerFileService.addFact(leadId, { text, topic }),
    onSuccess: () => {
      setText('');
      setOpen(false);
      onDone();
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('webCustomerFile.saveFailed'), message: errText(e) }),
  });
  if (!open) {
    return (
      <Button size="compact-xs" variant="subtle" leftSection={<IconPlus size={12} />} onClick={() => setOpen(true)} w="fit-content">
        {t('webCustomerFile.addFact')}
      </Button>
    );
  }
  return (
    <Stack gap={4}>
      <Textarea size="xs" autosize minRows={1} maxRows={4} placeholder={t('webCustomerFile.addPlaceholder')} value={text} onChange={(e) => setText(e.currentTarget.value)} maxLength={400} />
      <Group gap={6}>
        <Select
          size="xs"
          w={170}
          value={topic}
          onChange={(v) => v && setTopic(v as FactTopic)}
          data={FACT_TOPICS.map((tp) => ({ value: tp, label: t(`webCustomerFile.topic.${tp}` as AppKey) }))}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
        />
        <Button size="compact-xs" loading={add.isPending} disabled={!text.trim()} onClick={() => add.mutate()}>
          {t('app.save')}
        </Button>
        <Button size="compact-xs" variant="subtle" onClick={() => setOpen(false)}>
          {t('webCustomerFile.cancel')}
        </Button>
      </Group>
    </Stack>
  );
}

function MindRow({ leadId, field, value, standing, onDone }: { leadId: string; field: BuyerMindField; value: string; standing: Standing; onDone: () => void }) {
  const { t } = useT();
  const fix = useMutation({
    mutationFn: (verdict: 'confirm' | 'wrong') => CustomerFileService.correctBuyerMind(leadId, { field, verdict }),
    onSuccess: onDone,
    onError: (e) => notifications.show({ color: 'danger', title: t('webCustomerFile.saveFailed'), message: errText(e) }),
  });
  return (
    <Group gap={6} wrap="nowrap" align="flex-start" justify="space-between">
      <Group gap={6} wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
        <Text size="xs" c="dimmed" style={{ flexShrink: 0, minWidth: 104 }}>
          {t(`webCustomerFile.mind.${field}` as AppKey)}
        </Text>
        <Text size="xs" fw={500} style={{ wordBreak: 'break-word' }}>
          {value}{' '}
          <Badge size="xs" variant="light" color={STANDING_COLOR[standing]} style={{ textTransform: 'none' }}>
            {t(`webCustomerFile.standing.${standing}` as AppKey)}
          </Badge>
        </Text>
      </Group>
      <Group gap={2} wrap="nowrap">
        {standing !== 'confirmed' && (
          <Tooltip label={t('webCustomerFile.confirm')} withinPortal>
            <ActionIcon size="sm" variant="subtle" color="success" aria-label={t('webCustomerFile.confirm')} onClick={() => fix.mutate('confirm')} loading={fix.isPending}>
              <IconCheck size={14} />
            </ActionIcon>
          </Tooltip>
        )}
        <Tooltip label={t('webCustomerFile.markWrong')} withinPortal>
          <ActionIcon size="sm" variant="subtle" color="danger" aria-label={t('webCustomerFile.markWrong')} onClick={() => fix.mutate('wrong')}>
            <IconX size={14} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </Group>
  );
}

/**
 * Customer file (chat brain v3 P5): what the AI knows about this customer, in plain words with where
 * each line came from and how sure it is; the buyer-mind state; the deal so far; and the exact text the
 * reply AI reads. Staff edit, confirm or mark lines wrong. Used on the lead page and in the inbox side
 * panel. `refreshKey` refetches (e.g. on a new message).
 */
export function CustomerFilePanel({ leadId, refreshKey }: { leadId: string; refreshKey?: unknown }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [...CUSTOMER_FILE_KEY(leadId), refreshKey],
    queryFn: () => CustomerFileService.get(leadId),
    enabled: !!leadId,
    staleTime: 10_000,
    retry: false,
  });
  const reload = () => qc.invalidateQueries({ queryKey: CUSTOMER_FILE_KEY(leadId) });
  const refresh = useMutation({
    mutationFn: () => CustomerFileService.refreshBuyerMind(leadId),
    onSuccess: reload,
    onError: (e) => notifications.show({ color: 'danger', title: t('webCustomerFile.refreshFailed'), message: errText(e) }),
  });

  if (q.isLoading) return <Loader size="xs" />;
  if (q.isError || !q.data) {
    return (
      <Text size="xs" c="dimmed">
        {t('webCustomerFile.unavailable')}
      </Text>
    );
  }
  const d = q.data;
  const mind = BUYER_MIND_FIELDS.filter((f) => d.buyerMind.state.fields[f]);
  const factCount = d.sections.reduce((n, s) => n + s.facts.length, 0);

  return (
    <Stack gap="sm">
      {!d.enabled && (
        <Text size="xs" c="dimmed">
          {t('webCustomerFile.offNote')}
        </Text>
      )}

      <Stack gap={4}>
        <Group justify="space-between" gap={6}>
          <SectionTitle>{t('webCustomerFile.lastState')}</SectionTitle>
          {d.enabled && (
            <Tooltip label={t('webCustomerFile.refreshHelp')} withinPortal>
              <ActionIcon size="sm" variant="subtle" color="neutral" aria-label={t('webCustomerFile.refresh')} loading={refresh.isPending} onClick={() => refresh.mutate()}>
                <IconRefresh size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
        {mind.length ? (
          mind.map((f) => {
            const v = d.buyerMind.state.fields[f]!;
            return <MindRow key={f} leadId={leadId} field={f} value={v.value} standing={v.standing} onDone={reload} />;
          })
        ) : (
          <Text size="xs" c="dimmed">
            {t('webCustomerFile.mindEmpty')}
          </Text>
        )}
      </Stack>

      {d.deal.summary && (
        <Stack gap={4}>
          <SectionTitle>{t('webCustomerFile.dealSoFar')}</SectionTitle>
          {d.deal.summary.split('\n').map((line, i) => (
            <Text key={i} size="xs">
              {line.replace(/^- /, '')}
            </Text>
          ))}
        </Stack>
      )}

      {d.sections.map((s) => (
        <Stack key={s.topic} gap={4}>
          <SectionTitle>{t(`webCustomerFile.topic.${s.topic}` as AppKey)}</SectionTitle>
          {s.facts.map((f) => (
            <FactRow key={f.id} leadId={leadId} fact={f} onDone={reload} />
          ))}
        </Stack>
      ))}
      {!factCount && (
        <Text size="xs" c="dimmed">
          {t('webCustomerFile.factsEmpty')}
        </Text>
      )}
      <AddFact leadId={leadId} onDone={reload} />

      {d.promptPreview.text && (
        <Accordion variant="contained" radius="sm">
          <Accordion.Item value="prompt">
            <Accordion.Control>
              <Text size="xs" c="dimmed">
                {t('webCustomerFile.whatAiReads', { n: d.promptPreview.tokens })}
              </Text>
            </Accordion.Control>
            <Accordion.Panel>
              <Text size="xs" style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--mantine-font-family-monospace)' }}>
                {d.promptPreview.text}
              </Text>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      )}
    </Stack>
  );
}
