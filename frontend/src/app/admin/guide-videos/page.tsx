'use client';

import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Autocomplete,
  Badge,
  Button,
  Card,
  FileInput,
  Group,
  Modal,
  NumberInput,
  Progress,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import axios, { type AxiosProgressEvent } from 'axios';
import { IconArrowDown, IconArrowUp, IconPencil, IconPlayerPlay, IconPlus, IconSchool, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { APP_LANGUAGE_OPTIONS } from '@/i18n/languages';
import { MCP_HINT_PAGES } from '@/components/mcp-hints/hints';
import { APP_GUIDE_SCREENS, GUIDE_CHAPTERS, WEB_SECTION_GUIDE_KEYS } from '@/components/guide-videos/screens';
import { formatGuideDuration } from '@/components/guide-videos/GuideVideosButton';
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../components/ui';

interface AdminGuideVideo {
  id: string;
  featureKey: string;
  platform: 'web' | 'app';
  language: string;
  title: string;
  description: string | null;
  chapter: string;
  sortOrder: number;
  durationSeconds: number | null;
  sizeBytes: number | null;
  videoUrl: string | null;
  posterUrl: string | null;
}

interface UploadLink {
  storageKey: string;
  uploadUrl: string;
  contentType: string;
  direct: boolean;
  apiUploadUrl: string;
  apiContentType: string;
}

const QUERY_KEY = ['admin-guide-videos'];
const LANG_DATA = APP_LANGUAGE_OPTIONS.map((o) => ({ value: o.value, label: `${o.label} (${o.value})` }));
const langLabel = (v: string) => APP_LANGUAGE_OPTIONS.find((o) => o.value === v)?.label ?? v;

/** Length of a local video file in seconds (read by the browser), or null. */
function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(v.duration) ? Math.round(v.duration) : null);
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    v.src = url;
  });
}

/** Upload link → PUT straight to the bucket; on a network / CORS failure, PUT through our API. */
async function uploadFile(
  file: File,
  kind: 'video' | 'poster',
  platform: string,
  onProgress: (pct: number) => void,
): Promise<string> {
  const contentType = file.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg');
  const link = await api.post<UploadLink>('/admin/guide-videos/upload-link', {
    kind,
    platform,
    contentType,
    sizeBytes: file.size,
  });
  const progress = (e: AxiosProgressEvent) => e.total && onProgress(Math.round((e.loaded / e.total) * 100));
  try {
    await axios.put(link.uploadUrl, file, { headers: { 'Content-Type': link.contentType }, onUploadProgress: progress });
  } catch (err) {
    if (!link.direct) throw err;
    await axios.put(link.apiUploadUrl, file, { headers: { 'Content-Type': link.apiContentType }, onUploadProgress: progress });
  }
  return link.storageKey;
}

type FormState = {
  featureKey: string;
  platform: string;
  language: string;
  title: string;
  description: string;
  chapter: string;
  durationSeconds: number | '';
  video: File | null;
  poster: File | null;
};

const EMPTY_FORM: FormState = {
  featureKey: '',
  platform: 'web',
  language: 'english',
  title: '',
  description: '',
  chapter: 'overview',
  durationSeconds: '',
  video: null,
  poster: null,
};

