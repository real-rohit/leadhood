'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Card, Group, Stack, TagsInput, Text, Textarea } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type VarietyProfileResponse = {
  varietyName: string;
  lots: number;
  profile: {
    description: string;
    tags: string[];
    source: 'ai' | 'edited';
  } | null;
};

/**
 * product-discovery #6: how this stone looks / where it suits + search tags. One profile per variety
 * (e.g. "Statuario"), shared by all its lots; written by AI from a photo, editable by the owner.
 * The AI uses it to describe stones and to find them from words like "white with gold veins".
 */
export function VarietyProfileCard({ productId, canEdit }: { productId: string; canEdit: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const queryKey = ['product-variety-profile', productId];
  const { data, isLoading } = useQuery<VarietyProfileResponse>({
    queryKey,
    queryFn: () => api.get<VarietyProfileResponse>(`/products/${productId}/variety-profile`),
  });

  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);

  useEffect(() => {
    setDescription(data?.profile?.description || '');
    setTags(data?.profile?.tags || []);
  }, [data]);

  const onDone = (message: string) => (res: unknown) => {
    queryClient.setQueryData(queryKey, res);
    setEditing(false);
    notifications.show({ color: 'primary', message });
  };
  const onError = (err: any) =>
    notifications.show({
      color: 'danger',
      title: t('app.notSaved'),
      message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
    });

  const save = useMutation({
    mutationFn: () => api.put(`/products/${productId}/variety-profile`, { description, tags }),
    onSuccess: onDone(t('webMore.productParts.savedAllLots')),
    onError,
  });
  const regenerate = useMutation({
    mutationFn: () => api.post(`/products/${productId}/variety-profile/regenerate`, {}),
    onSuccess: onDone(t('webMore.productParts.rewrittenFromPhoto')),
    onError,
  });

  const profile = data?.profile;
  const lotsLabel = data && data.lots > 1 ? ` · ${t('webMore.productParts.sharedByNLots', { n: data.lots })}` : '';

  return (
    <Card padding="lg" radius="md" mt="lg" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)' }}>
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <div>
            <Text size="sm" fw={700} c="primary">
              {t('webMore.productParts.lookTags').toUpperCase()}
              {data?.varietyName ? ` — ${data.varietyName.toUpperCase()}` : ''}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webMore.productParts.lookTagsHelp')}
              {lotsLabel}
            </Text>
          </div>
          {profile && (
            <Badge variant="light" color={profile.source === 'edited' ? 'primary' : 'primary'}>
              {profile.source === 'edited' ? t('webMore.productParts.hEdited') : t('webMore.productParts.aiWritten')}
            </Badge>
          )}
        </Group>

        {editing ? (
          <>
            <Textarea
              label={t('webMore.products.description')}
              description={t('webMore.productParts.lookDescHelp')}
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
              maxLength={400}
              autosize
              minRows={2}
            />
            <TagsInput
              label={t('webMore.productParts.tags')}
              description={t('webMore.productParts.tagsHelp')}
              value={tags}
              onChange={setTags}
              maxTags={15}
              splitChars={[',']}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(false)}>
                {t('app.cancel')}
              </Button>
              <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!description.trim()}>
                {t('webMore.productParts.saveAllLots')}
              </Button>
            </Group>
          </>
        ) : isLoading ? (
          <Text size="sm" c="dimmed">{t('app.loading')}</Text>
        ) : profile ? (
          <>
            <Text>{profile.description}</Text>
            <Group gap={6}>
              {profile.tags.map((tag) => (
                <Badge key={tag} variant="outline" color="neutral" tt="none">
                  {tag}
                </Badge>
              ))}
            </Group>
          </>
        ) : (
          <Text size="sm" c="dimmed">
            {t('webMore.productParts.notWrittenYet')}
          </Text>
        )}

        {canEdit && !editing && (
          <Group gap="xs">
            {profile && (
              <Button size="xs" variant="light" onClick={() => setEditing(true)}>
                {t('app.edit')}
              </Button>
            )}
            <Button size="xs" variant="subtle" onClick={() => regenerate.mutate()} loading={regenerate.isPending}>
              {profile ? t('webMore.productParts.rewriteFromPhoto') : t('webMore.productParts.writeNow')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
