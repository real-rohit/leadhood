'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Collapse, Group, Select, Skeleton, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { useMotionMs } from '../motion';
import { AssistantService, BRAIN_KEYS, type BrainMemory, type MemoryItem, type MemoryKind } from '@/services/assistant.service';
import { MEMORY_KINDS, MemoryItemRow, kindLabelKey } from './MemoryItem';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function AddRow({ placeholder, kinds, onAdd, label }: { placeholder: string; kinds?: MemoryKind[]; onAdd: (text: string, kind?: MemoryKind) => Promise<void>; label: string }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [kind, setKind] = useState<MemoryKind | null>(kinds ? kinds[0] : null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    setBusy(true);
    try {
      await onAdd(clean, kind ?? undefined);
      setText('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group gap={6} wrap="nowrap" align="flex-start">
      <TextInput
        size="xs"
        style={{ flex: 1 }}
        value={text}
        maxLength={240}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit();
        }}
      />
      {kinds && kinds.length > 1 ? (
        <Select size="xs" w={130} value={kind} data={kinds.map((k) => ({ value: k, label: t(kindLabelKey(k)) }))} onChange={(v) => setKind((v as MemoryKind) || null)} aria-label={t('webAgent.brain.history.filters.kind')} />
      ) : null}
      <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => void submit()} loading={busy} disabled={!text.trim()}>
        {label}
      </Button>
    </Group>
  );
}

