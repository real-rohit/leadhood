'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Button, Card, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { videoStudioService, type StudioDictionaryEntry } from '@/services/video-studio.service';

export const STUDIO_DICTIONARY_KEY = ['video-studio', 'dictionary'] as const;

interface Row {
  word: string;
  say: string;
  heard: string;
}

const toRow = (e: StudioDictionaryEntry): Row => ({ word: e.word, say: e.say ?? '', heard: (e.heard ?? []).join(', ') });

/** Rows → entries: empty words dropped, spellings split on commas. */
export function rowsToEntries(rows: Row[]): StudioDictionaryEntry[] {
  return rows
    .map((r) => ({
      word: r.word.trim(),
      ...(r.say.trim() ? { say: r.say.trim() } : {}),
      ...(r.heard.trim()
        ? { heard: r.heard.split(',').map((h) => h.trim()).filter(Boolean).slice(0, 12) }
        : {}),
    }))
    .filter((e) => e.word);
}

/**
 * FR-32 brand / pronunciation words (Studio settings, PRD v2): how brand and product names are
 * written in captions (`word`, with the wrong spellings to fix) and said by the AI voice (`say`).
 * Owner / admin edit; members see them.
 */
export function BrandWordsCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: STUDIO_DICTIONARY_KEY, queryFn: () => videoStudioService.getDictionary(), retry: false });
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    if (q.data) setRows(q.data.entries.map(toRow));
  }, [q.data]);
  const canEdit = q.data?.canEdit === true;

  const save = useMutation({
    mutationFn: () => videoStudioService.saveDictionary(rowsToEntries(rows)),
    onSuccess: (view) => {
      queryClient.setQueryData(STUDIO_DICTIONARY_KEY, view);
      notifications.show({ color: 'success', message: t('webStudioTrust.dict.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Card withBorder radius="md" p="md" data-testid="studio-brand-words">
      <Stack gap="sm">
        <Stack gap={2}>
          <Title order={5}>{t('webStudioTrust.dict.title')}</Title>
          <Text size="sm" c="dimmed">{t('webStudioTrust.dict.help')}</Text>
        </Stack>
        {q.isLoading && <Loader size="sm" />}
        {!q.isLoading && !rows.length && <Text size="sm" c="dimmed">{t('webStudioTrust.dict.empty')}</Text>}
        {rows.map((r, i) => (
          <Group key={i} gap="xs" align="flex-end" wrap="wrap">
            <TextInput size="xs" label={t('webStudioTrust.dict.word')} value={r.word} maxLength={60} disabled={!canEdit} onChange={(e) => set(i, { word: e.currentTarget.value })} />
            <TextInput size="xs" label={t('webStudioTrust.dict.say')} value={r.say} maxLength={120} disabled={!canEdit} onChange={(e) => set(i, { say: e.currentTarget.value })} />
            <TextInput
              size="xs"
              style={{ flex: 1, minWidth: 180 }}
              label={t('webStudioTrust.dict.heard')}
              value={r.heard}
              disabled={!canEdit}
              onChange={(e) => set(i, { heard: e.currentTarget.value })}
            />
            {canEdit && (
              <ActionIcon variant="subtle" color="danger" aria-label={t('webStudioTrust.dict.remove')} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                <IconTrash size={16} />
              </ActionIcon>
            )}
          </Group>
        ))}
        {!!q.data?.platformEntries.length && (
          <Text size="xs" c="dimmed">{t('webStudioTrust.dict.platform', { n: q.data.platformEntries.length })}</Text>
        )}
        {canEdit ? (
          <Group gap="xs">
            <Button size="xs" variant="default" leftSection={<IconPlus size={14} />} onClick={() => setRows((rs) => [...rs, { word: '', say: '', heard: '' }])}>
              {t('webStudioTrust.dict.add')}
            </Button>
            <Button size="xs" loading={save.isPending} onClick={() => save.mutate()}>
              {t('webStudioTrust.dict.save')}
            </Button>
          </Group>
        ) : (
          q.data && <Text size="xs" c="dimmed">{t('webStudioTrust.dict.onlyAdmin')}</Text>
        )}
      </Stack>
    </Card>
  );
}
