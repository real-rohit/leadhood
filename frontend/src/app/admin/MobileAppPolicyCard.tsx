'use client';

import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';

interface MobileAppPolicy {
  allowedVersionCodes: number[];
  minBuildNumber: number;
  playStoreUrl: string;
}

const QUERY_KEY = ['admin-mobile-app-policy'];

/**
 * Which mobile app builds may open — one app binary serves every
 * organization, so this is set once here, not per org.
 */
export default function MobileAppPolicyCard() {
  const queryClient = useQueryClient();
  const { data: policy, isLoading, isError, refetch } = useQuery<MobileAppPolicy>({
    queryKey: QUERY_KEY,
    queryFn: () => api.get('/admin/mobile-app-policy'),
    retry: false,
  });

  const [codes, setCodes] = useState<string[]>([]);
  const [minBuild, setMinBuild] = useState<number | string>(12);
  const [playStoreUrl, setPlayStoreUrl] = useState('');

  useEffect(() => {
    if (!policy) return;
    setCodes((policy.allowedVersionCodes || []).map((n) => String(n)));
    setMinBuild(policy.minBuildNumber || 12);
    setPlayStoreUrl(policy.playStoreUrl || '');
  }, [policy]);

  const save = useMutation({
    mutationFn: () =>
      api.put('/admin/mobile-app-policy', {
        allowedVersionCodes: codes
          .map((v) => Number(String(v).trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
          .map((n) => Math.floor(n)),
        minBuildNumber: Number(minBuild) || 12,
        playStoreUrl: playStoreUrl.trim(),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      notifications.show({
        color: 'primary',
        message: 'Working app versions saved for all organizations',
      });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: 'Could not save',
        message: err?.response?.data?.message || err?.message || 'Try again',
      });
    },
  });

  return (
    <Card radius="md" padding="lg">
      <Title order={3} mb="xs">
        Mobile app versions
      </Title>
      <Text size="sm" c="dimmed" mb="md">
        Applies to every organization. Agents can open the app only on these
        builds. Keep more than one during a Play Store / OTA rollout.
      </Text>
      {isError && <Group mb="md">
        <Text size="sm" c="danger">Could not load the platform mobile policy.</Text>
        <Button variant="light" size="xs" onClick={() => void refetch()}>Retry</Button>
      </Group>}
      <Stack gap="md">
        <TagsInput
          label="Working version codes"
          description="Example: 23, 24. Empty list = any build at or above the minimum."
          placeholder="Add a versionCode and press Enter"
          value={codes}
          onChange={setCodes}
          splitChars={[',', ' ']}
          disabled={isLoading || isError}
        />
        <Group gap="xs" wrap="wrap">
          {codes.length === 0 ? (
            <Badge variant="light" color="neutral">
              Using minimum build only
            </Badge>
          ) : (
            codes.map((c) => (
              <Badge key={c} variant="light" color="primary">
                {c}
              </Badge>
            ))
          )}
        </Group>
        <NumberInput
          label="Minimum build (fallback)"
          description="Used when the working list is empty"
          value={minBuild}
          onChange={setMinBuild}
          min={1}
          disabled={isLoading || isError}
        />
        <TextInput
          label="Play Store URL"
          value={playStoreUrl}
          onChange={(e) => setPlayStoreUrl(e.currentTarget.value)}
          disabled={isLoading || isError}
        />
        <Group>
          <Button loading={save.isPending} disabled={!policy || isError} onClick={() => save.mutate()}>
            Save working versions
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
