'use client';
import { Alert, Badge, Button, Card, Checkbox, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';

/** Org-wide optional modules, read-only: Super Admin turns them on or off (Admin → Organization → Modules). */
export default function ModulesSettingsPage() {
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const queryClient = useQueryClient();
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canManageFull = hasPermission(Permission.MANAGE_SETTINGS);

  const { data: orgSettings } = useQuery({
    queryKey: ['organization-settings'],
    queryFn: () => api.get<Record<string, unknown>>('/organizations/settings'),
    enabled: !!organizationId && canManageFull,
  });

  const { data: members = [] } = useQuery({
    queryKey: ['organization-members', organizationId],
    queryFn: () => api.get<{ isSourcingAgent?: boolean }[]>('/organizations/members'),
    enabled: !!organizationId && canManageFull,
  });
  const offAreas = userProfile?.orgModules?.offLabels ?? userProfile?.orgModules?.off ?? [];
  const sourcingAgentCount = members.filter((m) => m.isSourcingAgent).length;

  const productEnquiriesEnabled =
    (orgSettings?.enabledModules as { productEnquiries?: boolean } | undefined)
      ?.productEnquiries === true;

  const opsModules = (orgSettings?.enabledModules ?? {}) as {
    opsFormsLookup?: boolean;
    opsFormsLookupAnswerPull?: boolean;
    opsFormsHealth?: boolean;
    opsFormsWidgets?: boolean;
    opsFormsGroupInherit?: boolean;
    opsFormsCreatableSelect?: boolean;
    opsFlowsSelectOther?: boolean;
    opsFlowsFormulaFields?: boolean;
    opsFlowsTristateBoolean?: boolean;
    opsFlowsDatetimeFields?: boolean;
  };
  const opsFormsLookupOn = opsModules.opsFormsLookup !== false;
  const opsFormsLookupAnswerPullOn = opsModules.opsFormsLookupAnswerPull === true;
  const opsFormsHealthOn = opsModules.opsFormsHealth !== false;
  const opsFormsWidgetsOn = opsModules.opsFormsWidgets !== false;
  const opsFormsGroupInheritOn = opsModules.opsFormsGroupInherit === true;
  const opsFormsCreatableSelectOn = opsModules.opsFormsCreatableSelect !== false;
  const opsFlowsSelectOtherOn = opsModules.opsFlowsSelectOther === true;
  const opsFlowsFormulaOn = opsModules.opsFlowsFormulaFields === true;
  const opsFlowsTristateOn = opsModules.opsFlowsTristateBoolean === true;
  const opsFlowsDatetimeOn = opsModules.opsFlowsDatetimeFields === true;

  const productEnquiriesConfig =
    (orgSettings?.productEnquiriesConfig as
      | { defaultUnit?: string; aiInstructions?: string }
      | undefined) || {};

  const [enquiryDefaultUnit, setEnquiryDefaultUnit] = useState(
    productEnquiriesConfig.defaultUnit || '',
  );
  const [enquiryAiInstructions, setEnquiryAiInstructions] = useState(
    productEnquiriesConfig.aiInstructions || '',
  );

  useEffect(() => {
    setEnquiryDefaultUnit(productEnquiriesConfig.defaultUnit || '');
    setEnquiryAiInstructions(productEnquiriesConfig.aiInstructions || '');
  }, [
    productEnquiriesConfig.defaultUnit,
    productEnquiriesConfig.aiInstructions,
  ]);

  const saveProductEnquiriesConfigMutation = useMutation({
    mutationFn: () =>
      api.patch('/organizations/settings', {
        productEnquiriesConfig: {
          defaultUnit: enquiryDefaultUnit.trim() || undefined,
          aiInstructions: enquiryAiInstructions.trim() || undefined,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['organization-settings'] });
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.modules.enqAiSaved'),
        color: 'success',
      });
    },
  });

  if (!canManageFull) {
    return <div>{t('app.noPermission')}</div>;
  }

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>{t('webSettings.nav.modules')}</Title>
        <Text c="dimmed" size="sm">{t('webSettings.modules.subtitle')}</Text>
      </div>
      <Alert color="blue" variant="light">{t('webSettings.modules.locked')}</Alert>
      <Card withBorder padding="md" radius="md">
        <Stack gap={6}>
          <Group justify="space-between">
            <Text fw={600} size="sm">{t('webSettings.modules.areasTitle')}</Text>
            <Badge variant="light">
              {t('webSettings.modules.workspaceType')}:{' '}
              {userProfile?.orgModules?.workspaceType === 'colony'
                ? t('webSettings.modules.typeColony')
                : t('webSettings.modules.typeBusiness')}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed">{t('webSettings.modules.areasHelp')}</Text>
          {offAreas.length === 0 ? (
            <Text size="sm">{t('webSettings.modules.allAreasOn')}</Text>
          ) : (
            <Group gap={6}>
              <Text size="sm">{t('webSettings.modules.areasOff')}</Text>
              {offAreas.map((k) => (
                <Badge key={k} color="gray" variant="outline">{k}</Badge>
              ))}
            </Group>
          )}
        </Stack>
      </Card>
      {canManageFull && (
      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start">
            <div>
              <Text fw={600} size="sm">{t('webSettings.modules.enq')}</Text>
              <Text size="xs" c="dimmed">
                {t('webSettings.modules.enqHelp')}
              </Text>
            </div>
            <Checkbox
              label={productEnquiriesEnabled ? t('webSettings.modules.enabled') : t('webSettings.modules.disabled')}
              checked={productEnquiriesEnabled}
              readOnly
              disabled
            />
          </Group>
          {productEnquiriesEnabled && (
            <Stack gap="xs">
              <TextInput
                label={t('webSettings.modules.unit')}
                description={t('webSettings.modules.unitHelp')}
                placeholder={t('webSettings.modules.unitPh')}
                value={enquiryDefaultUnit}
                onChange={(e) => setEnquiryDefaultUnit(e.currentTarget.value)}
              />
              <TextInput
                label={t('webSettings.modules.aiInstr')}
                description={t('webSettings.modules.aiInstrHelp')}
                placeholder={t('webSettings.modules.aiInstrPh')}
                value={enquiryAiInstructions}
                onChange={(e) => setEnquiryAiInstructions(e.currentTarget.value)}
              />
              <Group justify="flex-end">
                <Button
                  size="xs"
                  variant="light"
                  loading={saveProductEnquiriesConfigMutation.isPending}
                  onClick={() => saveProductEnquiriesConfigMutation.mutate()}
                >
                  {t('webSettings.modules.saveEnq')}
                </Button>
              </Group>
            </Stack>
          )}
          <Text size="xs" c="dimmed">
            {t('webSettings.modules.pool', { n: sourcingAgentCount })}
          </Text>
        </Stack>
      </Card>
      )}

      {canManageFull && (
      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <div>
            <Text fw={600} size="sm">{t('webSettings.modules.opsExtras')}</Text>
            <Text size="xs" c="dimmed">
              {t('webSettings.modules.opsHelp')}
            </Text>
          </div>
          <Checkbox
            label={t('webSettings.modules.lookup')}
            description={t('webSettings.modules.lookupHelp')}
            checked={opsFormsLookupOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.pull')}
            description={t('webSettings.modules.pullHelp')}
            checked={opsFormsLookupAnswerPullOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.health')}
            description={t('webSettings.modules.healthHelp')}
            checked={opsFormsHealthOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.widgets')}
            description={t('webSettings.modules.widgetsHelp')}
            checked={opsFormsWidgetsOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.inherit')}
            description={t('webSettings.modules.inheritHelp')}
            checked={opsFormsGroupInheritOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.creatable')}
            description={t('webSettings.modules.creatableHelp')}
            checked={opsFormsCreatableSelectOn}
            readOnly
            disabled
          />
        </Stack>
      </Card>
      )}

      {canManageFull && (
      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <div>
            <Text fw={600} size="sm">{t('webSettings.modules.opsExtras')}</Text>
            <Text size="xs" c="dimmed">
              {t('webSettings.modules.flowsHelp')}
            </Text>
          </div>
          <Checkbox
            label={t('webSettings.modules.selectOther')}
            description={t('webSettings.modules.selectOtherHelp')}
            checked={opsFlowsSelectOtherOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.formula')}
            description={t('webSettings.modules.formulaHelp', { example: '{length} * {width}' })}
            checked={opsFlowsFormulaOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.tristate')}
            description={t('webSettings.modules.tristateHelp')}
            checked={opsFlowsTristateOn}
            readOnly
            disabled
          />
          <Checkbox
            label={t('webSettings.modules.datetime')}
            description={t('webSettings.modules.datetimeHelp')}
            checked={opsFlowsDatetimeOn}
            readOnly
            disabled
          />
        </Stack>
      </Card>
      )}
    </Stack>
  );
}
