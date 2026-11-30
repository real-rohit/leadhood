'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Drawer,
  FileButton,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  Progress,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconDots,
  IconEye,
  IconLink,
  IconPencil,
  IconPhoto,
  IconScan,
  IconTrash,
  IconUpload,
  IconVideo,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import {
  STUDIO_REFERENCES_KEY,
  STUDIO_REFERENCE_PHOTO_MIMES,
  STUDIO_REFERENCE_VIDEO_MIMES,
  STUDIO_UPLOAD_BODY_MB,
  studioLibraryService,
  studioReferenceIsPhoto,
  type StudioReference,
} from '@/services/video-studio-library.service';
import { cssVar } from '@/theme/tokens.generated';
import { StyleProfileCard } from './StyleProfileCard';

const WORKING = ['queued', 'analyzing'];
const statusColor: Record<string, string> = {
  uploaded: 'neutral',
  queued: 'info',
  analyzing: 'info',
  ready: 'success',
  failed: 'danger',
};
const titleOf = (fileName: string) => fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 120);

function ReferenceCard({
  reference,
  onAnalyze,
  analyzing,
  onOpen,
  onRename,
  onDelete,
}: {
  reference: StudioReference;
  onAnalyze: () => void;
  analyzing: boolean;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { t } = useT();
  const photo = studioReferenceIsPhoto(reference);
  const working = WORKING.includes(reference.status);
  return (
    <Paper withBorder radius="md" p="md" h="100%">
      <Stack gap="sm" h="100%" justify="space-between">
        <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
            <ThemeIcon variant="light" radius="md" size={40}>
              {photo ? <IconPhoto size={20} /> : <IconVideo size={20} />}
            </ThemeIcon>
            <Box style={{ minWidth: 0 }}>
              <Text fw={600} size="sm" lineClamp={2}>{reference.title}</Text>
              <Group gap={6} mt={2}>
                <Badge size="xs" variant="light" color={statusColor[reference.status] ?? 'neutral'}>
                  {t(`webStudioSkills.refs.status.${reference.status}` as AppKey)}
                </Badge>
                {!photo && reference.durationSec != null && (
                  <Text size="xs" c="dimmed">{t('webStudio.unit.seconds', { n: Math.round(reference.durationSec) })}</Text>
                )}
              </Group>
            </Box>
          </Group>
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon variant="subtle" color="neutral" aria-label={t('webStudioSkills.skills.more', { name: reference.title })}>
                <IconDots size={16} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconPencil size={14} />} onClick={onRename}>{t('webStudioSkills.refs.rename')}</Menu.Item>
              <Menu.Item color="danger" leftSection={<IconTrash size={14} />} onClick={onDelete}>{t('webStudioSkills.skills.delete')}</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>

        {working && (
          <Stack gap={4}>
            <Progress value={100} animated striped size="sm" aria-label={t('webStudioSkills.refs.status.analyzing')} />
            <Text size="xs" c="dimmed">{t('webStudioSkills.refs.workingHelp')}</Text>
          </Stack>
        )}
        {reference.status === 'failed' && reference.error && (
          <Text size="xs" c="danger" lineClamp={3}>{reference.error}</Text>
        )}
        {reference.status === 'ready' && reference.profile && (
          <Text size="xs" c="dimmed" lineClamp={2}>
            {[
              reference.profile.hook.type,
              t(`webStudioSkills.profile.pace.${reference.profile.pacing.label}` as AppKey),
              reference.profile.structure.length ? t('webStudioSkills.refs.beats', { n: reference.profile.structure.length }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}

        {reference.status === 'ready' ? (
          <Button variant="light" size="xs" leftSection={<IconEye size={14} />} onClick={onOpen}>
            {t('webStudioSkills.refs.viewStyle')}
          </Button>
        ) : working ? null : (
          <Button
            variant={reference.status === 'failed' ? 'default' : 'filled'}
            size="xs"
            leftSection={<IconScan size={14} />}
            loading={analyzing}
            onClick={onAnalyze}
          >
            {reference.status === 'failed' ? t('webStudioSkills.refs.analyzeAgain') : t('webStudioSkills.refs.analyze')}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}

/** One reference's style: the file (video / photo) and its profile card. */
function ReferenceDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 48em)');
  const { data, isLoading } = useQuery({
    queryKey: ['video-studio', 'reference', id],
    queryFn: () => studioLibraryService.getReference(id!),
    enabled: !!id,
    retry: false,
  });
  return (
    <Drawer
      opened={!!id}
      onClose={onClose}
      position={phone ? 'bottom' : 'right'}
      size={phone ? '92%' : 560}
      title={<Text fw={700} lineClamp={1}>{data?.title ?? t('webStudioSkills.refs.styleTitle')}</Text>}
      styles={{ content: phone ? { borderTopLeftRadius: 16, borderTopRightRadius: 16 } : undefined }}
    >
      {isLoading || !data ? (
        <Group justify="center" p="xl"><Loader size="sm" /></Group>
      ) : (
        <Stack gap="md">
          {data.url &&
            (studioReferenceIsPhoto(data) ? (
              <img src={data.url} alt={data.title} style={{ width: '100%', maxHeight: 320, objectFit: 'contain', borderRadius: 8, background: cssVar.bg.subtle }} />
            ) : (
              <video src={data.url} controls playsInline style={{ width: '100%', maxHeight: 360, borderRadius: 8, background: cssVar.bg.inverse }} />
            ))}
          {data.profile ? <StyleProfileCard profile={data.profile} /> : <Text size="sm" c="dimmed">{t('webStudioSkills.refs.noProfile')}</Text>}
        </Stack>
      )}
    </Drawer>
  );
}

/**
 * Studio → References: videos or photos whose style the AI copies (never their people, logos or
 * words). Upload a file or paste a direct link, Analyse, then read the style profile.
 */
export function ReferencesPanel() {
  const { t } = useT();
  const qc = useQueryClient();
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [viewing, setViewing] = useState<string | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: STUDIO_REFERENCES_KEY,
    queryFn: () => studioLibraryService.listReferences(),
    retry: false,
    // Live status while an analysis runs.
    refetchInterval: (q) => (q.state.data?.references.some((r) => WORKING.includes(r.status)) ? 4000 : false),
  });
  const refs = data?.references ?? [];
  const limits = data?.limits;
  const full = !!limits && refs.length >= limits.maxReferences;
  const refresh = () => qc.invalidateQueries({ queryKey: STUDIO_REFERENCES_KEY });

  const analyze = useMutation({
    mutationFn: (id: string) => studioLibraryService.analyzeReference(id),
    onSuccess: () => void refresh(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const upload = useMutation({
    mutationFn: (file: File) => studioLibraryService.uploadReference(file, titleOf(file.name), setUploadPct),
    onSuccess: (r) => {
      setUploadPct(null);
      void refresh();
      analyze.mutate(r.id);
    },
    onError: (e: Error) => {
      setUploadPct(null);
      notifications.show({ color: 'danger', title: t('webStudioSkills.refs.uploadFailed'), message: e.message });
    },
  });
  const addLink = useMutation({
    mutationFn: () => studioLibraryService.addReferenceLink(link.trim(), linkTitle.trim() || titleOf(link.trim().split('/').pop() || 'Reference')),
    onSuccess: (r) => {
      setLinkOpen(false);
      setLink('');
      setLinkTitle('');
      void refresh();
      analyze.mutate(r.id);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; title: string }) => studioLibraryService.renameReference(v.id, v.title),
    onSuccess: () => void refresh(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => studioLibraryService.deleteReference(id),
    onSuccess: () => void refresh(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const pickFile = (file: File | null) => {
    if (!file) return;
    const isVideo = STUDIO_REFERENCE_VIDEO_MIMES.includes(file.type) || /\.(mp4|mov|webm)$/i.test(file.name);
    const isPhoto = STUDIO_REFERENCE_PHOTO_MIMES.includes(file.type);
    if (!isVideo && !isPhoto) {
      notifications.show({ color: 'danger', message: t('webStudioSkills.refs.badType') });
      return;
    }
    const maxMb = Math.min(limits?.maxReferenceMb ?? STUDIO_UPLOAD_BODY_MB, STUDIO_UPLOAD_BODY_MB);
    if (file.size > maxMb * 1024 * 1024) {
      notifications.show({ color: 'danger', message: t('webStudioSkills.refs.tooBig', { mb: maxMb }) });
      return;
    }
    setUploadPct(0);
    upload.mutate(file);
  };

  const httpsOk = /^https:\/\/\S+$/i.test(link.trim());

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <Box maw={620}>
          <Title order={4}>{t('webStudioSkills.refs.title')}</Title>
          <Text size="sm" c="dimmed">{t('webStudioSkills.refs.subtitle')}</Text>
        </Box>
        <Group gap="xs" wrap="wrap">
          <FileButton onChange={pickFile} accept={[...STUDIO_REFERENCE_VIDEO_MIMES, ...STUDIO_REFERENCE_PHOTO_MIMES].join(',')}>
            {(props) => (
              <Button {...props} leftSection={<IconUpload size={16} />} loading={upload.isPending} disabled={full}>
                {t('webStudioSkills.refs.upload')}
              </Button>
            )}
          </FileButton>
          <Button variant="default" leftSection={<IconLink size={16} />} disabled={full} onClick={() => setLinkOpen(true)}>
            {t('webStudioSkills.refs.link')}
          </Button>
        </Group>
      </Group>

      {limits && (
        <Text size="xs" c={full ? 'danger' : 'dimmed'}>
          {full
            ? t('webStudioSkills.refs.full', { max: limits.maxReferences })
            : t('webStudioSkills.refs.count', {
                n: refs.length,
                max: limits.maxReferences,
                mb: limits.maxReferenceMb,
                s: limits.maxReferenceSeconds,
              })}
        </Text>
      )}
      {uploadPct !== null && (
        <Stack gap={4}>
          <Text size="sm">{t('webStudioSkills.refs.uploading', { pct: Math.round(uploadPct * 100) })}</Text>
          <Progress value={uploadPct * 100} size="sm" aria-label={t('webStudioSkills.refs.upload')} />
        </Stack>
      )}

      {isError ? (
        <Alert color="danger" title={t('webStudio.error.loadTitle')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{(error as Error)?.message}</Text>
            <Button size="xs" variant="light" onClick={() => refetch()}>{t('webStudio.action.retry')}</Button>
          </Stack>
        </Alert>
      ) : isLoading ? (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          {[0, 1].map((i) => <Skeleton key={i} h={140} radius="md" />)}
        </SimpleGrid>
      ) : refs.length ? (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
          {refs.map((r) => (
            <ReferenceCard
              key={r.id}
              reference={r}
              analyzing={analyze.isPending && analyze.variables === r.id}
              onAnalyze={() => analyze.mutate(r.id)}
              onOpen={() => setViewing(r.id)}
              onRename={() => {
                const title = window.prompt(t('webStudioSkills.refs.renamePrompt'), r.title)?.trim();
                if (title && title !== r.title) rename.mutate({ id: r.id, title });
              }}
              onDelete={() => {
                void askConfirm(t('webStudioSkills.refs.deleteConfirm', { name: r.title }), { danger: true }).then((ok) => ok && remove.mutate(r.id));
              }}
            />
          ))}
        </SimpleGrid>
      ) : (
        <Paper withBorder radius="md" p="xl" bg={cssVar.bg.subtle} style={{ borderStyle: 'dashed' }}>
          <Stack gap={6} align="center" ta="center">
            <IconVideo size={30} color={cssVar.text.muted} />
            <Text fw={600}>{t('webStudioSkills.refs.emptyTitle')}</Text>
            <Text size="sm" c="dimmed" maw={480}>{t('webStudioSkills.refs.emptyBody')}</Text>
          </Stack>
        </Paper>
      )}

      <Text size="xs" c="dimmed">{t('webStudioSkills.profile.neverCopy')}</Text>

      <Modal opened={linkOpen} onClose={() => !addLink.isPending && setLinkOpen(false)} title={<Text fw={700}>{t('webStudioSkills.refs.link')}</Text>}>
        <Stack gap="md">
          <TextInput
            label={t('webStudioSkills.refs.linkUrl')}
            description={t('webStudioSkills.refs.linkHelp')}
            placeholder="https://"
            value={link}
            onChange={(e) => setLink(e.currentTarget.value)}
            error={link.trim() && !httpsOk ? t('webStudioSkills.refs.linkBad') : undefined}
            data-autofocus
          />
          <TextInput
            label={t('webStudioSkills.refs.linkTitle')}
            value={linkTitle}
            maxLength={120}
            onChange={(e) => setLinkTitle(e.currentTarget.value)}
          />
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setLinkOpen(false)} disabled={addLink.isPending}>{t('webStudio.action.cancel')}</Button>
            <Button loading={addLink.isPending} disabled={!httpsOk} onClick={() => addLink.mutate()}>{t('webStudioSkills.refs.linkAdd')}</Button>
          </Group>
        </Stack>
      </Modal>

      <ReferenceDrawer id={viewing} onClose={() => setViewing(null)} />
    </Stack>
  );
}
