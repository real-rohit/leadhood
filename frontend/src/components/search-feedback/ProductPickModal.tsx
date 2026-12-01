'use client';

import React, { useEffect, useState } from 'react';
import { Avatar, Button, Group, Loader, Modal, ScrollArea, Stack, Text, Textarea, TextInput, UnstyledButton } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { SEARCH_FEEDBACK_QUERY_KEY, SearchFeedbackApi, type PickProduct, type ShownLot } from '@/services/search-feedback.service';

const P = 'webSearchFeedback';

function Row({ p, selected, onPick }: { p: { id: string; name: string; photo: string | null; sub?: string | null }; selected: boolean; onPick: () => void }) {
  return (
    <UnstyledButton
      onClick={onPick}
      aria-pressed={selected}
      style={{
        display: 'block',
        width: '100%',
        padding: '6px 8px',
        borderRadius: 8,
        border: `1px solid ${selected ? 'var(--color-action-primary)' : 'var(--color-border-default)'}`,
        background: selected ? 'var(--color-bg-subtle)' : 'transparent',
      }}
    >
      <Group gap="sm" wrap="nowrap">
        <Avatar src={p.photo || undefined} radius="sm" size={40}>
          {p.name.slice(0, 1)}
        </Avatar>
        <div style={{ minWidth: 0 }}>
          <Text size="sm" fw={500} truncate>
            {p.name}
          </Text>
          {p.sub ? (
            <Text size="xs" c="dimmed" truncate>
              {p.sub}
            </Text>
          ) : null}
        </div>
      </Group>
    </UnstyledButton>
  );
}

/**
 * "Wrong, it is this one": search the catalog by name (with photos) and pick the right lot. Also
 * used to add a note to any verdict (`pickRequired` false).
 */
export function ProductPickModal({
  opened,
  onClose,
  shown,
  pickRequired,
  title,
  saving,
  onSave,
}: {
  opened: boolean;
  onClose: () => void;
  shown: ShownLot[];
  pickRequired: boolean;
  title: string;
  saving: boolean;
  onSave: (productId: string | null, note: string) => void;
}) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => {
    if (!opened) {
      setQ('');
      setPicked(null);
      setNote('');
    }
  }, [opened]);
  const list = useQuery({
    queryKey: [...SEARCH_FEEDBACK_QUERY_KEY, 'pick', term],
    queryFn: () => SearchFeedbackApi.products(term),
    enabled: opened && pickRequired,
    staleTime: 60_000,
  });
  const sub = (p: PickProduct) => [p.category, p.price != null ? `${p.price}${p.unit ? ` / ${p.unit}` : ''}` : null].filter(Boolean).join(' · ');
  return (
    <Modal opened={opened} onClose={onClose} title={title} size="md">
      <Stack gap="sm">
        {pickRequired && (
          <>
            <TextInput
              leftSection={<IconSearch size={14} />}
              placeholder={t(`${P}.pick.search`)}
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
              data-autofocus
            />
            <ScrollArea.Autosize mah={360} type="auto">
              <Stack gap={6}>
                {list.isLoading ? (
                  <Group justify="center" py="md">
                    <Loader size="sm" />
                  </Group>
                ) : list.isError ? (
                  <Text size="sm" c="danger">
                    {t(`${P}.pick.error`)}
                  </Text>
                ) : (list.data ?? []).filter((p) => !shown.some((s) => s.productId === p.id)).length === 0 ? (
                  <Text size="sm" c="dimmed">
                    {t(`${P}.pick.empty`)}
                  </Text>
                ) : (
                  (list.data ?? [])
                    .filter((p) => !shown.some((s) => s.productId === p.id))
                    .map((p) => <Row key={p.id} p={{ ...p, sub: sub(p) }} selected={picked === p.id} onPick={() => setPicked(p.id)} />)
                )}
              </Stack>
            </ScrollArea.Autosize>
          </>
        )}
        <Textarea
          label={t(`${P}.note.label`)}
          placeholder={t(`${P}.note.placeholder`)}
          autosize
          minRows={2}
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
        <Group justify="flex-end" gap="xs">
          <Button variant="subtle" color="neutral" onClick={onClose}>
            {t(`${P}.cancel`)}
          </Button>
          <Button loading={saving} disabled={pickRequired && !picked} onClick={() => onSave(picked, note.trim())}>
            {t(`${P}.save`)}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
