'use client';

import React, { useState, useEffect } from 'react';
import {
  Title,
  Text,
  Stack,
  Card,
  Button,
  Group,
  NumberInput,
  Textarea,
  Switch,
  Select,
  Loader,
  Center,
  SimpleGrid,
  ThemeIcon,
  Alert,
  List,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconShieldLock,
  IconHourglass,
  IconMessage,
  IconInfoCircle,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { UNOFFICIAL_WHATSAPP_API_LABEL } from '@/utils/whatsapp-provider-label';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

export default function NurtureChannelsPage() {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [evolutionInstances, setEvolutionInstances] = useState<
    { value: string; label: string }[]
  >([]);

  const form = useForm({
    initialValues: {
      sessionKeeperEnabled: true,
      sessionKeeperMaxTouches: 3,
      sessionKeeperGapMinutes: 90,
      windowClosedAction: 'escalate_human',
      evolutionBridgeInstanceId: '' as string | null,
      bridgeIntroTemplate: '',
      playbookEnabled: false,
      templateFollowupMaxPerSilence: 2,
      templateFollowupGapHours: 48,
    },
  });

  const fetchSettings = async () => {
    setLoading(true);
    try {
      const [res, instances] = await Promise.all([
        api.get<any>('/v1/nurture/channel-settings'),
        organizationId
          ? api.get<any[]>(`/organizations/${organizationId}/whatsapp-instances`)
          : Promise.resolve([] as any[]),
      ]);

      const evoOptions = (instances || [])
        .filter((i) => i.provider === 'evolution')
        .map((i) => ({
          value: i.id,
          label: `${i.name || i.providerInstanceId}${i.status ? ` (${i.status})` : ''}`,
        }));
      setEvolutionInstances(evoOptions);

      if (res) {
        form.setValues({
          sessionKeeperEnabled: res.sessionKeeperEnabled ?? true,
          sessionKeeperMaxTouches: res.sessionKeeperMaxTouches ?? 3,
          sessionKeeperGapMinutes: res.sessionKeeperGapMinutes ?? 90,
          windowClosedAction: res.windowClosedAction ?? 'escalate_human',
          evolutionBridgeInstanceId: res.evolutionBridgeInstanceId ?? null,
          bridgeIntroTemplate: res.bridgeIntroTemplate ?? '',
          playbookEnabled: res.playbookEnabled ?? false,
          templateFollowupMaxPerSilence: res.templateFollowupMaxPerSilence ?? 2,
          templateFollowupGapHours: res.templateFollowupGapHours ?? 48,
        });
      }
    } catch (err) {
      notifications.show({
        title: t('webAi.channels.error'),
        message: t('webAi.channels.loadFailed'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  const handleSave = async (values: typeof form.values) => {
    setSaving(true);
    try {
      await api.put('/v1/nurture/channel-settings', {
        ...values,
        evolutionBridgeInstanceId: values.evolutionBridgeInstanceId || null,
      });
      notifications.show({
        title: t('webAi.channels.success'),
        message: t('webAi.channels.saved'),
        color: 'success',
      });
      fetchSettings();
    } catch (err) {
      notifications.show({
        title: t('webAi.channels.error'),
        message: t('webAi.channels.saveFailed'),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Center p="xl">
        <Loader color="primary" type="dots" />
      </Center>
    );
  }

  return (
    <form onSubmit={form.onSubmit(handleSave)}>
      <Stack gap="lg">
        <Card withBorder radius="md" p="lg" shadow="sm">
          <Group justify="space-between" align="center">
            <div>
              <Title order={3} mb="xs">
                {t('webAi.channels.title')}
              </Title>
              <Text c="dimmed" size="sm">
                {t('webAi.channels.intro', { label: UNOFFICIAL_WHATSAPP_API_LABEL })}
              </Text>
            </div>
            <Button type="submit" color="primary" loading={saving}>
              {t('webAi.channels.saveSettings')}
            </Button>
          </Group>
        </Card>

        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
          <Card withBorder radius="md" p="lg" shadow="sm">
            <Group mb="md">
              <ThemeIcon variant="light" color="primary" size="lg">
                <IconHourglass size={20} />
              </ThemeIcon>
              <div>
                <Text fw={600} size="md">
                  {t('webAi.channels.keeperTitle')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webAi.channels.keeperSub')}
                </Text>
              </div>
            </Group>

            <Stack gap="md">
              <Switch
                label={t('webAi.channels.keeperEnable')}
                description={t('webAi.channels.keeperEnableDesc')}
                {...form.getInputProps('sessionKeeperEnabled', { type: 'checkbox' })}
              />

              {form.values.sessionKeeperEnabled && (
                <>
                  <NumberInput
                    label={t('webAi.channels.maxTouches')}
                    description={t('webAi.channels.maxTouchesDesc')}
                    min={1}
                    max={10}
                    {...form.getInputProps('sessionKeeperMaxTouches')}
                  />

                  <NumberInput
                    label={t('webAi.channels.nudgeGap')}
                    description={t('webAi.channels.nudgeGapDesc')}
                    min={5}
                    max={1440}
                    {...form.getInputProps('sessionKeeperGapMinutes')}
                  />
                </>
              )}
            </Stack>
          </Card>

          <Card withBorder radius="md" p="lg" shadow="sm">
            <Group mb="md">
              <ThemeIcon variant="light" color="warning" size="lg">
                <IconShieldLock size={20} />
              </ThemeIcon>
              <div>
                <Text fw={600} size="md">
                  {t('webAi.channels.fallbacks')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webAi.channels.fallbacksSub', { label: UNOFFICIAL_WHATSAPP_API_LABEL })}
                </Text>
              </div>
            </Group>

            <Stack gap="md">
              <Alert
                variant="light"
                color="warning"
                icon={<IconInfoCircle size={16} />}
                title={t('webAi.channels.whenUsed')}
              >
                <List size="xs" spacing={4} mt={4}>
                  <List.Item>
                    <Text span fw={600} size="xs">
                      {t('webAi.channels.limitedWindow')}
                    </Text>{' '}
                    {t('webAi.channels.limitedWindowBody')}
                  </List.Item>
                  <List.Item>
                    <Text span fw={600} size="xs">
                      {t('webAi.channels.agentDown')}
                    </Text>{' '}
                    {t('webAi.channels.agentDownBody')}
                  </List.Item>
                </List>
              </Alert>

              <Select
                label={t('webAi.channels.defaultChannel', { label: UNOFFICIAL_WHATSAPP_API_LABEL })}
                description={t('webAi.channels.defaultChannelDesc')}
                placeholder={
                  evolutionInstances.length
                    ? t('webAi.channels.pickInstance', { label: UNOFFICIAL_WHATSAPP_API_LABEL })
                    : t('webAi.channels.noInstances', { label: UNOFFICIAL_WHATSAPP_API_LABEL })
                }
                data={evolutionInstances}
                searchable
                clearable
                nothingFoundMessage={t('webAi.channels.connectFirst', { label: UNOFFICIAL_WHATSAPP_API_LABEL })}
                {...form.getInputProps('evolutionBridgeInstanceId')}
              />

              <Select
                label={t('webAi.channels.windowAction')}
                description={t('webAi.channels.windowActionDesc')}
                placeholder={t('webAi.channels.chooseAction')}
                data={[
                  { value: 'escalate_human', label: t('webAi.channels.actEscalate') },
                  { value: 'wait_for_customer', label: t('webAi.channels.actWait') },
                  { value: 'template', label: t('webAi.channels.actTemplate') },
                  {
                    value: 'continue_on_evolution',
                    label: t('webAi.channels.actBridge', { label: UNOFFICIAL_WHATSAPP_API_LABEL }),
                  },
                ]}
                {...form.getInputProps('windowClosedAction')}
              />

              {form.values.windowClosedAction === 'template' && (
                <>
                  <Text size="xs" c="dimmed">
                    {t('webAi.channels.templateHelp')}
                  </Text>
                  <Group grow>
                    <NumberInput
                      label={t('webAi.channels.tplPerSilence')}
                      description={t('webAi.channels.tplPerSilenceDesc')}
                      min={0}
                      max={10}
                      {...form.getInputProps('templateFollowupMaxPerSilence')}
                    />
                    <NumberInput
                      label={t('webAi.channels.tplGap')}
                      description={t('webAi.channels.tplGapDesc')}
                      min={24}
                      max={336}
                      {...form.getInputProps('templateFollowupGapHours')}
                    />
                  </Group>
                </>
              )}

              {form.values.windowClosedAction === 'continue_on_evolution' && (
                <Textarea
                  label={t('webAi.channels.bridgeIntro')}
                  description={t('webAi.channels.bridgeIntroDesc', { vars: '{{name}}, {{last_topic}}, {{body}}', cond: '{% if name %}…{% endif %}' })}
                  minRows={3}
                  {...form.getInputProps('bridgeIntroTemplate')}
                />
              )}
            </Stack>
          </Card>
        </SimpleGrid>

        <Card withBorder radius="md" p="lg" shadow="sm">
          <Group justify="space-between" align="center">
            <Group>
              <ThemeIcon variant="light" color="primary" size="lg">
                <IconMessage size={20} />
              </ThemeIcon>
              <div>
                <Text fw={600} size="md">
                  {t('webAi.channels.playbooks')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webAi.channels.playbooksDesc')}
                </Text>
              </div>
            </Group>
            <Switch
              size="lg"
              {...form.getInputProps('playbookEnabled', { type: 'checkbox' })}
            />
          </Group>
        </Card>
      </Stack>
    </form>
  );
}
