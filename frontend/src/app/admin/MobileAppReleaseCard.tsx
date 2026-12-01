'use client';

import { useState } from 'react';
import {
  Button,
  Card,
  FileInput,
  Group,
  NumberInput,
  Progress,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import dayjs from 'dayjs';
import type { AxiosProgressEvent } from 'axios';
import api from '@/utils/api';

interface MobileAppRelease {
  buildNumber: number;
  versionName: string;
  sizeBytes: number;
  notes: string;
  uploadedAt: string;
}

const QUERY_KEY = ['admin-mobile-app-release'];

/** "Leadhood-1.0.0+32-signed.apk" → { version: '1.0.0', build: 32 } */
function parseApkName(name: string) {
  const m = name.match(/(\d+\.\d+\.\d+)\+(\d+)/);
  return m ? { version: m[1], build: Number(m[2]) } : null;
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Publish a signed APK. Phones on an older build see "Update available"
 * in the app and install it without the Play Store.
 */
export default function MobileAppReleaseCard() {
  const queryClient = useQueryClient();
  const { data } = useQuery<{ release: MobileAppRelease | null }>({
    queryKey: QUERY_KEY,
    queryFn: () => api.get('/admin/mobile-app-release'),
    retry: false,
  });
  const current = data?.release ?? null;

  const [file, setFile] = useState<File | null>(null);
  const [build, setBuild] = useState<number | string>('');
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [uploadStage, setUploadStage] = useState<'preparing' | 'uploading' | 'publishing'>('preparing');
  const [uploadPercent, setUploadPercent] = useState<number | null>(0);

  const pick = (f: File | null) => {
    setFile(f);
    const parsed = f ? parseApkName(f.name) : null;
    if (parsed) {
      setBuild(parsed.build);
      setVersion(parsed.version);
    }
  };

  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Choose the APK first');
      setUploadStage('preparing');
      setUploadPercent(0);
      const fileData = await toBase64(file);
      setUploadStage('uploading');
      return api.post('/admin/mobile-app-release', {
        fileData,
        buildNumber: Number(build),
        versionName: version.trim() || undefined,
        notes: notes.trim() || undefined,
      }, {
        onUploadProgress: ({ loaded, total }: AxiosProgressEvent) => {
          const percent = total ? Math.min(100, Math.floor((loaded / total) * 100)) : null;
          setUploadPercent(percent);
          setUploadStage(total && loaded >= total ? 'publishing' : 'uploading');
        },
      });
    },
    onSuccess: () => {
      notifications.show({
        color: 'primary',
        title: 'Update published',
        message: `Phones below build ${build} will be offered it when they open the app.`,
      });
      setFile(null);
      setNotes('');
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        title: 'Upload failed',
        message: err?.response?.data?.message || err?.message || 'Please try again',
      }),
  });

  const buildOk = Number(build) > 0 && (!current || Number(build) >= current.buildNumber);
  const uploadLabel = uploadStage === 'preparing'
    ? 'Preparing APK…'
    : uploadStage === 'publishing'
      ? 'Publishing update…'
      : `Uploading APK${uploadPercent === null ? '…' : ` · ${uploadPercent}%`}`;

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack gap="sm">
        <div>
          <Title order={4}>In-app update (APK)</Title>
          <Text size="sm" c="dimmed">
            Upload the signed APK. Phones on an older build get &quot;Update
            available&quot; inside Leadhood and install it directly.
          </Text>
        </div>
        <Text size="sm">
          {current
            ? `Published: build ${current.buildNumber}${current.versionName ? ` (${current.versionName})` : ''} · ${Math.round(current.sizeBytes / (1024 * 1024))} MB · ${dayjs(current.uploadedAt).format('D MMM, h:mm A')}`
            : 'Nothing published yet.'}
        </Text>
        <FileInput
          label="APK file"
          placeholder="Leadhood-1.0.0+32-signed.apk"
          accept=".apk,application/vnd.android.package-archive"
          value={file}
          onChange={pick}
          disabled={upload.isPending}
          clearable
        />
        <Group grow>
          <NumberInput
            label="Build number"
            description="The number after + in the file name"
            value={build}
            onChange={setBuild}
            disabled={upload.isPending}
            min={1}
            error={
              current && Number(build) > 0 && Number(build) < current.buildNumber
                ? `Older than published build ${current.buildNumber}`
                : undefined
            }
          />
          <Textarea
            label="What's new (shown to agents)"
            value={notes}
            onChange={(e) => setNotes(e.currentTarget.value)}
            disabled={upload.isPending}
            autosize
            minRows={1}
            maxLength={1000}
          />
        </Group>
        {upload.isPending && (
          <Stack gap="xs">
            <Text size="sm" role="status" aria-live="polite">
              {uploadLabel}
            </Text>
            <Progress
              value={uploadStage === 'uploading' && uploadPercent !== null ? uploadPercent : 100}
              animated={uploadStage !== 'uploading' || uploadPercent === null}
              aria-label={uploadLabel}
              radius="xl"
            />
            {uploadStage === 'publishing' && (
              <Text size="xs" c="dimmed">
                Upload complete. Waiting for the server to publish the update.
              </Text>
            )}
          </Stack>
        )}
        <Group justify="flex-end">
          <Button
            onClick={() => upload.mutate()}
            loading={upload.isPending}
            disabled={!file || !buildOk}
          >
            Publish update
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