function GuideVideoForm({ initial, onClose }: { initial: AdminGuideVideo | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>(
    initial
      ? {
          ...EMPTY_FORM,
          featureKey: initial.featureKey,
          platform: initial.platform,
          language: initial.language,
          title: initial.title,
          description: initial.description ?? '',
          chapter: initial.chapter,
          durationSeconds: initial.durationSeconds ?? '',
        }
      : EMPTY_FORM,
  );
  const [pct, setPct] = useState<number | null>(null);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const keyOptions = useMemo(
    () =>
      form.platform === 'app'
        ? APP_GUIDE_SCREENS.map((s) => s.key)
        : [...Object.keys(MCP_HINT_PAGES).filter((k) => !MCP_HINT_PAGES[k].same), ...WEB_SECTION_GUIDE_KEYS],
    [form.platform],
  );

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        featureKey: form.featureKey.trim(),
        platform: form.platform,
        language: form.language,
        title: form.title.trim(),
        description: form.description.trim(),
        chapter: form.chapter.trim() || 'overview',
        durationSeconds: form.durationSeconds === '' ? null : form.durationSeconds,
      };
      if (form.video) {
        setPct(0);
        body.videoKey = await uploadFile(form.video, 'video', form.platform, setPct);
      }
      if (form.poster) body.posterKey = await uploadFile(form.poster, 'poster', form.platform, () => undefined);
      return initial ? api.patch(`/admin/guide-videos/${initial.id}`, body) : api.post('/admin/guide-videos', body);
    },
    onSuccess: () => {
      notifications.show({ color: 'green', message: initial ? 'Guide video saved.' : 'Guide video published.' });
      qc.invalidateQueries({ queryKey: QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['guide-videos-available'] });
      onClose();
    },
    onError: (err: unknown) => {
      setPct(null);
      notifications.show({ color: 'red', message: (err as Error)?.message || 'Could not save the guide video.' });
    },
  });

  const ready = form.featureKey.trim() && form.title.trim() && (initial || form.video);
  return (
    <Stack gap="sm">
      <Group grow wrap="wrap">
        <Select label="Platform" data={[{ value: 'web', label: 'Web (recorded on the web)' }, { value: 'app', label: 'App (recorded in the phone app)' }]} value={form.platform} onChange={(v) => set('platform', v || 'web')} allowDeselect={false} />
        <Select label="Language" data={LANG_DATA} value={form.language} onChange={(v) => set('language', v || 'english')} allowDeselect={false} searchable />
      </Group>
      <Autocomplete
        label={form.platform === 'app' ? 'App screen' : 'Web page'}
        description={form.platform === 'app' ? 'Screen key, e.g. app.video-studio' : 'Dashboard route as in the MCP hints, e.g. /dashboard/social/studio'}
        data={keyOptions}
        value={form.featureKey}
        onChange={(v) => set('featureKey', v)}
        limit={30}
        required
      />
      <TextInput label="Title" description="In the video's language" value={form.title} onChange={(e) => set('title', e.currentTarget.value)} maxLength={160} required />
      <Textarea label="Short description" value={form.description} onChange={(e) => set('description', e.currentTarget.value)} autosize minRows={2} maxLength={2000} />
      <Group grow wrap="wrap">
        <Autocomplete label="Chapter" data={GUIDE_CHAPTERS} value={form.chapter} onChange={(v) => set('chapter', v.toLowerCase())} />
        <NumberInput label="Length (seconds)" value={form.durationSeconds} onChange={(v) => set('durationSeconds', typeof v === 'number' ? v : '')} min={0} />
      </Group>
      <FileInput
        label={initial ? 'Replace the video (optional)' : 'Video'}
        description="MP4 (best), WebM or MOV, up to 500 MB"
        accept="video/mp4,video/webm,video/quicktime"
        value={form.video}
        onChange={async (f) => {
          set('video', f);
          if (f) {
            const d = await readDuration(f);
            if (d) set('durationSeconds', d);
          }
        }}
        clearable
        required={!initial}
      />
      <FileInput label="Poster image (optional)" accept="image/jpeg,image/png,image/webp" value={form.poster} onChange={(f) => set('poster', f)} clearable />
      {pct !== null ? <Progress value={pct} animated /> : null}
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!ready}>
          {initial ? 'Save' : 'Publish'}
        </Button>
      </Group>
    </Stack>
  );
}