/** Rules → Memory → Customers (grouped by lead, "Moved leads" sub-group) → Summary card (self only). */
export function MemoryTab({ userId, self, memberName }: { userId: string; self: boolean; memberName: string }) {
  const { t, locale } = useT();
  const collapseMs = useMotionMs('effects');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: BRAIN_KEYS.memory(userId), queryFn: () => AssistantService.brainMemory(userId) });
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: BRAIN_KEYS.memory(userId) });
    void qc.invalidateQueries({ queryKey: BRAIN_KEYS.map(userId) });
  };
  const fail = (err: unknown) => notifications.show({ color: 'danger', message: errText(err) });

  const add = useMutation({
    mutationFn: (body: { text: string; kind?: MemoryKind; leadId?: string }) => AssistantService.addMemory(userId, body),
    onSuccess: refresh,
    onError: fail,
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { text?: string; kind?: MemoryKind; pinned?: boolean } }) => AssistantService.updateMemory(userId, id, body),
    onSuccess: refresh,
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => AssistantService.deleteMemory(userId, id),
    onMutate: (id) => setGone((s) => new Set(s).add(id)),
    onError: (err, id) => {
      setGone((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      fail(err);
    },
    onSuccess: (_res, id) => {
      const notifId = `memory-undo-${id}`;
      notifications.show({
        id: notifId,
        autoClose: 10_000,
        message: (
          <Group justify="space-between" wrap="nowrap">
            <span role="status">{t('webAgent.brain.memory.deleted')}</span>
            <Button
              size="compact-xs"
              variant="light"
              onClick={async () => {
                notifications.hide(notifId);
                try {
                  await AssistantService.restoreMemory(userId, id);
                  setGone((s) => {
                    const n = new Set(s);
                    n.delete(id);
                    return n;
                  });
                  refresh();
                } catch (err) {
                  fail(err);
                }
              }}
            >
              {t('webAgent.brain.memory.undo')}
            </Button>
          </Group>
        ),
        onClose: () => refresh(),
      });
    },
  });
  const clear = useMutation({
    mutationFn: () => AssistantService.clearMemory(userId),
    onSuccess: refresh,
    onError: fail,
  });
  const saveSummary = useMutation({
    mutationFn: (text: string) => AssistantService.updateMemorySummary(userId, text),
    onSuccess: () => {
      setSummaryDraft(null);
      refresh();
    },
    onError: fail,
  });

  if (q.isLoading) {
    return (
      <Stack gap={8}>
        <Skeleton h={40} radius={10} />
        <Skeleton h={40} radius={10} />
        <Skeleton h={40} radius={10} />
      </Stack>
    );
  }
  if (q.isError || !q.data) {
    return (
      <Alert color="danger" title={t('webAgent.common.errorTitle')}>
        {q.error ? errText(q.error) : t('webAgent.brain.loadError')}
      </Alert>
    );
  }
  const data: BrainMemory = q.data;
  const canEdit = data.canEdit;
  const list = (items: MemoryItem[], showKind = true) => (
    <ul className="vq-brain-list">
      {items.map((it) => (
        <Collapse key={it.id} expanded={!gone.has(it.id)} transitionDuration={collapseMs}>
          <MemoryItemRow item={it} canEdit={canEdit || (data.masked && it.kind !== 'rule')} showKind={showKind} onSave={(body) => patch.mutateAsync({ id: it.id, body }).then(() => undefined)} onDelete={() => remove.mutate(it.id)} />
        </Collapse>
      ))}
    </ul>
  );
  const visibleCustomers = data.customers.filter((c) => c.visible);
  const movedCustomers = data.customers.filter((c) => !c.visible);

  return (
    <Stack gap={18} className="vq-brain-fade">
      {!canEdit && self ? (
        <Alert color="info" variant="light">
          {t('webAgent.brain.memory.readOnly')}
        </Alert>
      ) : null}
      {data.masked ? (
        <Alert color="info" variant="light">
          {t('webAgent.brain.memory.masked')}
        </Alert>
      ) : null}

      {/* Rules */}
      <Stack gap={8} component="section" aria-labelledby="brain-rules">
        <div>
          <Text id="brain-rules" fw={600}>
            {self ? t('webAgent.brain.rules.title') : t('webAgent.brain.rules.member', { name: memberName })}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webAgent.brain.rules.help')}
          </Text>
        </div>
        {data.rules.length ? list(data.rules, false) : null}
        {canEdit ? <AddRow placeholder={t('webAgent.brain.memory.rulePlaceholder')} label={t('webAgent.brain.rules.add')} onAdd={(text) => add.mutateAsync({ text, kind: 'rule' }).then(() => undefined)} /> : null}
      </Stack>

      {/* Memory */}
      <Stack gap={8} component="section" aria-labelledby="brain-memory">
        <Text id="brain-memory" fw={600}>
          {t('webAgent.brain.tabs.memory')}
        </Text>
        {data.items.length ? (
          list(data.items)
        ) : (
          <Text size="sm" c="dimmed">
            {t('webAgent.brain.memory.empty')}
          </Text>
        )}
        {canEdit ? (
          <AddRow
            placeholder={t('webAgent.brain.memory.placeholder')}
            kinds={MEMORY_KINDS.filter((k) => k !== 'rule' && k !== 'customer')}
            label={t('webAgent.brain.memory.add')}
            onAdd={(text, kind) => add.mutateAsync({ text, kind }).then(() => undefined)}
          />
        ) : null}
      </Stack>

      {/* Customers */}
      {data.customers.length ? (
        <Stack gap={8} component="section" aria-labelledby="brain-customers">
          <Text id="brain-customers" fw={600}>
            {t('webAgent.brain.memory.customers')}
          </Text>
          {visibleCustomers.map((c) => (
            <Stack key={c.leadId} gap={4}>
              <Text size="sm" fw={500} component="a" href={`/dashboard/leads/${c.leadId}`}>
                {c.displayName}
              </Text>
              {list(c.items, false)}
            </Stack>
          ))}
          {movedCustomers.length ? (
            <Stack gap={4}>
              <Text size="xs" c="dimmed" fw={600}>
                {t('webAgent.brain.memory.movedLeads')}
              </Text>
              {movedCustomers.map((c) => (
                <Stack key={c.leadId} gap={4}>
                  <Text size="sm" c="dimmed">
                    {c.displayName}
                  </Text>
                  {list(c.items, false)}
                </Stack>
              ))}
            </Stack>
          ) : null}
        </Stack>
      ) : null}

      {/* Summary (self only) */}
      {self ? (
        <Stack gap={6} component="section" aria-labelledby="brain-summary">
          <Text id="brain-summary" fw={600}>
            {t('webAgent.brain.memory.summary')}
          </Text>
          <Textarea
            autosize
            minRows={2}
            maxLength={1200}
            value={summaryDraft ?? data.summary?.text ?? ''}
            onChange={(e) => setSummaryDraft(e.currentTarget.value)}
            readOnly={!canEdit}
            aria-label={t('webAgent.brain.memory.summary')}
          />
          {data.summary?.updatedAt ? (
            <Text size="xs" c="dimmed">
              {new Date(data.summary.updatedAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
            </Text>
          ) : null}
          {summaryDraft !== null && canEdit ? (
            <Group gap={6}>
              <Button size="xs" onClick={() => saveSummary.mutate(summaryDraft)} loading={saveSummary.isPending}>
                {t('webAgent.brain.common.save')}
              </Button>
              <Button size="xs" variant="subtle" onClick={() => setSummaryDraft(null)}>
                {t('webAgent.brain.common.cancel')}
              </Button>
            </Group>
          ) : null}
        </Stack>
      ) : null}

      {canEdit && (data.rules.length || data.items.length || data.customers.length) ? (
        <Group justify="flex-end">
          <Button
            size="xs"
            variant="subtle"
            color="danger"
            onClick={async () => {
              if (await askConfirm(t('webAgent.brain.memory.clearConfirm', { name: memberName }), { danger: true })) clear.mutate();
            }}
          >
            {t('webAgent.brain.memory.clear')}
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}
