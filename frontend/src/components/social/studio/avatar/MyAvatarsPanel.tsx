'use client';

import { useState } from 'react';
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
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowsExchange,
  IconCube,
  IconPencil,
  IconPlus,
  IconShieldCheck,
  IconStar,
  IconTrash,
  IconUser,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  videoStudioService,
  type StudioSavedAvatar,
} from '@/services/video-studio.service';
import { useStudioV2 } from '../trust/useStudioV2';
import { fetchAvatarOptions } from '@/components/video-studio/avatar/api';
import { STOCK_AVATARS } from '@/components/video-studio/avatar/renderers/stock';
import { STUDIO_AVATAR_OPTIONS_KEY } from '../NewProjectDialog';
import { STUDIO_MAX_AVATARS_PER_MEMBER } from '../voice/voice.util';
import {
  STUDIO_AVATARS_KEY,
  splitAvatars,
} from './avatar.util';
import { useSavedAvatarChoices } from './useSavedAvatarChoices';
import { AvatarAddModal } from './AvatarAddModal';

/** The avatar's picture: the selfie, or an icon for a stock presenter / 3D model. */
function AvatarThumb({ avatar, url }: { avatar: StudioSavedAvatar; url?: string }) {
  const box = { width: 56, height: 70, flex: '0 0 auto' } as const;
  if (avatar.kind === 'photo' && url) {
    return <img src={url} alt="" style={{ ...box, objectFit: 'cover', borderRadius: 'var(--mantine-radius-sm)' }} />;
  }
  return (
    <Center style={{ ...box, borderRadius: 'var(--mantine-radius-sm)', background: 'var(--color-bg-subtle)' }}>
      {avatar.kind === 'vrm' ? <IconCube size={26} /> : <IconUser size={26} />}
    </Center>
  );
}

/**
 * Studio → My avatars: the member's saved avatars (a named stock presenter, a selfie or a 3D
 * model), several per member with one default, "Add another avatar", rename, set as default and
 * delete. Every member's ready avatars can be picked for a video; owner and admin can manage them.
 */
