'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  Chip,
  FileButton,
  Group,
  Loader,
  MultiSelect,
  PasswordInput,
  Slider,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMusic, IconPlus, IconSearch, IconTrash, IconUpload } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { LOOK_LABEL } from './LookCards';
import type { VideoLook } from '@/services/videos.service';

type Track = {
  id: string;
  name: string;
  url: string;
  looks: string[];
  seconds: number | null;
  source?: string;
  license?: string | null;
  creator?: string | null;
  pageUrl?: string | null;
};
type MusicView = {
  enabled: boolean;
  volume: number;
  tracks: Track[];
  looks: string[];
  moods: { id: string; looks: string[] }[];
  freesoundConnected: boolean;
};
type Result = {
  source: 'openverse' | 'freesound';
  id: string;
  title: string;
  creator: string | null;
  license: string;
  seconds: number | null;
  previewUrl: string;
  pageUrl: string | null;
};

const KEY = ['video-music'];
const MOOD_QUERY: Record<string, string> = {
  elegant: 'elegant piano',
  upbeat: 'upbeat background music',
  corporate: 'corporate background music',
  warm: 'acoustic guitar',
  cinematic: 'cinematic ambient music',
  indian: 'indian sitar',
};
/** Where a track came from, as the owner reads it. */
const SOURCE_KEY: Record<string, AppKey> = {
  freesound: 'webVideo.music.src.freesound',
  openverse: 'webVideo.music.src.openverse',
  upload: 'webVideo.music.src.upload',
};
const secs = (n: number | null) => (n == null ? '' : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`);
const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]+,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** Video design → Music: free CC0 music search, the org's tracks per look, volume, own uploads. */
export function VideoMusicSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<MusicView>('/videos/music') });
  const set = (v: MusicView) => qc.setQueryData(KEY, v);
  const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Result[] | null>(null);
  const [freesoundKey, setFreesoundKey] = useState('');

  const update = useMutation({ mutationFn: (patch: Record<string, unknown>) => api.patch<MusicView>('/videos/music', patch), onSuccess: set, onError });
  const search = useMutation({
    mutationFn: (q: string) => api.get<Result[]>('/videos/music/search', { q }),
    onSuccess: (r) => setResults(r),
    onError,
  });
  const add = useMutation({
    mutationFn: (r: Result & { looks?: string[] }) => api.post<MusicView>('/videos/music/import', r),
    onSuccess: (v) => {
      set(v);
      notifications.show({ color: 'success', message: t('webVideo.music.added') });
    },
    onError,
  });
  const starter = useMutation({
    mutationFn: () => api.post<MusicView & { added: string[] }>('/videos/music/starter', {}),
    onSuccess: (v) => {
      set(v);
      notifications.show({ color: v.added.length ? 'success' : 'warning', message: t('webVideo.music.starterDone', { n: v.added.length }) });
    },
    onError,
  });
  const upload = useMutation({
    mutationFn: async (file: File) =>
      api.post<MusicView>('/videos/music/tracks', { fileName: file.name, mimeType: file.type || 'audio/mpeg', fileData: await toBase64(file) }),
    onSuccess: set,
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete<MusicView>(`/videos/music/tracks/${id}`), onSuccess: set, onError });
  const saveKey = useMutation({
    mutationFn: (key: string | null) => api.put<MusicView>('/videos/music/freesound-key', { key }),
    onSuccess: (v) => {
      set(v);
      setFreesoundKey('');
      notifications.show({ color: 'success', message: t('webVideo.music.keySaved') });
    },
    onError,
  });

  if (!data) return <Loader size="sm" />;
  const lookOptions = data.looks.map((l) => ({ value: l, label: t(LOOK_LABEL[l as VideoLook] ?? (l as AppKey)) }));
  const inLibrary = new Set(data.tracks.map((x) => x.pageUrl).filter(Boolean));

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Group gap={6}>
          <IconMusic size={18} />
          <Text size="sm" fw={600}>{t('webVideo.music.title')}</Text>
        </Group>
        <Switch disabled={!canEdit} checked={data.enabled} onChange={(e) => update.mutate({ enabled: e.currentTarget.checked })} label={t('webVideo.music.on')} />
      </Group>
      <Text size="xs" c="dimmed">{t('webVideo.music.help')}</Text>
      <div>
        <Text size="xs" fw={500}>{t('webVideo.music.volume', { n: Math.round(data.volume * 100) })}</Text>
        <Slider
          disabled={!canEdit}
          min={5}
          max={100}
          step={5}
          defaultValue={Math.round(data.volume * 100)}
          onChangeEnd={(v) => update.mutate({ volume: v / 100 })}
          label={(v) => `${v}%`}
        />
      </div>

      {/* The org's tracks */}
      {data.tracks.length === 0 ? (
        <Card withBorder radius="sm" p="sm">
          <Text size="sm">{t('webVideo.music.empty')}</Text>
          {canEdit && (
            <Button mt="xs" size="xs" leftSection={<IconPlus size={14} />} loading={starter.isPending} onClick={() => starter.mutate()}>
              {t('webVideo.music.starter')}
            </Button>
          )}
        </Card>
      ) : (
        <Stack gap={6}>
          {data.tracks.map((tr) => (
            <Card key={tr.id} withBorder radius="sm" p="xs">
              <Group justify="space-between" wrap="nowrap" gap="xs">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <Group gap={6} wrap="nowrap">
                    <Text size="sm" fw={500} truncate>{tr.name}</Text>
                    {tr.seconds != null && <Text size="xs" c="dimmed">{secs(tr.seconds)}</Text>}
                    {tr.source !== 'upload' && (
                      <Badge size="xs" variant="light" color="success">{(tr.license || 'cc0').toUpperCase()}</Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed" truncate>
                    {t(SOURCE_KEY[tr.source || 'upload'] ?? 'webVideo.music.src.upload')}
                    {tr.creator ? ` · ${t('webVideo.music.by', { name: tr.creator })}` : ''}
                    {tr.pageUrl && (
                      <>
                        {' · '}
                        <Anchor href={tr.pageUrl} target="_blank" rel="noreferrer" size="xs">{t('webVideo.music.openPage')}</Anchor>
                      </>
                    )}
                  </Text>
                </div>
                {canEdit && (
                  <ActionIcon variant="subtle" color="danger" aria-label={t('app.delete')} loading={remove.isPending && remove.variables === tr.id} onClick={() => remove.mutate(tr.id)}>
                    <IconTrash size={14} />
                  </ActionIcon>
                )}
              </Group>
              <audio src={tr.url} controls preload="none" style={{ width: '100%', height: 32, marginTop: 6 }} />
              <MultiSelect
                mt={4}
                size="xs"
                disabled={!canEdit}
                placeholder={t('webVideo.music.anyLook')}
                data={lookOptions}
                value={tr.looks}
                onChange={(v) => update.mutate({ trackLooks: { [tr.id]: v } })}
              />
            </Card>
          ))}
        </Stack>
      )}

      {/* Free CC0 music search */}
      {canEdit && (
        <Card withBorder radius="sm" p="sm">
          <Text size="sm" fw={500}>{t('webVideo.music.find')}</Text>
          <Text size="xs" c="dimmed" mb="xs">{t('webVideo.music.findHelp')}</Text>
          <Group gap={6} mb="xs">
            {data.moods.map((m) => (
              <Chip
                key={m.id}
                size="xs"
                checked={query === MOOD_QUERY[m.id]}
                onChange={() => {
                  setQuery(MOOD_QUERY[m.id]);
                  search.mutate(MOOD_QUERY[m.id]);
                }}
              >
                {t(`webVideo.music.mood.${m.id}` as AppKey)}
              </Chip>
            ))}
          </Group>
          <Group gap="xs" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              size="xs"
              placeholder={t('webVideo.music.searchPh')}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => e.key === 'Enter' && query.trim() && search.mutate(query.trim())}
            />
            <Button size="xs" leftSection={<IconSearch size={14} />} loading={search.isPending} disabled={!query.trim()} onClick={() => search.mutate(query.trim())}>
              {t('webVideo.music.search')}
            </Button>
          </Group>
          {results && (
            <Stack gap={6} mt="xs">
              {results.length === 0 && <Text size="xs" c="dimmed">{t('webVideo.music.noResults')}</Text>}
              {results.slice(0, 12).map((r) => (
                <div key={`${r.source}-${r.id}`}>
                  <Group justify="space-between" wrap="nowrap" gap="xs">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Text size="xs" truncate>
                        <b>{r.title}</b> {r.seconds != null ? `· ${secs(r.seconds)}` : ''}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {t(SOURCE_KEY[r.source])} · {r.license.toUpperCase()}
                        {r.creator ? ` · ${t('webVideo.music.by', { name: r.creator })}` : ''}
                        {r.pageUrl && (
                          <>
                            {' · '}
                            <Anchor href={r.pageUrl} target="_blank" rel="noreferrer" size="xs">{t('webVideo.music.openPage')}</Anchor>
                          </>
                        )}
                      </Text>
                    </div>
                    <Button
                      size="compact-xs"
                      variant="light"
                      disabled={Boolean(r.pageUrl && inLibrary.has(r.pageUrl))}
                      loading={add.isPending && add.variables?.id === r.id}
                      onClick={() => add.mutate(r)}
                    >
                      {r.pageUrl && inLibrary.has(r.pageUrl) ? t('webVideo.music.inLibrary') : t('webVideo.music.add')}
                    </Button>
                  </Group>
                  <audio src={r.previewUrl} controls preload="none" style={{ width: '100%', height: 28 }} />
                </div>
              ))}
            </Stack>
          )}
          <Group mt="sm" gap="xs">
            <FileButton accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/ogg" onChange={(f) => f && upload.mutate(f)}>
              {(props) => (
                <Button {...props} size="xs" variant="default" leftSection={<IconUpload size={14} />} loading={upload.isPending}>
                  {t('webVideo.music.upload')}
                </Button>
              )}
            </FileButton>
            {data.tracks.length > 0 && (
              <Button size="xs" variant="subtle" loading={starter.isPending} onClick={() => starter.mutate()}>
                {t('webVideo.music.starter')}
              </Button>
            )}
          </Group>
          <Text size="xs" c="dimmed" mt={4}>{t('webVideo.music.uploadHelp')}</Text>
          <Group mt="sm" gap="xs" align="flex-end" wrap="nowrap">
            <PasswordInput
              style={{ flex: 1 }}
              size="xs"
              label={t('webVideo.music.freesound')}
              description={data.freesoundConnected ? t('webVideo.music.freesoundOn') : t('webVideo.music.freesoundHelp')}
              placeholder={data.freesoundConnected ? '••••••••' : ''}
              value={freesoundKey}
              onChange={(e) => setFreesoundKey(e.currentTarget.value)}
            />
            <Button size="xs" variant="light" loading={saveKey.isPending} disabled={!freesoundKey.trim()} onClick={() => saveKey.mutate(freesoundKey.trim())}>
              {t('app.save')}
            </Button>
            {data.freesoundConnected && (
              <Button size="xs" variant="subtle" color="danger" onClick={() => saveKey.mutate(null)}>
                {t('app.remove')}
              </Button>
            )}
          </Group>
        </Card>
      )}
    </Stack>
  );
}
