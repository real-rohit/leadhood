'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  BlogService,
  type AuthorInput,
  type BlogAuthor,
} from '@/services/blog.service';
import type { PhotoOption } from './PostEditor';

/**
 * G10.3: the people who write the blog. Google trusts advice more when it can see who gave it
 * (name, role, experience, photo), so each post can show its author's box.
 */
export function AuthorsModal({
  opened,
  onClose,
  photos,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  photos: PhotoOption[];
  onCreated?: (author: BlogAuthor) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: authors = [] } = useQuery({
    queryKey: ['blog-authors'],
    queryFn: () => BlogService.authors(),
    enabled: opened,
  });
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<AuthorInput>({});
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['blog-authors'] });
  const onError = (err: Error) =>
    notifications.show({ color: 'red', message: err.message });
  const save = useMutation({
    mutationFn: () =>
      editing === 'new'
        ? BlogService.createAuthor(form)
        : BlogService.updateAuthor(editing!, form),
    onSuccess: (a) => {
      void refresh();
      if (editing === 'new') onCreated?.(a);
      setEditing(null);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => BlogService.removeAuthor(id),
    onSuccess: () => void refresh(),
    onError,
  });
  const open = (a: BlogAuthor | null) => {
    setEditing(a ? a.id : 'new');
    setForm(
      a
        ? {
            name: a.name,
            jobTitle: a.jobTitle,
            bio: a.bio,
            photoMaterialId: a.photoMaterialId,
          }
        : { name: '' },
    );
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('webBlogEditor.authors')}
      size="lg"
    >
      <Text size="xs" c="dimmed" mb="sm">
        {t('webBlogEditor.authorsHelp')}
      </Text>
      {editing ? (
        <Stack gap="sm">
          <TextInput
            label={t('webBlogEditor.authorName')}
            required
            maxLength={120}
            value={form.name ?? ''}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setForm((f) => ({ ...f, name: value }));
            }}
            data-autofocus
          />
          <TextInput
            label={t('webBlogEditor.authorRole')}
            description={t('webBlogEditor.authorRoleHelp')}
            maxLength={120}
            value={form.jobTitle ?? ''}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setForm((f) => ({ ...f, jobTitle: value }));
            }}
          />
          <Textarea
            label={t('webBlogEditor.authorBio')}
            description={t('webBlogEditor.authorBioHelp')}
            autosize
            minRows={2}
            maxLength={600}
            value={form.bio ?? ''}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setForm((f) => ({ ...f, bio: value }));
            }}
          />
          <Select
            label={t('webBlogEditor.authorPhoto')}
            placeholder={
              photos.length ? t('webBlog.photoPick') : t('webBlog.photoNone')
            }
            data={photos.map((p) => ({ value: p.value, label: p.label }))}
            value={form.photoMaterialId ?? null}
            onChange={(v) => setForm((f) => ({ ...f, photoMaterialId: v }))}
            searchable
            clearable
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setEditing(null)}>
              {t('webBlogEditor.cancel')}
            </Button>
            <Button
              loading={save.isPending}
              disabled={!form.name?.trim()}
              onClick={() => save.mutate()}
            >
              {t('webBlogEditor.authorSave')}
            </Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="xs">
          {authors.map((a) => (
            <Group key={a.id} justify="space-between" wrap="nowrap">
              <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
                <Avatar src={a.photoUrl} alt={a.name} radius="xl">
                  {a.name.slice(0, 1)}
                </Avatar>
                <div style={{ minWidth: 0 }}>
                  <Text size="sm" fw={600} truncate>
                    {a.name}
                  </Text>
                  <Text size="xs" c="dimmed" truncate>
                    {[
                      a.jobTitle,
                      t('webBlogEditor.authorPosts', { n: a.posts }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </div>
              </Group>
              <Group gap={4} wrap="nowrap">
                <Button
                  size="compact-xs"
                  variant="subtle"
                  leftSection={<IconPencil size={12} />}
                  onClick={() => open(a)}
                >
                  {t('webBlogEditor.edit')}
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  leftSection={<IconTrash size={12} />}
                  onClick={async () => {
                    if (
                      await askConfirm(t('webBlogEditor.authorDeleteConfirm', { name: a.name }), { danger: true })
                    )
                      remove.mutate(a.id);
                  }}
                >
                  {t('webBlogEditor.delete')}
                </Button>
              </Group>
            </Group>
          ))}
          {!authors.length ? (
            <Text size="sm">{t('webBlogEditor.authorsNone')}</Text>
          ) : null}
          <Group justify="flex-end">
            <Button
              size="xs"
              leftSection={<IconPlus size={14} />}
              onClick={() => open(null)}
            >
              {t('webBlogEditor.authorAdd')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
