'use client';

import React, { useState } from 'react';
import { ActionIcon, Box, Button, FileButton, Group, Image, Popover, Select, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconPhotoPlus, IconTrash, IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { PHOTO_TYPES } from '../blog-image';
import type { PhotoOption } from '../PostEditor';
import classes from '../post-editor.module.css';

/** G11.1: the cover photo at the top of the canvas — add, change or remove it in place. */
export function CoverField({
  cover,
  alt,
  photos,
  onPick,
  onUpload,
  uploading,
  opened,
  onOpenedChange,
}: {
  cover: PhotoOption | undefined;
  alt: string;
  photos: PhotoOption[];
  onPick: (id: string | null) => void;
  onUpload: (file: File) => void;
  uploading: boolean;
  opened: boolean;
  onOpenedChange: (o: boolean) => void;
}) {
  const { t } = useT();
  const [broken, setBroken] = useState(false);
  const chooser = (
    <Stack gap="xs" w={280}>
      <FileButton accept={PHOTO_TYPES.join(',')} onChange={(file) => file && (onUpload(file), onOpenedChange(false))}>
        {(props) => (
          <Button {...props} size="xs" variant="light" leftSection={<IconUpload size={14} />} loading={uploading} fullWidth>
            {t('webBlogPhoto.uploadCover')}
          </Button>
        )}
      </FileButton>
      <Select
        size="xs"
        label={t('webBlog.photoFromLibrary')}
        placeholder={photos.length ? t('webBlog.photoPick') : t('webBlog.photoNone')}
        data={photos.map((p) => ({ value: p.value, label: p.label }))}
        value={cover?.value ?? null}
        onChange={(id) => {
          onPick(id);
          onOpenedChange(false);
        }}
        searchable
        comboboxProps={{ withinPortal: false }}
      />
    </Stack>
  );
  return (
    <Popover opened={opened} onChange={onOpenedChange} position="bottom" withArrow shadow="md" trapFocus>
      <Popover.Target>
        {cover ? (
          <Box className={classes.cover}>
            <Image src={cover.url} alt={alt || cover.label} h={260} fit="cover" radius="md" onError={() => setBroken(true)} onLoad={() => setBroken(false)} />
            <Group gap={6} className={classes.coverActions}>
              <Button size="xs" variant="white" onClick={() => onOpenedChange(!opened)}>
                {t('webBlogCanvas.coverChange')}
              </Button>
              <Tooltip label={t('webBlogCanvas.coverRemove')}>
                <ActionIcon variant="white" color="red" aria-label={t('webBlogCanvas.coverRemove')} onClick={() => onPick(null)}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
            {broken ? (
              <Text size="xs" c="red" mt={4}>
                {t('webBlogPhoto.coverBroken')}
              </Text>
            ) : null}
          </Box>
        ) : (
          <UnstyledButton className={classes.coverEmpty} onClick={() => onOpenedChange(!opened)}>
            <Group gap={8} justify="center">
              <IconPhotoPlus size={18} />
              <Text size="sm">{t('webBlogCanvas.coverAdd')}</Text>
            </Group>
          </UnstyledButton>
        )}
      </Popover.Target>
      <Popover.Dropdown>{chooser}</Popover.Dropdown>
    </Popover>
  );
}
