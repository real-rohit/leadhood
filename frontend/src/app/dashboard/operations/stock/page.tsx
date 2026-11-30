'use client';

import React from 'react';
import { Card, Center, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { OpsFormsService } from '@/services/operations.service';
import { OpsStockDesk } from '@/components/operations/OpsStockDesk';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';

/** Stock: containers and units, filled from invoices and drawn down by use forms. */
export default function OperationsStockPage() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(Permission.MANAGE_OPERATIONS);
  const { data: forms, isLoading } = useQuery({
    queryKey: ['ops-forms'],
    queryFn: () => OpsFormsService.listForms(),
    enabled: canManage,
  });

  if (!canManage) {
    return (
      <Center h={300}>
        <Text c="dimmed">{t('app.noPermission')}</Text>
      </Center>
    );
  }
  return (
    <Stack gap="lg">
      <Title order={2}>{t('webWork.forms.tabStock')}</Title>
      {isLoading ? (
        <Center h={300}>
          <Loader />
        </Center>
      ) : (
        <Card withBorder p="0">
          <OpsStockDesk forms={forms ?? []} />
        </Card>
      )}
    </Stack>
  );
}