export default function GuideVideosAdminPage() {
  const qc = useQueryClient();
  const [platform, setPlatform] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<AdminGuideVideo | 'new' | null>(null);
  const [playing, setPlaying] = useState<AdminGuideVideo | null>(null);
  const [deleting, setDeleting] = useState<AdminGuideVideo | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [...QUERY_KEY, platform, language],
    queryFn: async () => {
      const res = await api.get<{ videos: AdminGuideVideo[] }>('/admin/guide-videos', {
        platform: platform || undefined,
        language: language || undefined,
      });
      return res?.videos ?? [];
    },
  });
  const videos = useMemo(
    () => (data ?? []).filter((v) => !search.trim() || `${v.featureKey} ${v.title}`.toLowerCase().includes(search.trim().toLowerCase())),
    [data, search],
  );

  const reorder = useMutation({
    mutationFn: (items: string[]) => api.post('/admin/guide-videos/reorder', { items }),
    onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/guide-videos/${id}`),
    onSuccess: () => {
      notifications.show({ color: 'green', message: 'Guide video deleted.' });
      setDeleting(null);
      qc.invalidateQueries({ queryKey: QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['guide-videos-available'] });
    },
  });

  /** Move a video up / down among the videos of the same page, platform and language. */
  const move = (v: AdminGuideVideo, dir: -1 | 1) => {
    const group = (data ?? [])
      .filter((x) => x.featureKey === v.featureKey && x.platform === v.platform && x.language === v.language)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const i = group.findIndex((x) => x.id === v.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= group.length) return;
    [group[i], group[j]] = [group[j], group[i]];
    reorder.mutate(group.map((x) => x.id));
  };

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconSchool size={22} />}
        title="Guide videos"
        description='"How it works" tutorials. Members see a How it works button on every page or app screen that has videos, in their language (or the closest one). Agents can publish with the MCP tools create_guide_video_upload and add_guide_video.'
        actions={<Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>Add video</Button>}
      />
      <Card withBorder radius="md" p="sm">
        <Group gap="sm" wrap="wrap">
          <Select placeholder="All platforms" data={[{ value: 'web', label: 'Web' }, { value: 'app', label: 'App' }]} value={platform} onChange={setPlatform} clearable w={160} />
          <Select placeholder="All languages" data={LANG_DATA} value={language} onChange={setLanguage} clearable searchable w={220} />
          <TextInput placeholder="Search page or title" value={search} onChange={(e) => setSearch(e.currentTarget.value)} style={{ flex: 1, minWidth: 180 }} />
        </Group>
      </Card>

      {isLoading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorBlock error={error} onRetry={() => refetch()} />
      ) : !videos.length ? (
        <EmptyState icon={<IconSchool size={28} />} title="No guide videos yet" hint="Add the first one, or publish from an AI with the guide video MCP tools." />
      ) : (
        <Card withBorder radius="md" p={0}>
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Page / screen</Table.Th>
                  <Table.Th>Title</Table.Th>
                  <Table.Th>Platform</Table.Th>
                  <Table.Th>Language</Table.Th>
                  <Table.Th>Chapter</Table.Th>
                  <Table.Th>Length</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {videos.map((v) => (
                  <Table.Tr key={v.id}>
                    <Table.Td><Text size="xs" ff="monospace">{v.featureKey}</Text></Table.Td>
                    <Table.Td><Text size="sm" fw={500}>{v.title}</Text></Table.Td>
                    <Table.Td><Badge variant="light" color={v.platform === 'web' ? 'blue' : 'grape'}>{v.platform}</Badge></Table.Td>
                    <Table.Td><Text size="sm">{langLabel(v.language)}</Text></Table.Td>
                    <Table.Td><Text size="sm">{v.chapter}</Text></Table.Td>
                    <Table.Td><Text size="sm">{formatGuideDuration(v.durationSeconds)}</Text></Table.Td>
                    <Table.Td>
                      <Group gap={2} wrap="nowrap" justify="flex-end">
                        <Tooltip label="Play"><ActionIcon variant="subtle" onClick={() => setPlaying(v)} disabled={!v.videoUrl} aria-label="Play"><IconPlayerPlay size={16} /></ActionIcon></Tooltip>
                        <Tooltip label="Move up"><ActionIcon variant="subtle" onClick={() => move(v, -1)} aria-label="Move up"><IconArrowUp size={16} /></ActionIcon></Tooltip>
                        <Tooltip label="Move down"><ActionIcon variant="subtle" onClick={() => move(v, 1)} aria-label="Move down"><IconArrowDown size={16} /></ActionIcon></Tooltip>
                        <Tooltip label="Edit"><ActionIcon variant="subtle" onClick={() => setEditing(v)} aria-label="Edit"><IconPencil size={16} /></ActionIcon></Tooltip>
                        <Tooltip label="Delete"><ActionIcon variant="subtle" color="red" onClick={() => setDeleting(v)} aria-label="Delete"><IconTrash size={16} /></ActionIcon></Tooltip>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}

      <Modal opened={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add guide video' : 'Edit guide video'} size="lg">
        {editing ? <GuideVideoForm key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      </Modal>

      <Modal opened={!!playing} onClose={() => setPlaying(null)} title={playing?.title} size="xl">
        {playing?.videoUrl ? (
          <video src={playing.videoUrl} poster={playing.posterUrl ?? undefined} controls autoPlay playsInline style={{ width: '100%', maxHeight: '70vh', background: 'var(--color-overlay-media)' }} />
        ) : null}
      </Modal>

      <Modal opened={!!deleting} onClose={() => setDeleting(null)} title="Delete guide video?">
        <Stack gap="sm">
          <Text size="sm">
            &quot;{deleting?.title}&quot; ({deleting?.featureKey}, {deleting?.platform}, {deleting ? langLabel(deleting.language) : ''}) and its file will be deleted for every member. This cannot be undone.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button color="red" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>Delete</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
