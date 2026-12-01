'use client';

import { useState } from 'react';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMicrophone, IconPencil, IconPlus, IconStar, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  videoStudioService,
  type StudioConfig,
  type StudioMemberVoice,
  type StudioVoiceStatus,
} from '@/services/video-studio.service';
import {
  STUDIO_MAX_VOICES_PER_MEMBER,
  STUDIO_VOICES_KEY,
  countedVoices,
  myVoicesInOrder,
  sampleSecondsRange,
} from './voice.util';
import { VoiceSampler } from './VoiceSampler';

const STATUS_COLOR: Record<StudioVoiceStatus, string> = {
  sample_uploaded: 'info',
  cloning: 'warning',
  ready: 'success',
  failed: 'danger',
  deleted: 'neutral',
};

/** One voice: name, default / status badges, details and its actions (wraps on a phone). */
function VoiceCard({
  voice,
  showMember,
  canManage,
  when,
  onRename,
  onDefault,
  onDelete,
  settingDefault,
}: {
  voice: StudioMemberVoice;
  showMember: boolean;
  canManage: boolean;
  when: (iso: string | null | undefined) => string;
  onRename: () => void;
  onDefault: () => void;
  onDelete: () => void;
  settingDefault: boolean;
}) {
  const { t } = useT();
  const making = voice.status === 'cloning' || voice.status === 'sample_uploaded';
  return (
    <Card withBorder radius="md" p="sm">
      <Stack gap={6}>
        <Group gap={6} wrap="wrap">
          <IconMicrophone size={16} />
          <Text fw={600} style={{ wordBreak: 'break-word' }}>{voice.name}</Text>
          {voice.isDefault && (
            <Badge color="primary" variant="filled" size="sm">{t('webStudioVoice.list.default')}</Badge>
          )}
          <Badge color={STATUS_COLOR[voice.status] ?? 'neutral'} variant="light" size="sm">
            {t(`webStudioVoice.status.${voice.status}`)}
          </Badge>
          {voice.dryRun && <Badge color="warning" variant="outline" size="sm">{t('webStudio.dryRun.badge')}</Badge>}
        </Group>
        {showMember && (
          <Text size="xs" c="dimmed">{voice.userName || t('webStudioVoice.team.unknown')}</Text>
        )}
        <Text size="xs" c="dimmed">
          {t('webStudioVoice.my.meta', { n: Math.round(Number(voice.sampleSeconds) || 0), when: when(voice.createdAt) })}
          {voice.consentAt ? ` · ${t('webStudioVoice.my.consentAt', { when: when(voice.consentAt) })}` : ''}
        </Text>
        {making && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm" c="dimmed">{t('webStudioVoice.my.cloningBody')}</Text>
          </Group>
        )}
        {voice.status === 'failed' && <Alert color="danger" p="xs">{voice.error || t('webStudioVoice.my.failedBody')}</Alert>}
        {canManage && (
          <Group gap={4} wrap="wrap">
            {voice.status === 'ready' && !voice.isDefault && (
              <Button size="compact-sm" variant="light" leftSection={<IconStar size={14} />} loading={settingDefault} onClick={onDefault}>
                {t('webStudioVoice.list.setDefault')}
              </Button>
            )}
            <Button size="compact-sm" variant="subtle" leftSection={<IconPencil size={14} />} onClick={onRename}>
              {t('webStudioVoice.list.rename')}
            </Button>
            <Button size="compact-sm" variant="subtle" color="danger" leftSection={<IconTrash size={14} />} onClick={onDelete}>
              {t('webStudioVoice.my.delete')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}

/**
 * Studio → My voices: the member's cloned voices (several, one default), "Add another voice" with
 * the voice sampler, rename, set as default and delete. Owner and admin also see every member's
 * voices and can manage them. No AI or MCP tool records a voice: it needs this device's mic and the
 * member's own consent.
 */
export function MyVoicePanel({ config }: { config: StudioConfig }) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.userProfile);
  const range = sampleSecondsRange(
    config.settings.faceless?.voiceSampleMinSeconds,
    config.settings.faceless?.voiceSampleMaxSeconds,
  );
  const [sampling, setSampling] = useState(false);
  const [toDelete, setToDelete] = useState<StudioMemberVoice | null>(null);
  const [toRename, setToRename] = useState<StudioMemberVoice | null>(null);
  const [newName, setNewName] = useState('');

  const voicesQuery = useQuery({
    queryKey: STUDIO_VOICES_KEY,
    queryFn: () => videoStudioService.listVoices(),
    retry: false,
    refetchInterval: (q) =>
      (q.state.data ?? []).some((v) => v.status === 'cloning' || v.status === 'sample_uploaded') ? 5000 : false,
  });
  const all = voicesQuery.data ?? [];
  const mine = myVoicesInOrder(all, me?.id);
  const others = all.filter((v) => v.userId !== me?.id && v.status !== 'deleted');
  const atLimit = countedVoices(mine) >= STUDIO_MAX_VOICES_PER_MEMBER;
  const canManageOthers = config.canEditSettings;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: STUDIO_VOICES_KEY });
    void queryClient.invalidateQueries({ queryKey: ['video-studio', 'tts-voices'] });
  };

  const remove = useMutation({
    mutationFn: (voice: StudioMemberVoice) => videoStudioService.deleteVoice(voice.id),
    onSuccess: () => {
      setToDelete(null);
      notifications.show({ color: 'success', message: t('webStudioVoice.my.deleted') });
      refresh();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const patch = useMutation({
    mutationFn: (v: { voice: StudioMemberVoice; name?: string; isDefault?: true }) =>
      videoStudioService.updateVoice(v.voice.id, { ...(v.name ? { name: v.name } : {}), ...(v.isDefault ? { isDefault: true } : {}) }),
    onSuccess: (_r, v) => {
      setToRename(null);
      notifications.show({
        color: 'success',
        message: v.isDefault ? t('webStudioVoice.list.defaultSet') : t('webStudioVoice.list.renamed'),
      });
      refresh();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const when = (iso: string | null | undefined) =>
    iso ? dayjs(iso).toDate().toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '–';

  const card = (voice: StudioMemberVoice, showMember: boolean, canManage: boolean) => (
    <VoiceCard
      key={voice.id}
      voice={voice}
      showMember={showMember}
      canManage={canManage}
      when={when}
      settingDefault={patch.isPending && patch.variables?.voice.id === voice.id && !!patch.variables?.isDefault}
      onDefault={() => patch.mutate({ voice, isDefault: true })}
      onRename={() => {
        setNewName(voice.name);
        setToRename(voice);
      }}
      onDelete={() => setToDelete(voice)}
    />
  );

  if (voicesQuery.isLoading) {
    return (
      <Center mih={200}>
        <Loader size="sm" />
      </Center>
    );
  }

  return (
    <Stack gap="md" maw={920}>
      <Stack gap={2}>
        <Title order={4}>{t('webStudioVoice.my.title')}</Title>
        <Text size="sm" c="dimmed">{t('webStudioVoice.my.intro')}</Text>
      </Stack>
      {!config.settings.faceless?.enabled && <Alert color="info" p="xs">{t('webStudioVoice.my.facelessOff')}</Alert>}
      {voicesQuery.isError && (
        <Alert color="danger" p="xs">
          <Stack gap={6} align="flex-start">
            <Text size="sm">{(voicesQuery.error as Error)?.message || t('webStudio.error.loadBody')}</Text>
            <Button size="xs" variant="light" onClick={() => voicesQuery.refetch()}>{t('webStudio.action.retry')}</Button>
          </Stack>
        </Alert>
      )}

      {/* ---------------- My voices ---------------- */}
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Text fw={600}>
            {t('webStudioVoice.list.mine', { n: countedVoices(mine), max: STUDIO_MAX_VOICES_PER_MEMBER })}
          </Text>
          {mine.length > 0 && !sampling && (
            <Button size="xs" leftSection={<IconPlus size={14} />} disabled={atLimit} onClick={() => setSampling(true)}>
              {t('webStudioVoice.list.add')}
            </Button>
          )}
        </Group>
        {atLimit && <Text size="xs" c="dimmed">{t('webStudioVoice.list.limit', { max: STUDIO_MAX_VOICES_PER_MEMBER })}</Text>}
        {mine.length > 1 && <Text size="xs" c="dimmed">{t('webStudioVoice.list.defaultHelp')}</Text>}
        {(sampling || mine.length === 0) && (
          <VoiceSampler
            minSeconds={range.min}
            maxSeconds={range.max}
            defaultName={
              mine.length
                ? t('webStudioVoice.sampler.defaultNameN', { name: me?.name || me?.email || '', n: mine.length + 1 })
                : t('webStudioVoice.sampler.defaultName', { name: me?.name || me?.email || '' })
            }
            onCancel={mine.length ? () => setSampling(false) : undefined}
            onDone={(voice) => {
              setSampling(false);
              notifications.show({
                color: voice.status === 'failed' ? 'danger' : 'success',
                message: voice.status === 'failed' ? voice.error || t('webStudioVoice.my.failedBody') : t('webStudioVoice.my.savedNote'),
              });
              refresh();
            }}
          />
        )}
        {mine.map((v) => card(v, false, true))}
      </Stack>

      {/* ---------------- Team voices (owner / admin) ---------------- */}
      {others.length > 0 && (
        <Stack gap="sm">
          <Stack gap={2}>
            <Text fw={600}>{t('webStudioVoice.team.title')}</Text>
            <Text size="xs" c="dimmed">{t('webStudioVoice.team.help')}</Text>
          </Stack>
          {others.map((v) => card(v, true, canManageOthers))}
        </Stack>
      )}

      <Modal opened={!!toRename} onClose={() => !patch.isPending && setToRename(null)} title={t('webStudioVoice.list.renameTitle')} centered>
        <Stack gap="md">
          <TextInput
            label={t('webStudioVoice.list.nameLabel')}
            value={newName}
            maxLength={120}
            onChange={(e) => setNewName(e.currentTarget.value)}
            data-autofocus
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={patch.isPending} onClick={() => setToRename(null)}>
              {t('webStudio.action.cancel')}
            </Button>
            <Button
              loading={patch.isPending}
              disabled={!newName.trim() || newName.trim() === toRename?.name}
              onClick={() => toRename && patch.mutate({ voice: toRename, name: newName.trim() })}
            >
              {t('webStudioVoice.list.saveName')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={!!toDelete} onClose={() => !remove.isPending && setToDelete(null)} title={t('webStudioVoice.my.deleteTitle')} centered>
        {toDelete && (
          <Stack gap="md">
            <Text size="sm" fw={600}>{toDelete.name}</Text>
            <Text size="sm">
              {toDelete.userId === me?.id
                ? t('webStudioVoice.my.deleteBody')
                : t('webStudioVoice.my.deleteOtherBody', { name: toDelete.userName || t('webStudioVoice.team.unknown') })}
            </Text>
            {toDelete.isDefault && <Text size="xs" c="dimmed">{t('webStudioVoice.list.deleteDefaultNote')}</Text>}
            <Group justify="flex-end" gap="xs">
              <Button variant="default" disabled={remove.isPending} onClick={() => setToDelete(null)}>
                {t('webStudio.action.cancel')}
              </Button>
              <Button color="danger" loading={remove.isPending} onClick={() => remove.mutate(toDelete)}>
                {t('webStudioVoice.my.delete')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
