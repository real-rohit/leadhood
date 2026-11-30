'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCoin, IconUserCircle, IconWand } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { cssVar } from '@/theme/tokens.generated';
import {
  videoStudioService,
  type StudioAvatarClipSource,
  type StudioAvatarClipStatus,
  type StudioHeygenLook,
} from '@/services/video-studio.service';

const BUSY: StudioAvatarClipStatus['status'][] = ['queued', 'voicing', 'rendering', 'waiting', 'saving'];

export const BG_KEYS = {
  studio: 'webVideoAvatar.bg.studio',
  'marble-white': 'webVideoAvatar.bg.marbleWhite',
  'marble-dark': 'webVideoAvatar.bg.marbleDark',
  warm: 'webVideoAvatar.bg.warm',
  navy: 'webVideoAvatar.bg.navy',
  green: 'webVideoAvatar.bg.green',
} as const;

export const STOCK_KEYS = {
  aarav: 'webVideoAvatar.stock.aarav',
  priya: 'webVideoAvatar.stock.priya',
  rohan: 'webVideoAvatar.stock.rohan',
  meera: 'webVideoAvatar.stock.meera',
  kabir: 'webVideoAvatar.stock.kabir',
  vikram: 'webVideoAvatar.stock.vikram',
} as const;

export function LookCard({ look, picked, onPick }: { look: StudioHeygenLook; picked: boolean; onPick: () => void }) {
  return (
    <UnstyledButton
      onClick={onPick}
      aria-pressed={picked}
      style={{
        borderRadius: 8,
        border: `2px solid ${picked ? cssVar.action.primary : cssVar.border.default}`,
        overflow: 'hidden',
        background: cssVar.bg.subtle,
      }}
    >
      {look.imageUrl ? (
        // HeyGen's own preview picture (an outside link, so a plain img).
        <img src={look.imageUrl} alt={look.name} style={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', display: 'block' }} />
      ) : (
        <Group justify="center" style={{ aspectRatio: '1 / 1' }}>
          <IconUserCircle size={40} color={cssVar.text.secondary} />
        </Group>
      )}
      <Text size="xs" p={6} lineClamp={1} fw={picked ? 600 : 400}>
        {look.name}
      </Text>
    </UnstyledButton>
  );
}

/**
 * The presenter clip made on the server from the video's narration (the Studio voice reads the
 * script, the presenter's lips follow it): a real-looking HeyGen presenter (the org's HeyGen
 * Connected App, HeyGen credits) or the free Studio presenter. The clip becomes the video's take.
 */
export function PresenterClipPanel({
  projectId,
  hasScript,
  disabled,
  onSaved,
}: {
  projectId: string;
  hasScript: boolean;
  disabled?: boolean;
  onSaved: () => void;
}) {
  const { t } = useT();
  const [source, setSource] = useState<StudioAvatarClipSource>('heygen');
  const [lookId, setLookId] = useState<string | null>(null);
  const [stockId, setStockId] = useState('aarav');
  const [backgroundId, setBackgroundId] = useState('studio');
  const [askCredits, setAskCredits] = useState(false);

  const presenters = useQuery({
    queryKey: ['video-studio', 'presenters'],
    queryFn: () => videoStudioService.listPresenters(),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const clip = useQuery({
    queryKey: ['video-studio', 'avatar-clip', projectId],
    queryFn: () => videoStudioService.getAvatarClip(projectId),
    retry: false,
    refetchInterval: (q) => (BUSY.includes(q.state.data?.status ?? 'none') ? 5000 : false),
  });
  const status = clip.data?.status ?? 'none';
  const working = BUSY.includes(status);

  // The step reloads once when a clip being made here finishes.
  const prevStatus = useRef(status);
  useEffect(() => {
    if (status === 'done' && BUSY.includes(prevStatus.current)) {
      notifications.show({ color: 'success', message: t('webStudioVoice.presenter.done') });
      onSaved();
    }
    prevStatus.current = status;
  }, [status, onSaved, t]);

  const heygen = presenters.data?.heygen;
  const looks = useMemo(() => heygen?.looks ?? [], [heygen]);
  useEffect(() => {
    if (!lookId && looks[0]) setLookId(looks[0].id);
  }, [looks, lookId]);
  useEffect(() => {
    // No HeyGen: start on the free presenter.
    if (presenters.data && !presenters.data.heygen.connected) setSource('studio');
  }, [presenters.data]);

  const make = useMutation({
    mutationFn: () =>
      videoStudioService.makeAvatarClip(
        projectId,
        source === 'heygen'
          ? { source, lookId: lookId ?? undefined, confirm: true }
          : { source, stockId, backgroundId },
      ),
    onSuccess: () => {
      prevStatus.current = 'queued';
      void clip.refetch();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const statusText: Record<string, string> = {
    queued: t('webStudioVoice.presenter.status.queued'),
    voicing: t('webStudioVoice.presenter.status.voicing'),
    rendering: t('webStudioVoice.presenter.status.rendering'),
    waiting: t('webStudioVoice.presenter.status.waiting'),
    saving: t('webStudioVoice.presenter.status.saving'),
  };
  const canMake =
    hasScript && !disabled && !working && !make.isPending && (source === 'studio' || (!!heygen?.connected && !!lookId));

  return (
    <Paper withBorder radius="md" p="md">
      <Modal opened={askCredits} onClose={() => setAskCredits(false)} title={t('webStudioVoice.presenter.creditsTitle')} centered>
        <Stack gap="sm">
          <Alert color="warning" icon={<IconCoin size={18} />} p="sm">
            {t('webStudioVoice.presenter.creditsBody')}
          </Alert>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setAskCredits(false)}>
              {t('webStudio.action.cancel')}
            </Button>
            <Button
              onClick={() => {
                setAskCredits(false);
                make.mutate();
              }}
            >
              {t('webStudioVoice.presenter.make')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Stack gap="sm">
        <Stack gap={2}>
          <Text fw={600}>{t('webStudioVoice.presenter.title')}</Text>
          <Text size="sm" c="dimmed">
            {t('webStudioVoice.presenter.intro')}
          </Text>
        </Stack>
        <SegmentedControl
          value={source}
          onChange={(v) => setSource(v as StudioAvatarClipSource)}
          data={[
            { value: 'heygen', label: t('webStudioVoice.presenter.heygen') },
            { value: 'studio', label: t('webStudioVoice.presenter.studio') },
          ]}
          disabled={working}
        />

        {source === 'heygen' && presenters.isLoading && <Loader size="sm" />}
        {source === 'heygen' && heygen && !heygen.connected && (
          <Text size="sm">
            {t('webStudioVoice.presenter.connectFirst')}{' '}
            <Anchor component={Link} href={presenters.data?.connectPage ?? '/dashboard/settings/organization/connected-apps'} size="sm">
              {t('webStudioVoice.presenter.connectLink')}
            </Anchor>
          </Text>
        )}
        {source === 'heygen' && heygen?.error && (
          <Alert color="warning" p="xs">
            {heygen.error}
          </Alert>
        )}
        {source === 'heygen' && heygen?.connected && (
          <>
            <Text size="xs" c="dimmed">
              {t('webStudioVoice.presenter.heygenHelp')}
            </Text>
            <SimpleGrid cols={{ base: 3, sm: 5, md: 6 }} spacing="xs">
              {looks.map((look) => (
                <LookCard key={look.id} look={look} picked={look.id === lookId} onPick={() => setLookId(look.id)} />
              ))}
            </SimpleGrid>
            {!looks.length && !presenters.isLoading && (
              <Text size="sm" c="dimmed">
                {t('webStudioVoice.presenter.noLooks')}
              </Text>
            )}
          </>
        )}
        {source === 'studio' && (
          <Group grow align="flex-end">
            <Select
              label={t('webStudioVoice.presenter.who')}
              value={stockId}
              onChange={(v) => v && setStockId(v)}
              data={(presenters.data?.studio.stockIds ?? ['aarav']).map((id) => ({
                value: id,
                label: id in STOCK_KEYS ? t(STOCK_KEYS[id as keyof typeof STOCK_KEYS]) : id,
              }))}
              allowDeselect={false}
            />
            <Select
              label={t('webVideoAvatar.bg.title')}
              value={backgroundId}
              onChange={(v) => v && setBackgroundId(v)}
              data={(presenters.data?.studio.backgrounds ?? ['studio']).map((id) => ({
                value: id,
                label: id in BG_KEYS ? t(BG_KEYS[id as keyof typeof BG_KEYS]) : id,
              }))}
              allowDeselect={false}
            />
          </Group>
        )}

        {working && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm" c="dimmed">
              {statusText[status]}
            </Text>
          </Group>
        )}
        {status === 'failed' && clip.data?.error && (
          <Alert color="danger" p="xs">
            {clip.data.error}
            {clip.data.consentUrl && (
              <Button component="a" href={clip.data.consentUrl} target="_blank" rel="noopener noreferrer" size="compact-sm" mt={6} display="block" w="fit-content">
                {t('webStudioWizard.preview.consentLink')}
              </Button>
            )}
          </Alert>
        )}

        <Group justify="space-between" wrap="wrap" gap="xs">
          {source === 'heygen' ? (
            <Badge variant="light" color="warning" leftSection={<IconCoin size={12} />}>
              {t('webStudioVoice.presenter.heygenCost')}
            </Badge>
          ) : (
            <Badge variant="light" color="success">
              {t('webStudioVoice.presenter.free')}
            </Badge>
          )}
          <Button
            leftSection={<IconWand size={16} />}
            disabled={!canMake}
            loading={make.isPending}
            onClick={() => (source === 'heygen' ? setAskCredits(true) : make.mutate())}
          >
            {t('webStudioVoice.presenter.make')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
