'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  FileButton,
  Group,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconLink, IconMovie, IconSparkles, IconTrash, IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  STUDIO_ASSET_PHOTO_MAX_MB,
  STUDIO_ASSET_PHOTO_MIMES,
  STUDIO_ASSET_VIDEO_MAX_MB,
  STUDIO_ASSET_VIDEO_MIMES,
  studioLibraryService,
  studioProjectAssetsKey,
  type StudioProjectAsset,
} from '@/services/video-studio-library.service';
import { cssVar } from '@/theme/tokens.generated';

/**
 * The person's own pictures and clips for one video (app screens, product shots, phone clips).
 * Uploaded at once (not part of the Brief's Save). When the script is written, Claude puts each
 * on the line it explains, zoomed into the part that matters, with a click on app screens.
 */
export function StudioOwnAssets({
  projectId,
  hasScript,
  locked,
  onChanged,
}: {
  projectId: string;
  hasScript: boolean;
  locked: boolean;
  onChanged: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const key = studioProjectAssetsKey(projectId);
  const { data } = useQuery({ queryKey: key, queryFn: () => studioLibraryService.listProjectAssets(projectId), retry: false });
  const assets = data?.assets ?? [];
  const max = data?.max ?? 10;
  const [progress, setProgress] = useState<number | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');

  const refresh = () => {
    qc.invalidateQueries({ queryKey: key });
    onChanged();
  };
  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const room = Math.max(0, max - assets.length);
      const list = files.slice(0, room);
      if (files.length > room) notifications.show({ color: 'warning', message: t('webStudioSkills.assets.tooMany', { max }) });
      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        const video = STUDIO_ASSET_VIDEO_MIMES.includes(file.type);
        if (!video && !STUDIO_ASSET_PHOTO_MIMES.includes(file.type)) throw new Error(t('webStudioSkills.assets.badType'));
        const limit = (video ? STUDIO_ASSET_VIDEO_MAX_MB : STUDIO_ASSET_PHOTO_MAX_MB) * 1024 * 1024;
        if (file.size > limit)
          throw new Error(t('webStudioSkills.assets.tooBig', { mb: video ? STUDIO_ASSET_VIDEO_MAX_MB : STUDIO_ASSET_PHOTO_MAX_MB }));
        await studioLibraryService.uploadProjectAsset(projectId, file, '', (f) => setProgress((i + f) / list.length));
      }
    },
    onSettled: () => setProgress(null),
    onSuccess: refresh,
    onError: fail,
  });
  const addLink = useMutation({
    mutationFn: () => studioLibraryService.addProjectAssetLink(projectId, link.trim(), ''),
    onSuccess: () => {
      setLink('');
      setLinkOpen(false);
      refresh();
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (k: string) => studioLibraryService.removeProjectAsset(projectId, k),
    onSuccess: refresh,
    onError: fail,
  });
  const place = useMutation({
    mutationFn: () => studioLibraryService.placeProjectAssets(projectId),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'success', message: t('webStudioSkills.assets.placed') });
    },
    onError: fail,
  });

  const busy = upload.isPending || addLink.isPending;
  const full = assets.length >= max;

  return (
    <Stack gap={8}>
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Text size="sm" fw={500}>{t('webStudioSkills.brief.assets')}</Text>
        <Text size="xs" c="dimmed">{t('webStudioSkills.assets.count', { n: assets.length, max })}</Text>
      </Group>
      <Text size="xs" c="dimmed">{t('webStudioSkills.brief.assetsHelp')}</Text>

      <Group gap="xs" wrap="wrap">
        <FileButton
          multiple
          onChange={(files) => files?.length && upload.mutate(files)}
          accept={[...STUDIO_ASSET_PHOTO_MIMES, ...STUDIO_ASSET_VIDEO_MIMES].join(',')}
        >
          {(props) => (
            <Button {...props} size="xs" variant="light" leftSection={<IconUpload size={14} />} disabled={locked || full || busy}>
              {t('webStudioSkills.assets.upload')}
            </Button>
          )}
        </FileButton>
        <Button
          size="xs"
          variant="subtle"
          leftSection={<IconLink size={14} />}
          disabled={locked || full || busy}
          onClick={() => setLinkOpen((v) => !v)}
        >
          {t('webStudioSkills.assets.fromLink')}
        </Button>
        {hasScript && assets.length > 0 && (
          <Tooltip label={t('webStudioSkills.assets.placeHelp')} multiline w={260}>
            <Button
              size="xs"
              variant="subtle"
              leftSection={<IconSparkles size={14} />}
              disabled={locked}
              loading={place.isPending}
              onClick={() => void askConfirm(t('webStudioSkills.assets.placeConfirm')).then((ok) => ok && place.mutate())}
            >
              {t('webStudioSkills.assets.place')}
            </Button>
          </Tooltip>
        )}
      </Group>

      {linkOpen && (
        <Group gap="xs" wrap="nowrap" align="flex-end">
          <TextInput
            flex={1}
            size="xs"
            aria-label={t('webStudioSkills.assets.linkLabel')}
            placeholder="https://…"
            value={link}
            onChange={(e) => setLink(e.currentTarget.value)}
          />
          <Button size="xs" loading={addLink.isPending} disabled={!/^https:\/\//i.test(link.trim())} onClick={() => addLink.mutate()}>
            {t('webStudioSkills.assets.add')}
          </Button>
        </Group>
      )}
      {progress !== null && <Progress value={Math.round(progress * 100)} size="sm" animated aria-label={t('webStudioSkills.assets.uploading')} />}

      {assets.length ? (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          {assets.map((a) => (
            <AssetRow
              key={a.key}
              asset={a}
              projectId={projectId}
              locked={locked}
              removing={remove.isPending && remove.variables === a.key}
              onRemove={() => void askConfirm(t('webStudioSkills.assets.removeConfirm'), { danger: true }).then((ok) => ok && remove.mutate(a.key))}
              onSaved={refresh}
            />
          ))}
        </SimpleGrid>
      ) : (
        <Text size="xs" c="dimmed">{t('webStudioSkills.brief.noAssets')}</Text>
      )}
    </Stack>
  );
}

