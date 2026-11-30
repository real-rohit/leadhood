'use client';

import { useEffect, useState } from 'react';
import { Badge, Drawer, Group, Tabs, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconCalendarRepeat, IconTextCaption, IconUserCircle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { HeyGenVideoMaker, type HeyGenPrefill } from '@/components/social/HeyGenVideoMaker';
import { HeyGenAutoPlan } from '@/components/social/video/HeyGenAutoPlan';
import { CaptionSettingsCard } from '@/components/social/video/CaptionSettingsCard';

/**
 * HeyGen avatar videos: "Make one" now, or an "Auto plan" that writes scripts on a schedule for
 * the owner to approve. Both spend HeyGen credits, so the drawer says so up front.
 */
export function AvatarVideoDrawer({
  opened,
  onClose,
  prefill,
  initialTab,
}: {
  opened: boolean;
  onClose: () => void;
  prefill?: HeyGenPrefill;
  /** Tab to land on each time the drawer opens ('captions' = Caption settings). */
  initialTab?: 'make' | 'plan' | 'captions';
}) {
  const { t } = useT();
  const isPhone = useMediaQuery('(max-width: 48em)');
  const [tab, setTab] = useState<string | null>('make');
  // "Make again" always lands on the maker, filled in.
  useEffect(() => {
    if (prefill) setTab('make');
  }, [prefill]);
  useEffect(() => {
    if (opened && initialTab) setTab(initialTab);
  }, [opened, initialTab]);
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size={isPhone ? '100%' : 'xl'}
      title={
        <Group gap="xs">
          <Text fw={600}>{t('webVideo.avatar.title')}</Text>
          <Badge color="warning" variant="light">{t('webVideo.avatar.badge')}</Badge>
        </Group>
      }
    >
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List mb="md">
          <Tabs.Tab value="make" leftSection={<IconUserCircle size={16} />}>
            {t('webVideo.avatar.tabMake')}
          </Tabs.Tab>
          <Tabs.Tab value="plan" leftSection={<IconCalendarRepeat size={16} />}>
            {t('webVideo.avatar.tabPlan')}
          </Tabs.Tab>
          <Tabs.Tab value="captions" leftSection={<IconTextCaption size={16} />}>
            {t('webVideo.avatar.tabCaptions')}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="make">
          {/* Remounts per prefill so "Make again" always starts from that video's script. */}
          <HeyGenVideoMaker key={JSON.stringify(prefill ?? {})} prefill={prefill} onMade={onClose} />
        </Tabs.Panel>
        <Tabs.Panel value="plan">
          <HeyGenAutoPlan onOpenCaptions={() => setTab('captions')} />
        </Tabs.Panel>
        <Tabs.Panel value="captions">
          <CaptionSettingsCard />
        </Tabs.Panel>
      </Tabs>
    </Drawer>
  );
}
