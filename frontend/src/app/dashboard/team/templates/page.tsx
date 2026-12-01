'use client';

import { Anchor, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconArrowLeft, IconPhone, IconPhoneOff, IconPlus } from '@tabler/icons-react';
import Link from 'next/link';
import type { TemplateSummary } from '@/components/team/member-config/types';
import { usePermissions } from '@/hooks/usePermissions';
import api from '@/utils/api';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';

/** Member templates: one setup for many people (e.g. "Factory worker"). */
export default function MemberTemplatesPage() {
  const { hasPermission } = usePermissions();
  const { t } = useT();
  const canManage = hasPermission(Permission.MANAGE_SETTINGS);
  const { data: templates = [], isLoading } = useQuery({
    queryKey: ['member-templates'],
    queryFn: () => api.get<TemplateSummary[]>('/organizations/member-templates'),
    enabled: canManage,
  });

  if (!canManage) return <Text p="xl">{t('app.noPermission')}</Text>;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <Stack gap={4}>
          <Anchor component={Link} href="/dashboard/settings/organization/team" size="sm">
            <Group gap={4}>
              <IconArrowLeft size={14} /> {t('webSettings.team.title')}
            </Group>
          </Anchor>
          <Title order={2}>{t('webSettings.templates.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webSettings.templates.subtitle')}
          </Text>
        </Stack>
        <Button component={Link} href="/dashboard/team/templates/new" leftSection={<IconPlus size={16} />}>
{t('webSettings.templates.new')}        </Button>
      </Group>

      {isLoading ? (
        <Loader />
      ) : !templates.length ? (
        <Card withBorder radius="md" padding="xl">
          <Text ta="center" c="dimmed">
            {t('webSettings.templates.empty')}
          </Text>
        </Card>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          {templates.map((tpl) => (
            <Card
              key={tpl.id}
              withBorder
              radius="md"
              padding="lg"
              component={Link}
              href={`/dashboard/team/templates/${tpl.id}`}
            >
              <Group justify="space-between" mb={4} wrap="nowrap">
                <Text fw={700} truncate>
                  {tpl.name}
                </Text>
                <Badge variant="light">{t('webSettings.templates.nMembers', { n: tpl.members.length })}</Badge>
              </Group>
              {tpl.description ? (
                <Text size="sm" c="dimmed" lineClamp={2}>
                  {tpl.description}
                </Text>
              ) : null}
              <Group gap={6} mt="sm">
                {tpl.config.captureCalls === false ? (
                  <Badge size="xs" color="gray" variant="light" leftSection={<IconPhoneOff size={10} />}>
{t('webSettings.templates.noCapture')}                  </Badge>
                ) : tpl.config.captureCalls === true ? (
                  <Badge size="xs" color="success" variant="light" leftSection={<IconPhone size={10} />}>
{t('webSettings.templates.captured')}                  </Badge>
                ) : null}
                {Array.isArray(tpl.config.allowedNavSections) ? (
                  <Badge size="xs" variant="light">
                    {t('webSettings.team.nSections', { n: tpl.config.allowedNavSections.length })}
                  </Badge>
                ) : null}
                {tpl.config.dailyTarget === false ? (
                  <Badge size="xs" color="gray" variant="light">
{t('webSettings.templates.noTarget')}                  </Badge>
                ) : null}
              </Group>
              {tpl.members.length ? (
                <Text size="xs" c="dimmed" mt="sm" lineClamp={1}>
                  {tpl.members.map((m) => m.name).join(', ')}
                </Text>
              ) : null}
            </Card>
          ))}
        </SimpleGrid>
      )}
    </Stack>
  );
}
