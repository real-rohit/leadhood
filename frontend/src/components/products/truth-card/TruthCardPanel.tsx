'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import {
  attrLabel,
  groupLabel,
  reviewWords,
  showValue,
  STANDING_COLOR,
  STATUS_KEY,
  standingWords,
  valueWord,
  type TruthCard,
  type TruthField,
  type TruthValue,
} from './truthCardText';

export const truthCardKey = (productId: string) => ['product-truth-card', productId];

function ValueInput({
  field,
  value,
  onChange,
}: {
  field: TruthField;
  value: TruthValue;
  onChange: (v: TruthValue) => void;
}) {
  const { t } = useT();
  const options = field.allowedValues.map((v) => ({ value: v, label: valueWord(t, v) }));
  if (field.type === 'select' && options.length)
    return (
      <Select
        data={options}
        value={typeof value === 'string' ? value : null}
        onChange={(v) => onChange(v)}
        placeholder={t('truthCards.placeholder.select')}
        searchable
        clearable
        size="xs"
      />
    );
  if (field.type === 'multi')
    return (
      <MultiSelect
        data={options}
        value={Array.isArray(value) ? value : []}
        onChange={(v) => onChange(v.length ? v : null)}
        placeholder={t('truthCards.placeholder.select')}
        size="xs"
      />
    );
  if (field.type === 'list')
    return (
      <TagsInput
        value={Array.isArray(value) ? value : []}
        onChange={(v) => onChange(v.length ? v : null)}
        placeholder={t('truthCards.placeholder.list')}
        size="xs"
      />
    );
  if (field.type === 'number')
    return (
      <NumberInput
        value={typeof value === 'number' ? value : ''}
        onChange={(v) => onChange(typeof v === 'number' ? v : null)}
        size="xs"
        min={0}
      />
    );
  if (field.type === 'boolean')
    return <Switch checked={value === true} onChange={(e) => onChange(e.currentTarget.checked)} />;
  return (
    <TextInput
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.currentTarget.value || null)}
      placeholder={t('truthCards.placeholder.text')}
      size="xs"
    />
  );
}