export function MyAvatarsPanel() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.userProfile);

  const optionsQuery = useQuery({
    queryKey: STUDIO_AVATAR_OPTIONS_KEY,
    queryFn: () => fetchAvatarOptions(),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const enabled = optionsQuery.data?.enabled === true;
  const listQuery = useQuery({
    queryKey: STUDIO_AVATARS_KEY,
    queryFn: () => videoStudioService.listAvatars(),
    enabled,
    retry: false,
  });
  const all = listQuery.data ?? [];
  const { urls } = useSavedAvatarChoices(all);
  const { mine, team } = splitAvatars(all, me?.id);
  // PRD v2 (studioV2): "Mine" filter and "Take it in my name".
  const v2 = useStudioV2();
  const [onlyMine, setOnlyMine] = useState(false);
  const [toTake, setToTake] = useState<StudioSavedAvatar | null>(null);
  const take = useMutation({
    mutationFn: (a: StudioSavedAvatar) => videoStudioService.transferAvatar(a.id),
    onSuccess: () => {
      setToTake(null);
      notifications.show({ color: 'success', message: t('webStudioTrust.avatars.taken') });
      void queryClient.invalidateQueries({ queryKey: STUDIO_AVATARS_KEY });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const atLimit = mine.length >= STUDIO_MAX_AVATARS_PER_MEMBER;

  const [adding, setAdding] = useState(false);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: STUDIO_AVATARS_KEY });

  // ---- rename / default / delete ----
  const [toRename, setToRename] = useState<StudioSavedAvatar | null>(null);
  const [newName, setNewName] = useState('');
  const [toDelete, setToDelete] = useState<StudioSavedAvatar | null>(null);
  const patch = useMutation({
    mutationFn: (v: { avatar: StudioSavedAvatar; name?: string; isDefault?: true }) =>
      videoStudioService.updateAvatar(v.avatar.id, { ...(v.name ? { name: v.name } : {}), ...(v.isDefault ? { isDefault: true } : {}) }),
    onSuccess: (_r, v) => {
      setToRename(null);
      notifications.show({ color: 'success', message: v.isDefault ? t('webStudioVoice.avatars.defaultSet') : t('webStudioVoice.list.renamed') });
      refresh();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const remove = useMutation({
    mutationFn: (a: StudioSavedAvatar) => videoStudioService.deleteAvatar(a.id),
    onSuccess: () => {
      setToDelete(null);
      notifications.show({ color: 'success', message: t('webStudioVoice.avatars.deleted') });
      refresh();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const kindLabel = (a: StudioSavedAvatar) =>
    a.kind === 'stock'
      ? t('webStudioVoice.avatars.kindStock', {
          name: t((STOCK_AVATARS.find((s) => s.id === a.stockId)?.nameKey ?? 'webVideoAvatar.stock.aarav') as Parameters<typeof t>[0]),
        })
      : a.kind === 'photo'
        ? t('webStudioVoice.avatars.kindPhoto')
        : t('webStudioVoice.avatars.kindVrm');

  const card = (a: StudioSavedAvatar, showMember: boolean) => (
    <Card key={a.id} withBorder radius="md" p="sm">
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <AvatarThumb avatar={a} url={urls[a.id]} />
        <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
          <Group gap={6} wrap="wrap">
            <Text fw={600} style={{ wordBreak: 'break-word' }}>{a.name}</Text>
            {a.isDefault && <Badge size="sm" variant="filled">{t('webStudioVoice.list.default')}</Badge>}
            {!a.ready && <Badge size="sm" color="warning" variant="light">{t('webStudioVoice.avatars.noFile')}</Badge>}
          </Group>
          <Text size="xs" c="dimmed">
            {kindLabel(a)}
            {showMember ? ` · ${a.userName || t('webStudioVoice.team.unknown')}` : ''}
          </Text>
          {a.consentId && (
            <Group gap={4} wrap="nowrap">
              <IconShieldCheck size={12} />
              <Text size="xs" c="dimmed">{t('webStudioTrust.avatars.hasConsent')}</Text>
            </Group>
          )}
          {v2 && a.canTransfer && (
            <Button
              size="compact-sm"
              variant="light"
              w="fit-content"
              leftSection={<IconArrowsExchange size={14} />}
              onClick={() => setToTake(a)}
              data-testid="studio-avatar-take"
            >
              {t('webStudioTrust.avatars.takeMine')}
            </Button>
          )}
          {a.canManage && (
            <Group gap={4} wrap="wrap">
              {a.ready && !a.isDefault && (
                <Button
                  size="compact-sm"
                  variant="light"
                  leftSection={<IconStar size={14} />}
                  loading={patch.isPending && patch.variables?.avatar.id === a.id && !!patch.variables?.isDefault}
                  onClick={() => patch.mutate({ avatar: a, isDefault: true })}
                >
                  {t('webStudioVoice.list.setDefault')}
                </Button>
              )}
              <Button
                size="compact-sm"
                variant="subtle"
                leftSection={<IconPencil size={14} />}
                onClick={() => {
                  setNewName(a.name);
                  setToRename(a);
                }}
              >
                {t('webStudioVoice.list.rename')}
              </Button>
              <Button size="compact-sm" variant="subtle" color="danger" leftSection={<IconTrash size={14} />} onClick={() => setToDelete(a)}>
                {t('webStudioVoice.avatars.delete')}
              </Button>
            </Group>
          )}
        </Stack>
      </Group>
    </Card>
  );

  if (optionsQuery.isLoading || (enabled && listQuery.isLoading)) {
    return (
      <Center mih={200}>
        <Loader size="sm" />
      </Center>
    );
  }


  return (
    <Stack gap="md" maw={920}>
      <Stack gap={2}>
        <Title order={4}>{t('webStudioVoice.avatars.title')}</Title>
        <Text size="sm" c="dimmed">{t('webStudioVoice.avatars.intro')}</Text>
      </Stack>
      {!enabled && <Alert color="warning" p="xs">{t('webStudioVoice.avatar.off')}</Alert>}
      {listQuery.isError && (
        <Alert color="danger" p="xs">
          <Stack gap={6} align="flex-start">
            <Text size="sm">{(listQuery.error as Error)?.message || t('webStudio.error.loadBody')}</Text>
            <Button size="xs" variant="light" onClick={() => listQuery.refetch()}>{t('webStudio.action.retry')}</Button>
          </Stack>
        </Alert>
      )}

      {enabled && v2 && (
        <SegmentedControl
          w="fit-content"
          size="xs"
          aria-label={t('webStudioTrust.avatars.filterLabel')}
          value={onlyMine ? 'mine' : 'all'}
          onChange={(v) => setOnlyMine(v === 'mine')}
          data={[
            { value: 'all', label: t('webStudioTrust.avatars.filterAll') },
            { value: 'mine', label: t('webStudioTrust.avatars.filterMine') },
          ]}
          data-testid="studio-avatars-filter"
        />
      )}

      {enabled && (
        <Stack gap="sm">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text fw={600}>{t('webStudioVoice.avatars.mine', { n: mine.length, max: STUDIO_MAX_AVATARS_PER_MEMBER })}</Text>
            <Button size="xs" leftSection={<IconPlus size={14} />} disabled={atLimit} onClick={() => setAdding(true)}>
              {mine.length ? t('webStudioVoice.avatars.addAnother') : t('webStudioVoice.avatars.addFirst')}
            </Button>
          </Group>
          {atLimit && <Text size="xs" c="dimmed">{t('webStudioVoice.avatars.limit', { max: STUDIO_MAX_AVATARS_PER_MEMBER })}</Text>}
          {!mine.length && <Text size="sm" c="dimmed">{t('webStudioVoice.avatars.empty')}</Text>}
          {mine.length > 1 && <Text size="xs" c="dimmed">{t('webStudioVoice.avatars.defaultHelp')}</Text>}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {mine.map((a) => card(a, false))}
          </SimpleGrid>
        </Stack>
      )}

      {enabled && !onlyMine && team.length > 0 && (
        <Stack gap="sm">
          <Stack gap={2}>
            <Text fw={600}>{t('webStudioVoice.avatars.teamTitle')}</Text>
            <Text size="xs" c="dimmed">{t('webStudioVoice.avatars.teamHelp')}</Text>
          </Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {team.map((a) => card(a, true))}
          </SimpleGrid>
        </Stack>
      )}

      <AvatarAddModal opened={adding} onClose={() => setAdding(false)} />

      <Modal opened={!!toRename} onClose={() => !patch.isPending && setToRename(null)} title={t('webStudioVoice.avatars.renameTitle')} centered>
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
              onClick={() => toRename && patch.mutate({ avatar: toRename, name: newName.trim() })}
            >
              {t('webStudioVoice.list.saveName')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={!!toTake} onClose={() => !take.isPending && setToTake(null)} title={t('webStudioTrust.avatars.takeTitle')} centered>
        {toTake && (
          <Stack gap="md">
            <Text size="sm">{t('webStudioTrust.avatars.takeBody', { name: toTake.name })}</Text>
            <Group justify="flex-end" gap="xs">
              <Button variant="default" disabled={take.isPending} onClick={() => setToTake(null)}>
                {t('webStudio.action.cancel')}
              </Button>
              <Button loading={take.isPending} onClick={() => take.mutate(toTake)}>
                {t('webStudioTrust.avatars.takeMine')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!toDelete} onClose={() => !remove.isPending && setToDelete(null)} title={t('webStudioVoice.avatars.deleteTitle')} centered>
        {toDelete && (
          <Stack gap="md">
            <Text size="sm" fw={600}>{toDelete.name}</Text>
            <Text size="sm">
              {toDelete.userId === me?.id
                ? t('webStudioVoice.avatars.deleteBody')
                : t('webStudioVoice.avatars.deleteOtherBody', { name: toDelete.userName || t('webStudioVoice.team.unknown') })}
            </Text>
            {toDelete.isDefault && <Text size="xs" c="dimmed">{t('webStudioVoice.avatars.deleteDefaultNote')}</Text>}
            <Group justify="flex-end" gap="xs">
              <Button variant="default" disabled={remove.isPending} onClick={() => setToDelete(null)}>
                {t('webStudio.action.cancel')}
              </Button>
              <Button color="danger" loading={remove.isPending} onClick={() => remove.mutate(toDelete)}>
                {t('webStudioVoice.avatars.delete')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
