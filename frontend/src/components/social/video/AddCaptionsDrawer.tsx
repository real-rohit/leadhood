'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Button, Collapse, Drawer, SegmentedControl, Stack, Switch, Text, Textarea } from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  CAPTIONS_KEY,
  CaptionsService,
  type CaptionPosition,
  type CaptionStyle,
  type MarketingVideo,
} from '@/services/videos.service';
import { useT } from '@/i18n/app';
import { VIDEOS_KEY } from './ProductVideoWizard';
import { CaptionStyleCards } from './CaptionStyleCards';
import { textTooDifferent } from './captionText';
import { videoTitle } from './videoText';

/**
 * "Add captions" / "Make captions again" for one finished HeyGen video: style, position, logo and
 * (optionally) fixed words, prefilled from the caption settings. Free; the original stays.
 */
export function AddCaptionsDrawer({
  video,
  onClose,
  onChangeDefaults,
}: {
  /** The finished HeyGen video; null = closed. */
  video: MarketingVideo | null;
  onClose: () => void;
  /** Open Caption settings (the Captions tab of the avatar drawer). */
  onChangeDefaults: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const isPhone = useMediaQuery('(max-width: 48em)');
  const { data } = useQuery({ queryKey: CAPTIONS_KEY, queryFn: () => CaptionsService.settings(), enabled: !!video });
  const script = video?.options.heygen?.script ?? '';
  const [style, setStyle] = useState<CaptionStyle>('bold_pop');
  const [position, setPosition] = useState<CaptionPosition>('bottom');
  const [showLogo, setShowLogo] = useState(true);
  const [text, setText] = useState('');
  const [fixOpen, { toggle: toggleFix, close: closeFix }] = useDisclosure(false);

  // Start from the saved defaults and the script each time a video is opened.
  useEffect(() => {
    if (!video || !data) return;
    setStyle(data.settings.style);
    setPosition(data.settings.position);
    setShowLogo(data.settings.showLogo);
    setText(script);
    closeFix();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video?.id, data]);

  const make = useMutation({
    mutationFn: () =>
      CaptionsService.add(video!.id, {
        style,
        position,
        showLogo,
        // Only send fixed words when they were changed.
        ...(text.trim() && text.trim() !== script.trim() ? { text: text.trim() } : {}),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: VIDEOS_KEY });
      notifications.show({ color: 'success', message: t('webVideo.cap.started') });
      onClose();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const limitHit = !!data && data.settings.monthlyLimit !== null && data.usageThisMonth >= data.settings.monthlyLimit;

  return (
    <Drawer
      opened={!!video}
      onClose={onClose}
      position="right"
      size={isPhone ? '100%' : 'lg'}
      title={<Text fw={600}>{t('webVideo.cap.title')}</Text>}
    >
      {video && (
        <Stack gap="md">
          <Text size="sm" c="dimmed">{videoTitle(t, video)}</Text>
          <Text size="sm">{t('webVideo.cap.intro')}</Text>

          <Stack gap={6}>
            <Text size="sm" fw={500}>{t('webVideo.cap.style')}</Text>
            <CaptionStyleCards value={style} onChange={setStyle} />
          </Stack>

          <Stack gap={6}>
            <Text size="sm" fw={500}>{t('webVideo.cap.position')}</Text>
            <SegmentedControl
              maw={360}
              value={position}
              onChange={(v) => setPosition(v as CaptionPosition)}
              data={[
                { value: 'bottom', label: t('webVideo.cap.position.bottom') },
                { value: 'middle', label: t('webVideo.cap.position.middle') },
              ]}
            />
          </Stack>

          <Switch
            label={t('webVideo.cap.showLogo')}
            description={data?.hasLogo === false ? t('webVideo.cap.noLogo') : undefined}
            checked={showLogo}
            onChange={(e) => setShowLogo(e.currentTarget.checked)}
          />

          <div>
            <Button variant="subtle" size="compact-sm" onClick={toggleFix} aria-expanded={fixOpen}>
              {t('webVideo.cap.fixWords')}
            </Button>
            <Collapse expanded={fixOpen}>
              <Textarea
                mt={6}
                label={t('webVideo.cap.textLabel')}
                description={t('webVideo.cap.textHelp')}
                autosize
                minRows={4}
                maxRows={12}
                maxLength={5000}
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
              />
              {textTooDifferent(script, text) && (
                <Alert color="warning" p="xs" mt={6}>{t('webVideo.cap.textDifferent')}</Alert>
              )}
            </Collapse>
          </div>

          {limitHit && <Alert color="warning" p="xs">{t('webVideo.lib.capLimit')}</Alert>}
          <Text size="xs" c="dimmed">{t('webVideo.cap.note')}</Text>
          <Button loading={make.isPending} disabled={limitHit || !text.trim()} onClick={() => make.mutate()}>
            {t('webVideo.cap.make')}
          </Button>
          <Anchor component="button" type="button" size="sm" onClick={onChangeDefaults} ta="left">
            {t('webVideo.cap.changeDefaults')}
          </Anchor>
        </Stack>
      )}
    </Drawer>
  );
}