function FieldRow({ field, card, productId }: { field: TruthField; card: TruthCard; productId: string }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TruthValue>(field.value);
  const [note, setNote] = useState('');
  const label = attrLabel(t, field.key, field.label);
  const refresh = () => qc.invalidateQueries({ queryKey: truthCardKey(productId) });
  const fail = (e: any) =>
    notifications.show({ color: 'danger', title: t('truthCards.toast.failed'), message: e?.message || '' });

  const save = useMutation({
    mutationFn: () => api.post<any>(`/products/truth-cards/${productId}/values`, { key: field.key, value: draft, note: note || undefined }),
    onSuccess: (r: any) => {
      setEditing(false);
      setNote('');
      notifications.show({ color: 'success', message: r?.confirmed ? t('truthCards.toast.confirmedSaved') : t('truthCards.toast.suggestionSent') });
      refresh();
    },
    onError: fail,
  });
  const confirm = useMutation({
    mutationFn: (useSuggestion: boolean) =>
      api.post('/products/truth-cards/confirm', { items: [{ productId, key: field.key, useSuggestion }] }),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('truthCards.toast.confirmed') });
      refresh();
    },
    onError: fail,
  });
  const keep = useMutation({
    mutationFn: () => api.post('/products/truth-cards/dismiss', { productId, key: field.key }),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('truthCards.toast.kept') });
      refresh();
    },
    onError: fail,
  });

  const pending = field.reviewStatus === 'pending';
  const aiDiffers =
    field.aiValue !== null && field.aiValue !== undefined && JSON.stringify(field.aiValue) !== JSON.stringify(field.value);

  return (
    <div style={{ padding: '10px 0', borderTop: '1px solid var(--color-border-default)' }}>
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        <div style={{ minWidth: 0, flex: 1 }}>
          <Text size="xs" c="dimmed">{label}</Text>
          {editing ? (
            <Stack gap={6} mt={4}>
              <ValueInput field={field} value={draft} onChange={setDraft} />
              {!card.canConfirm && (
                <>
                  <Textarea size="xs" placeholder={t('truthCards.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} maxLength={300} autosize minRows={1} />
                  <Text size="xs" c="dimmed">{t('truthCards.suggestHelp')}</Text>
                </>
              )}
              <Group gap="xs">
                <Button size="xs" onClick={() => save.mutate()} loading={save.isPending}>
                  {card.canConfirm ? t('truthCards.action.save') : t('truthCards.action.suggest')}
                </Button>
                <Button size="xs" variant="default" onClick={() => setEditing(false)}>
                  {t('truthCards.action.cancel')}
                </Button>
              </Group>
            </Stack>
          ) : (
            <Text size="sm" fw={500}>{showValue(t, field, field.value) || '—'}</Text>
          )}
          <Group gap={6} mt={4}>
            <Badge size="xs" variant="light" color={field.standing ? STANDING_COLOR[field.standing] : 'neutral'} tt="none">
              {standingWords(t, field, locale)}
            </Badge>
            {pending && (
              <Badge size="xs" variant="outline" color="warning" tt="none">
                {reviewWords(t, field.reviewReason, field.suggestedBy)}
              </Badge>
            )}
          </Group>
          {aiDiffers && field.standing !== 'ai' && (
            <Text size="xs" c="dimmed" mt={2}>
              {t('truthCards.aiRead', { value: showValue(t, field, field.aiValue) })}
              {field.aiConfidence !== null ? ` (${Math.round(field.aiConfidence * 100)}%)` : ''}
            </Text>
          )}
          {pending && field.suggestedValue !== null && field.suggestedValue !== undefined && (
            <Text size="xs" mt={2}>
              {t('truthCards.suggested', { value: showValue(t, field, field.suggestedValue) })}
              {field.suggestionNote ? ` · ${field.suggestionNote}` : ''}
            </Text>
          )}
        </div>
        {!editing && (
          <Group gap={4} wrap="nowrap">
            {card.canConfirm && pending && field.suggestedValue !== null && field.suggestedValue !== undefined && (
              <Button size="compact-xs" variant="light" onClick={() => confirm.mutate(true)} loading={confirm.isPending}>
                {t('truthCards.action.useSuggestion')}
              </Button>
            )}
            {card.canConfirm && field.value !== null && field.standing !== 'confirmed' && (
              <Button size="compact-xs" variant="light" color="success" onClick={() => confirm.mutate(false)} loading={confirm.isPending}>
                {t('truthCards.action.confirm')}
              </Button>
            )}
            {card.canConfirm && pending && (
              <Button size="compact-xs" variant="subtle" color="neutral" onClick={() => keep.mutate()} loading={keep.isPending}>
                {t('truthCards.action.keep')}
              </Button>
            )}
            {field.editable ? (
              <Button
                size="compact-xs"
                variant="subtle"
                onClick={() => {
                  setDraft(field.value);
                  setEditing(true);
                }}
              >
                {card.canConfirm ? t('truthCards.action.correct') : t('truthCards.action.suggest')}
              </Button>
            ) : (
              <Tooltip label={t('truthCards.fromFeedHint')} withArrow>
                <Text size="xs" c="dimmed">·</Text>
              </Tooltip>
            )}
          </Group>
        )}
      </Group>
    </div>
  );
}

/**
 * Product page → Truth card tab (D1): every fact of the product with its standing in plain words;
 * owner / admin confirm or correct, other members suggest a correction (review queue).
 */
export function TruthCardPanel({ productId }: { productId: string }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery<TruthCard>({
    queryKey: truthCardKey(productId),
    queryFn: () => api.get<TruthCard>(`/products/truth-cards/${productId}`),
  });
  const refreshFeed = useMutation({
    mutationFn: () => api.post<{ changed: number }>(`/products/truth-cards/${productId}/refresh-feed`, {}),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t('truthCards.toast.refreshed', { n: r.changed }) });
      qc.invalidateQueries({ queryKey: truthCardKey(productId) });
    },
    onError: (e: any) => notifications.show({ color: 'danger', title: t('truthCards.toast.failed'), message: e?.message || '' }),
  });

  if (isLoading)
    return (
      <Group gap="xs" py="md">
        <Loader size="xs" />
        <Text size="sm" c="dimmed">{t('truthCards.loading')}</Text>
      </Group>
    );
  if (isError || !data)
    return (
      <Alert color="danger" variant="light" title={t('truthCards.loadError')}>
        <Button size="xs" variant="light" onClick={() => refetch()}>{t('truthCards.retry')}</Button>
      </Alert>
    );
  if (!data.hasDefinitions)
    return (
      <Alert color="info" variant="light">
        <Stack gap="xs">
          <Text size="sm">{t('truthCards.noDefinitions')}</Text>
          {data.canConfirm && (
            <Button component={Link} href="/dashboard/products/truth-cards" size="xs" variant="light" w="fit-content">
              {t('webTruthCards.nav')}
            </Button>
          )}
        </Stack>
      </Alert>
    );

  const groups = [...new Set(data.fields.map((f) => f.group))];
  const anyValue = data.fields.some((f) => f.value !== null);

  return (
    <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)' }}>
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <div style={{ maxWidth: 640 }}>
            <Group gap="xs">
              <Text fw={700}>{t('truthCards.title')}</Text>
              <Badge variant="light" color={data.status === 'needs_review' ? 'warning' : data.status === 'confirmed' ? 'success' : 'neutral'} tt="none">
                {t(STATUS_KEY[data.status])}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed">{t('truthCards.intro')}</Text>
            {data.visionReadAt && (
              <Text size="xs" c="dimmed" mt={2}>
                {t('truthCards.photosRead', { date: new Date(data.visionReadAt).toLocaleDateString(locale), model: data.visionModel || '' })}
              </Text>
            )}
          </div>
          {data.canConfirm && (
            <Button size="xs" variant="default" onClick={() => refreshFeed.mutate()} loading={refreshFeed.isPending}>
              {t('truthCards.action.refreshFeed')}
            </Button>
          )}
        </Group>
        {!anyValue && <Text size="sm" c="dimmed">{t('truthCards.emptyValues')}</Text>}
        {data.indexLine && (
          <div>
            <Text size="xs" c="dimmed">{t('truthCards.indexLine')}</Text>
            <Text size="xs" ff="monospace" style={{ wordBreak: 'break-word' }}>{data.indexLine}</Text>
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '0 32px' }}>
          {groups.map((g) => (
            <div key={g}>
              <Text size="xs" fw={700} tt="uppercase" c="dimmed" mt="sm">{groupLabel(t, g)}</Text>
              {data.fields
                .filter((f) => f.group === g)
                .map((f) => (
                  <FieldRow key={f.key} field={f} card={data} productId={productId} />
                ))}
            </div>
          ))}
        </div>
      </Stack>
    </Card>
  );
}
