'use client';

import React, { useState } from 'react';
import { Badge, Button, Card, Group, Stack, Text, TextInput } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OpsFormsService } from '@/services/operations.service';
import { useT } from '@/i18n/app';

const money = (n: number) => `₹ ${Math.round(n).toLocaleString('en-IN')}`;

/** Godowns / sites. Stock, use and purchases happen at one; the default takes the rest. */
export function OpsStockLocations() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const locations = useQuery({ queryKey: ['ops-stock-locations'], queryFn: () => OpsFormsService.stockLocations() });
  const save = async (body: { id?: string; name?: string; isDefault?: boolean; archived?: boolean }) => {
    try {
      await OpsFormsService.saveStockLocation(body);
      queryClient.invalidateQueries({ queryKey: ['ops-stock-locations'] });
      return true;
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
      return false;
    }
  };
  return (
    <Card withBorder p="sm">
      <Text fw={600}>{t('webWork.opsUi.stLocationsTitle')}</Text>
      <Text size="xs" c="dimmed" mb="sm">
        {t('webWork.opsUi.stLocationsHint')}
      </Text>
      <Stack gap={6}>
        {(locations.data ?? [])
          .filter((l) => !l.archivedAt)
          .map((l) => (
            <Group key={l.id} justify="space-between" wrap="nowrap">
              <Text size="sm">
                {l.name}{' '}
                {l.isDefault && (
                  <Badge size="xs" variant="light">
                    {t('webWork.opsUi.stDefault')}
                  </Badge>
                )}
                <Text span size="xs" c="dimmed">
                  {' '}
                  · {t('webWork.opsUi.stItemsCount', { n: l.items })} · {money(l.value)}
                </Text>
              </Text>
              <Group gap={4} wrap="nowrap">
                {!l.isDefault && (
                  <Button size="xs" variant="subtle" onClick={() => save({ id: l.id, isDefault: true })}>
                    {t('webWork.opsUi.stMakeDefault')}
                  </Button>
                )}
                {!l.isDefault && (
                  <Button size="xs" variant="subtle" color="danger" onClick={() => save({ id: l.id, archived: true })}>
                    {t('app.remove')}
                  </Button>
                )}
              </Group>
            </Group>
          ))}
        <Group align="flex-end">
          <TextInput placeholder={t('webWork.opsUi.stLocationHint')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <Button
            disabled={!name.trim()}
            onClick={async () => {
              if (await save({ name: name.trim() })) setName('');
            }}
          >
            {t('app.add')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
