'use client';

import { Badge, Group, List, Paper, SimpleGrid, Stack, Text, ThemeIcon, UnstyledButton } from '@mantine/core';
import { IconCheck, IconCube, IconPhoto, IconUsers, IconVideo, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { TWIN_MIN_SECONDS } from './HeygenTwinForm';

/** The four ways to add an avatar, best first (the order HeyGen shows them in). */
export type AvatarAddType = 'twin' | 'photo' | 'stock' | 'vrm';

const TYPES: { type: AvatarAddType; icon: typeof IconVideo; best?: boolean; quick?: boolean }[] = [
  { type: 'twin', icon: IconVideo, best: true },
  { type: 'photo', icon: IconPhoto, quick: true },
  { type: 'stock', icon: IconUsers },
  { type: 'vrm', icon: IconCube },
];

/** Step 1 of "Add an avatar": big cards that say what each kind needs and how real it looks. */
export function AvatarTypeCards({ onPick }: { onPick: (t: AvatarAddType) => void }) {
  const { t } = useT();
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">{t('webStudioTwin.add.chooseIntro')}</Text>
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
        {TYPES.map(({ type, icon: Icon, best, quick }) => (
          <UnstyledButton key={type} onClick={() => onPick(type)} data-testid={`avatar-add-${type}`}>
            <Paper withBorder radius="md" p="sm" h="100%" style={best ? { borderColor: 'var(--mantine-primary-color-filled)' } : undefined}>
              <Stack gap={6}>
                <Group gap="xs" justify="space-between" wrap="nowrap">
                  <ThemeIcon variant="light" size="lg" radius="md">
                    <Icon size={20} />
                  </ThemeIcon>
                  {best && <Badge size="sm">{t('webStudioTwin.add.best')}</Badge>}
                  {quick && <Badge size="sm" variant="light">{t('webStudioPhotoAvatar.quick')}</Badge>}
                </Group>
                <Text fw={600} size="sm">{t(`webStudioTwin.add.${type}.title` as AppKey)}</Text>
                <Text size="xs" c="dimmed">{t(`webStudioTwin.add.${type}.desc` as AppKey)}</Text>
                <Text size="xs" fw={500}>
                  {type === 'twin'
                    ? t('webStudioPhotoAvatar.twin.needs', { min: TWIN_MIN_SECONDS })
                    : t(`webStudioTwin.add.${type}.needs` as AppKey, { min: TWIN_MIN_SECONDS })}
                </Text>
              </Stack>
            </Paper>
          </UnstyledButton>
        ))}
      </SimpleGrid>
    </Stack>
  );
}

const GUIDE = {
  twin: { do: 4, dont: 4 },
  photo: { do: 3, dont: 3 },
} as const;

/** Upload rules before the file is picked: the minimum, the quality, what to do and avoid. */
/** heygen: the photo goes to HeyGen (JPEG / PNG only; under 512 px it is enlarged, under 256 px refused), not the browser cartoon. */
export function AvatarUploadGuide({ type, heygen = false }: { type: 'twin' | 'photo'; heygen?: boolean }) {
  const { t } = useT();
  const g = GUIDE[type];
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  return (
    <Paper withBorder radius="md" p="sm" bg="var(--mantine-color-default-hover)">
      <Stack gap={8}>
        <Text size="sm" fw={600}>
          {type === 'twin'
            ? t('webStudioPhotoAvatar.twin.guideNeed', { min: TWIN_MIN_SECONDS })
            : t('webStudioTwin.guide.photo.need')}
        </Text>
        <Text size="xs">
          {type === 'twin'
            ? t('webStudioPhotoAvatar.twin.quality')
            : heygen
              ? t('webStudioPhotoAvatar.quality')
              : t('webStudioTwin.guide.photo.quality')}
        </Text>
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
          <Stack gap={4}>
            <Text size="xs" fw={600} c="success">{t('webStudioTwin.guide.do')}</Text>
            <List size="xs" spacing={4} icon={<IconCheck size={14} color="var(--mantine-color-success-6)" />}>
              {range(g.do).map((i) => (
                <List.Item key={i}>{t(`webStudioTwin.guide.${type}.do${i}` as AppKey)}</List.Item>
              ))}
            </List>
          </Stack>
          <Stack gap={4}>
            <Text size="xs" fw={600} c="danger">{t('webStudioTwin.guide.avoid')}</Text>
            <List size="xs" spacing={4} icon={<IconX size={14} color="var(--mantine-color-danger-6)" />}>
              {range(g.dont).map((i) => (
                <List.Item key={i}>{t(`webStudioTwin.guide.${type}.dont${i}` as AppKey)}</List.Item>
              ))}
            </List>
          </Stack>
        </SimpleGrid>
      </Stack>
    </Paper>
  );
}
