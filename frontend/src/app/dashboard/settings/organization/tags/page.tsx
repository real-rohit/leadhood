'use client';

import { useEffect, useState } from 'react';
import { Button, Card, Group, Stack, TagsInput, Text, Title } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';
import { TAG_CATALOG_QUERY_KEY, useTagCatalog } from '@/components/tags/TagPicker';
import { QUICK_NOTES_QUERY_KEY, useQuickNotes } from '@/components/inbox/QuickNoteMenu';

const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function ListEditor({
  title,
  help,
  placeholder,
  saved,
  canEdit,
  onSave,
  saving,
}: {
  title: string;
  help: string;
  placeholder: string;
  saved: string[] | undefined;
  canEdit: boolean;
  onSave: (list: string[]) => void;
  saving: boolean;
}) {
  const [draft, setDraft] = useState<string[]>([]);
  const { t } = useT();
  useEffect(() => {
    if (saved) setDraft(saved);
  }, [saved]);
  const dirty = !!saved && !same(draft, saved);
  return (
    <Card withBorder radius="md" p="lg">
      <Text fw={600} mb={4}>
        {title}
      </Text>
      <Text size="sm" c="dimmed" mb="md">
        {help}
      </Text>
      <TagsInput
        placeholder={canEdit ? placeholder : undefined}
        value={draft}
        onChange={(list) => setDraft(list.map((l) => l.trim()).filter(Boolean))}
        acceptValueOnBlur={false}
        disabled={!canEdit}
        clearable={canEdit}
        maxDropdownHeight={0}
      />
      {canEdit && (
        <Group justify="flex-end" mt="md">
          <Button variant="default" disabled={!dirty} onClick={() => saved && setDraft(saved)}>
            {t('webSettings.tags.reset')}
          </Button>
          <Button disabled={!dirty} loading={saving} onClick={() => onSave(draft)}>
            {t('app.save')}
          </Button>
        </Group>
      )}
    </Card>
  );
}

export default function TagsSettingsPage() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const { canCreateTags } = usePermissions();
  const { data: catalog } = useTagCatalog();
  const { data: quickNotes } = useQuickNotes();

  const saveCatalog = useMutation({
    mutationFn: (labels: string[]) => api.put<string[]>('/inbox/labels/catalog', { labels }),
    onSuccess: (res) => {
      queryClient.setQueryData(TAG_CATALOG_QUERY_KEY, res);
      notifications.show({ title: t('webSettings.tags.listSaved'), message: t('webSettings.tags.nTags', { n: res.length }), color: 'success' });
    },
    onError: (err: Error) => notifications.show({ title: t('webSettings.tags.saveFailed'), message: err.message, color: 'danger' }),
  });

  const saveNotes = useMutation({
    mutationFn: (notes: string[]) => api.put<{ notes: string[] }>('/inbox/quick-notes', { notes }),
    onSuccess: (res) => {
      queryClient.setQueryData(QUICK_NOTES_QUERY_KEY, res.notes);
      notifications.show({ title: t('webSettings.tags.notesSaved'), message: t('webSettings.tags.nNotes', { n: res.notes.length }), color: 'success' });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webSettings.tags.notesSaveFailed'), message: err.message, color: 'danger' }),
  });

  return (
    <Stack gap="lg" maw={820}>
      <div>
        <Title order={3}>{t('webSettings.tags.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webSettings.tags.subtitle')}
        </Text>
      </div>
      <ListEditor
        title={t('webSettings.tags.listTitle')}
        help={t('webSettings.tags.listHelp')}
        placeholder={t('webSettings.tags.listPlaceholder')}
        saved={catalog}
        canEdit={canCreateTags}
        onSave={(list) => saveCatalog.mutate(list)}
        saving={saveCatalog.isPending}
      />
      <ListEditor
        title={t('webSettings.tags.notesTitle')}
        help={t('webSettings.tags.notesHelp')}
        placeholder={t('webSettings.tags.notesPlaceholder')}
        saved={quickNotes}
        canEdit={canCreateTags}
        onSave={(list) => saveNotes.mutate(list)}
        saving={saveNotes.isPending}
      />
    </Stack>
  );
}
