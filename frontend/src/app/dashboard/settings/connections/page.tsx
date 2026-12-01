'use client';

import { Accordion, Badge, Card, Group, List, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconBrandFacebook, IconBrandInstagram, IconBrandWhatsapp, IconPlugConnected } from '@tabler/icons-react';
import { SocialService } from '@/services/social.service';
import { MetaBusinessConnect } from '@/components/social/MetaBusinessConnect';
import { SocialMetaConnect } from '@/components/social/SocialMetaConnect';
import { SocialConnectedAccounts } from '@/components/social/SocialConnectedAccounts';
import { SocialSetupStatus } from '@/components/social/SocialSetupStatus';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

/**
 * Settings → Connections: the one place a business connects its channels.
 * Top: Connect Meta (WhatsApp, Facebook Page, Instagram, ads, catalog in one Facebook sign-in).
 * Below: LinkedIn / YouTube. The older separate Facebook sign-in and the platform setup checks
 * (server keys, webhook addresses: Leadhood team only) sit folded away.
 */
export default function ConnectionsPage() {
  const { t } = useT();
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const { data: channels = [] } = useQuery({
    queryKey: ['social-channels'],
    queryFn: () => SocialService.channels(),
  });
  const legacyMeta = channels.some((c) => (c.channel === 'facebook' || c.channel === 'instagram') && c.connected);

  return (
    <Stack gap="lg" maw={920}>
      <Group>
        <IconPlugConnected size={28} />
        <div>
          <Title order={2}>{t('webConnections.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webConnections.subtitle')}
          </Text>
        </div>
      </Group>

      <Card withBorder radius="md" padding="lg">
        <Stack gap="md">
          <Group gap="xs">
            <ThemeIcon variant="light" color="green" radius="xl" size="lg">
              <IconBrandWhatsapp size={20} />
            </ThemeIcon>
            <ThemeIcon variant="light" color="blue" radius="xl" size="lg">
              <IconBrandFacebook size={20} />
            </ThemeIcon>
            <ThemeIcon variant="light" color="pink" radius="xl" size="lg">
              <IconBrandInstagram size={20} />
            </ThemeIcon>
            <Title order={4} ml={4}>
              {t('webConnections.metaTitle')}
            </Title>
          </Group>
          <Text size="sm">{t('webConnections.metaIntro')}</Text>
          <List type="ordered" size="sm" spacing={4}>
            <List.Item>{t('webConnections.step1')}</List.Item>
            <List.Item>{t('webConnections.step2')}</List.Item>
            <List.Item>{t('webConnections.step3')}</List.Item>
          </List>
          <MetaBusinessConnect />
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          <Title order={4}>{t('webConnections.otherTitle')}</Title>
          <SocialConnectedAccounts channels={channels} showMeta={false} />
        </Stack>
      </Card>

      {(legacyMeta || isSuperAdmin) && (
        <Accordion variant="separated" radius="md">
          {legacyMeta && (
            <Accordion.Item value="legacy">
              <Accordion.Control>
                <Text size="sm" fw={500}>
                  {t('webConnections.legacyTitle')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webConnections.legacyHelp')}
                </Text>
              </Accordion.Control>
              <Accordion.Panel>
                <SocialMetaConnect channels={channels} />
              </Accordion.Panel>
            </Accordion.Item>
          )}
          {isSuperAdmin && (
            <Accordion.Item value="platform">
              <Accordion.Control>
                <Group gap="xs">
                  <Text size="sm" fw={500}>
                    {t('webConnections.platformTitle')}
                  </Text>
                  <Badge size="xs" variant="light">
                    {t('webConnections.superAdminOnly')}
                  </Badge>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <SocialSetupStatus />
              </Accordion.Panel>
            </Accordion.Item>
          )}
        </Accordion>
      )}
    </Stack>
  );
}