function AssetRow({
  asset,
  projectId,
  locked,
  removing,
  onRemove,
  onSaved,
}: {
  asset: StudioProjectAsset;
  projectId: string;
  locked: boolean;
  removing: boolean;
  onRemove: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const [note, setNote] = useState(asset.note ?? '');
  useEffect(() => setNote(asset.note ?? ''), [asset.note]);
  const save = useMutation({
    mutationFn: () => studioLibraryService.setProjectAssetNote(projectId, asset.key, note.trim()),
    onSuccess: onSaved,
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const scenes = asset.scenes?.length ?? 0;
  const name = asset.fileName || asset.key.split('/').pop();
  return (
    <Paper withBorder radius="md" p={8} bg={cssVar.bg.card}>
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <Box
          w={64}
          h={64}
          style={{ flexShrink: 0, borderRadius: 8, overflow: 'hidden', background: cssVar.bg.disabled, display: 'grid', placeItems: 'center' }}
        >
          {asset.kind === 'image' && asset.url ? (
            <img src={asset.url} alt={note || name || ''} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <IconMovie size={22} aria-hidden />
          )}
        </Box>
        <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
          <Group gap={6} wrap="nowrap" justify="space-between">
            <Text size="xs" fw={500} lineClamp={1} title={name}>
              {name}
            </Text>
            <ActionIcon
              size={32}
              variant="subtle"
              color="danger"
              aria-label={t('webStudioSkills.brief.removeAsset')}
              disabled={locked}
              loading={removing}
              onClick={onRemove}
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
          {/* Wraps instead of cutting the note on a phone; Enter saves (one-line note). */}
          <Textarea
            size="xs"
            autosize
            minRows={1}
            maxRows={4}
            aria-label={t('webStudioSkills.assets.noteLabel')}
            placeholder={t('webStudioSkills.assets.notePlaceholder')}
            maxLength={300}
            value={note}
            disabled={locked}
            onChange={(e) => setNote(e.currentTarget.value.replace(/\n/g, ' '))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            onBlur={() => note.trim() !== (asset.note ?? '') && save.mutate()}
          />
          <Group gap={4}>
            <Badge size="xs" variant="light" color={scenes ? 'success' : 'neutral'} tt="none">
              {scenes === 1 ? t('webStudioSkills.assets.onScene') : scenes ? t('webStudioSkills.assets.onScenes', { n: scenes }) : t('webStudioSkills.assets.notPlaced')}
            </Badge>
            {asset.kind === 'video' && asset.durationSec ? (
              <Badge size="xs" variant="light" color="neutral" tt="none">
                {Math.round(asset.durationSec)} s
              </Badge>
            ) : null}
          </Group>
        </Stack>
      </Group>
    </Paper>
  );
}
