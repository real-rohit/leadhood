'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  FileButton,
  Group,
  Image,
  Loader,
  Modal,
  NumberInput,
  Progress,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
} from '@mantine/core';
import { IconMicrophone, IconMovie, IconPhoto, IconPlayerPause, IconPlayerPlay, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

const P = 'webDiscoveryMedia';
const MAX_FILE_MB = 40;

type Kind = 'close_up' | 'in_use' | 'screenshot' | 'not_product';
type Verdict = 'same' | 'very_similar' | 'similar' | 'different';

type MediaSettings = {
  enabled: boolean;
  kindPreset: 'natural_stone' | 'general';
  kindDescriptions: Partial<Record<Kind, string>>;
  kindClassifier: 'decision' | 'vision';
  notProductMinConfidence: number;
  cropToProduct: boolean;
  readAttributes: boolean;
  candidates: number;
  verdictCandidates: number;
  photosPerCandidate: number;
  verdictBy: 'decision' | 'vision';
  visionModel: string;
  voiceCorrection: boolean;
  voiceAudioEmbedding: boolean;
  customerVideo: boolean;
  customerVideoFrames: number;
  productVideoFrames: number;
  productVideoDirect: boolean;
  defaultBudgetUsd: number;
};

type Candidate = {
  productId: string;
  name: string;
  verdict: Verdict;
  confidence: number;
  differences: { key: string; label: string; photo: string | null; lot: string | null }[];
  evidence: { vectorDistance: number | null; photosCompared: number; attributeAgreement: number | null; verdictBy: string | null };
};

type PhotoResult = {
  kind: { kind: Kind; confidence: number; by: string };
  searched: boolean;
  cropped: boolean;
  fragment: { attrs: { key: string; label: string; value: unknown; confidence: number }[] };
  candidates: Candidate[];
  excludedByStated: { productId: string; name: string; reason: string }[];
  wording: { mayClaimHave: boolean; hint: string };
  timings: { totalMs: number };
};

type TestResult = {
  liveForCustomers: boolean;
  photo: PhotoResult | null;
  voice: { transcript: string; correctedText: string; changes: { from: string; to: string }[]; audioSignal: { name: string; distance: number }[] | null } | null;
  video: { durationSec: number | null; framesSampled: number; framesWithProduct: number; frames: { atSec: number; kind: Kind }[]; photo: PhotoResult | null } | null;
  costUsd: number;
  ms: number;
};

type Run = {
  id: string;
  status: string;
  dryRun: boolean;
  total: number;
  processed: number;
  failed: number;
  estimatedUsd: number | null;
  spentUsd: number;
  budgetUsd: number;
  pauseReason: string | null;
  createdAt: string;
  summary: Record<string, unknown>;
};

const VERDICT_COLOR: Record<Verdict, string> = { same: 'success', very_similar: 'success', similar: 'warning', different: 'gray' };

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** Phone photos are shrunk in the browser so the request stays small. */
async function shrinkPhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * AI Orchestration → Product discovery → "Photo, voice note and video" (discovery engine v2,
 * package D4): settings of the media steps, a test box that shows kind, read attributes,
 * candidates and verdicts, and the product-video indexing runs.
 */
export function DiscoveryMediaPanel({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const err = (e: any) =>
    notifications.show({ color: 'danger', message: e?.response?.data?.message || e?.message || t('app.tryAgain') });

  const current = useQuery({
    queryKey: ['discovery-media-settings'],
    queryFn: () => api.get<{ settings: MediaSettings; engineV2On: boolean; ffmpeg: boolean }>('/products/discovery-media/settings'),
    enabled: canEdit,
  });
  const [form, setForm] = useState<MediaSettings | null>(null);
  useEffect(() => {
    if (current.data?.settings) setForm(current.data.settings);
  }, [current.data]);
  const set = <K extends keyof MediaSettings>(k: K, v: MediaSettings[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = useMutation({
    mutationFn: () => api.post('/products/discovery-media/settings', form),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['discovery-media-settings'] });
      notifications.show({ color: 'primary', message: t(`${P}.saved`) });
    },
    onError: err,
  });

  // ── test box ──
  const [photo, setPhoto] = useState<string | null>(null);
  const [audio, setAudio] = useState<{ name: string; data: string } | null>(null);
  const [video, setVideo] = useState<{ name: string; data: string } | null>(null);
  const [transcript, setTranscript] = useState('');
  const [statedColour, setStatedColour] = useState('');
  const [statedMax, setStatedMax] = useState<number | string>('');
  const pick = (kind: 'audio' | 'video') => async (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      notifications.show({ color: 'danger', message: t(`${P}.test.tooLarge`, { mb: MAX_FILE_MB }) });
      return;
    }
    const data = await readAsDataUrl(file);
    (kind === 'audio' ? setAudio : setVideo)({ name: file.name, data });
  };
  const test = useMutation({
    mutationFn: () =>
      api.post<TestResult>('/products/discovery-media/test', {
        ...(photo ? { photo } : {}),
        ...(audio ? { audio: audio.data } : {}),
        ...(video ? { video: video.data } : {}),
        ...(transcript.trim() ? { transcript: transcript.trim() } : {}),
        ...(statedColour.trim() || statedMax !== ''
          ? {
              stated: {
                values: statedColour.trim() ? [{ key: 'base_colour', value: statedColour.trim().toLowerCase(), standing: 'said' }] : [],
                ...(statedMax !== '' ? { priceMax: Number(statedMax) } : {}),
              },
            }
          : {}),
      }),
    onError: err,
  });

  // ── product videos ──
  const estimate = useQuery({
    queryKey: ['discovery-media-video-estimate'],
    queryFn: () => api.get<{ lots: number; videos: number; frameVectors: number; estimatedUsd: number }>('/products/discovery-media/video-index/estimate'),
    enabled: canEdit,
  });
  const runs = useQuery({
    queryKey: ['discovery-media-video-runs'],
    queryFn: () => api.get<Run[]>('/products/discovery-media/video-index/runs'),
    enabled: canEdit,
    refetchInterval: (q) => ((q.state.data as Run[] | undefined)?.some((r) => r.status === 'running') ? 5000 : false),
  });
  const [confirmRun, setConfirmRun] = useState(false);
  const [budget, setBudget] = useState<number | string>('');
  const startRun = useMutation({
    mutationFn: (dryRun: boolean) =>
      api.post<Run>('/products/discovery-media/video-index/runs', { dryRun, ...(budget !== '' ? { budgetUsd: Number(budget) } : {}) }),
    onSuccess: () => {
      setConfirmRun(false);
      queryClient.invalidateQueries({ queryKey: ['discovery-media-video-runs'] });
    },
    onError: err,
  });
  const control = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'pause' | 'resume' | 'cancel' }) =>
      api.post(`/products/discovery-media/video-index/runs/${id}/${action}`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['discovery-media-video-runs'] }),
    onError: err,
  });

  if (!canEdit) return null;
  if (current.isLoading || !form)
    return (
      <Card withBorder radius="md" padding="md">
        {current.isError ? (
          <Alert color="danger">{t(`${P}.loadError`)}</Alert>
        ) : (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm" c="dimmed">
              {t(`${P}.loading`)}
            </Text>
          </Group>
        )}
      </Card>
    );

  const live = !!current.data?.engineV2On && form.enabled;
  const num = (k: 'candidates' | 'verdictCandidates' | 'photosPerCandidate' | 'customerVideoFrames' | 'productVideoFrames', min: number, max: number) => (
    <NumberInput
      label={t(`${P}.${k}`)}
      description={t(`${P}.${k}Help`)}
      value={form[k]}
      onChange={(v) => set(k, Math.min(max, Math.max(min, Number(v) || min)))}
      min={min}
      max={max}
    />
  );
  const sw = (k: 'enabled' | 'cropToProduct' | 'readAttributes' | 'voiceCorrection' | 'voiceAudioEmbedding' | 'customerVideo' | 'productVideoDirect') => (
    <Switch label={t(`${P}.${k}`)} description={t(`${P}.${k}Help`)} checked={form[k]} onChange={(e) => set(k, e.currentTarget.checked)} />
  );
  const sel = (k: 'kindPreset' | 'kindClassifier' | 'verdictBy', values: string[]) => (
    <Select
      label={t(`${P}.${k}`)}
      description={t(`${P}.${k}Help`)}
      data={values.map((value) => ({ value, label: t(`${P}.${k}.${value}`) }))}
      value={form[k]}
      onChange={(v) => v && set(k, v as never)}
      allowDeselect={false}
    />
  );

  const photoView = (p: PhotoResult) => (
    <Stack gap="xs">
      <Group gap="xs">
        <Badge color={p.kind.kind === 'not_product' ? 'danger' : 'primary'} variant="light">
          {t(`${P}.kind.${p.kind.kind}`)}
        </Badge>
        <Text size="xs" c="dimmed">
          {t(`${P}.test.kindLine`, { pct: Math.round(p.kind.confidence * 100), by: p.kind.by })}
        </Text>
        {p.cropped && <Badge variant="outline">{t(`${P}.test.cropped`)}</Badge>}
      </Group>
      {!p.searched && <Text size="sm">{t(`${P}.test.notSearched`)}</Text>}
      {p.fragment.attrs.length > 0 && (
        <Text size="sm">
          <b>{t(`${P}.test.read`)}:</b>{' '}
          {p.fragment.attrs.map((a) => `${a.label}: ${Array.isArray(a.value) ? a.value.join(', ') : String(a.value)} (${Math.round(a.confidence * 100)}%)`).join(' · ')}
        </Text>
      )}
      {p.candidates.length > 0 && (
        <Table.ScrollContainer minWidth={560}>
          <Table striped withTableBorder fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t(`${P}.test.lot`)}</Table.Th>
                <Table.Th>{t(`${P}.test.verdict`)}</Table.Th>
                <Table.Th>{t(`${P}.test.differences`)}</Table.Th>
                <Table.Th>{t(`${P}.test.evidence`)}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {p.candidates.slice(0, 8).map((c) => (
                <Table.Tr key={c.productId}>
                  <Table.Td>{c.name}</Table.Td>
                  <Table.Td>
                    <Badge color={VERDICT_COLOR[c.verdict]} variant="light">
                      {t(`${P}.verdict.${c.verdict}`)}
                    </Badge>{' '}
                    <Text span size="xs" c="dimmed">
                      {Math.round(c.confidence * 100)}%
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {c.differences.length
                      ? c.differences.map((d) => (d.key === 'look' ? d.lot : `${d.label}: ${d.lot}${d.photo ? ` / ${d.photo}` : ''}`)).join('; ')
                      : '—'}
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed">
                      {t(`${P}.test.evidenceLine`, {
                        distance: c.evidence.vectorDistance ?? '—',
                        photos: c.evidence.photosCompared,
                        agree: c.evidence.attributeAgreement === null ? '—' : `${Math.round(c.evidence.attributeAgreement * 100)}%`,
                      })}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {p.excludedByStated.length > 0 && (
        <Text size="xs" c="dimmed">
          {t(`${P}.test.excluded`)}: {p.excludedByStated.map((e) => `${e.name} (${e.reason})`).join('; ')}
        </Text>
      )}
      <Alert color={p.wording.mayClaimHave ? 'success' : 'warning'} variant="light">
        <Text size="sm">
          <b>{p.wording.mayClaimHave ? t(`${P}.test.mayClaim`) : t(`${P}.test.mayNotClaim`)}</b>
        </Text>
        <Text size="xs">{p.wording.hint}</Text>
      </Alert>
    </Stack>
  );

  const r = test.data;
  const lastRuns = runs.data ?? [];

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start">
          <div>
            <Text fw={600}>{t(`${P}.title`)}</Text>
            <Text size="sm" c="dimmed">
              {t(`${P}.help`)}
            </Text>
          </div>
          <Badge color={live ? 'success' : 'gray'} variant="light">
            {live ? t(`${P}.live`) : t(`${P}.notLive`)}
          </Badge>
        </Group>
        {!current.data?.engineV2On && <Alert variant="light">{t(`${P}.engineOff`)}</Alert>}
        {current.data && !current.data.ffmpeg && <Alert color="warning">{t(`${P}.noFfmpeg`)}</Alert>}

        {sw('enabled')}
        {sel('kindPreset', ['general', 'natural_stone'])}
        {sel('kindClassifier', ['decision', 'vision'])}
        <NumberInput
          label={t(`${P}.notProductMinConfidence`)}
          description={t(`${P}.notProductMinConfidenceHelp`)}
          value={Math.round(form.notProductMinConfidence * 100)}
          onChange={(v) => set('notProductMinConfidence', Math.min(95, Math.max(30, Number(v) || 55)) / 100)}
          min={30}
          max={95}
          suffix="%"
        />
        {sw('cropToProduct')}
        {sw('readAttributes')}
        {num('candidates', 3, 20)}
        {sel('verdictBy', ['decision', 'vision'])}
        {num('verdictCandidates', 1, 8)}
        {num('photosPerCandidate', 1, 6)}
        {sw('voiceCorrection')}
        {sw('voiceAudioEmbedding')}
        {sw('customerVideo')}
        {num('customerVideoFrames', 1, 6)}
        <Group justify="flex-end">
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t('app.save')}
          </Button>
        </Group>

        <Card withBorder radius="md" padding="sm">
          <Stack gap="sm">
            <Text fw={600} size="sm">
              {t(`${P}.test.title`)}
            </Text>
            <Text size="xs" c="dimmed">
              {t(`${P}.test.help`)}
            </Text>
            <Group gap="xs" wrap="wrap">
              <FileButton onChange={async (f) => f && setPhoto(await shrinkPhoto(f))} accept="image/*">
                {(props) => (
                  <Button {...props} variant="light" size="xs" leftSection={<IconPhoto size={14} />}>
                    {t(`${P}.test.addPhoto`)}
                  </Button>
                )}
              </FileButton>
              <FileButton onChange={pick('audio')} accept="audio/*">
                {(props) => (
                  <Button {...props} variant="light" size="xs" leftSection={<IconMicrophone size={14} />}>
                    {audio ? audio.name : t(`${P}.test.addVoice`)}
                  </Button>
                )}
              </FileButton>
              <FileButton onChange={pick('video')} accept="video/*">
                {(props) => (
                  <Button {...props} variant="light" size="xs" leftSection={<IconMovie size={14} />}>
                    {video ? video.name : t(`${P}.test.addVideo`)}
                  </Button>
                )}
              </FileButton>
              {(photo || audio || video) && (
                <Button
                  variant="subtle"
                  size="xs"
                  leftSection={<IconX size={14} />}
                  onClick={() => {
                    setPhoto(null);
                    setAudio(null);
                    setVideo(null);
                  }}
                >
                  {t(`${P}.test.clear`)}
                </Button>
              )}
            </Group>
            {photo && <Image src={photo} alt="" h={120} w="auto" fit="contain" radius="sm" />}
            <Textarea
              label={t(`${P}.test.transcript`)}
              description={t(`${P}.test.transcriptHelp`)}
              value={transcript}
              onChange={(e) => setTranscript(e.currentTarget.value)}
              autosize
              minRows={1}
              maxRows={4}
            />
            <Group grow>
              <Textarea
                label={t(`${P}.test.statedColour`)}
                value={statedColour}
                onChange={(e) => setStatedColour(e.currentTarget.value)}
                autosize
                minRows={1}
              />
              <NumberInput label={t(`${P}.test.statedMax`)} value={statedMax} onChange={setStatedMax} min={0} />
            </Group>
            <Group justify="flex-end">
              <Button
                onClick={() => test.mutate()}
                loading={test.isPending}
                disabled={!photo && !audio && !video && !transcript.trim()}
              >
                {t(`${P}.test.run`)}
              </Button>
            </Group>
            {test.isPending && (
              <Text size="xs" c="dimmed">
                {t(`${P}.test.working`)}
              </Text>
            )}
            {r && (
              <Stack gap="sm">
                <Text size="xs" c="dimmed">
                  {t(`${P}.test.took`, { seconds: (r.ms / 1000).toFixed(1), usd: r.costUsd.toFixed(4) })}
                  {!r.liveForCustomers ? ` · ${t(`${P}.test.notLiveNote`)}` : ''}
                </Text>
                {r.photo && photoView(r.photo)}
                {r.voice && (
                  <Stack gap={4}>
                    <Text size="sm">
                      <b>{t(`${P}.test.heard`)}:</b> {r.voice.transcript || '—'}
                    </Text>
                    <Text size="sm">
                      <b>{t(`${P}.test.corrected`)}:</b> {r.voice.correctedText || '—'}
                    </Text>
                    {r.voice.changes.length > 0 && (
                      <Text size="xs" c="dimmed">
                        {r.voice.changes.map((c) => `${c.from} → ${c.to}`).join(', ')}
                      </Text>
                    )}
                    {r.voice.audioSignal && (
                      <Text size="xs" c="dimmed">
                        {t(`${P}.test.audioSignal`)}: {r.voice.audioSignal.map((a) => a.name).join(', ') || '—'}
                      </Text>
                    )}
                  </Stack>
                )}
                {r.video && (
                  <Stack gap={4}>
                    <Text size="sm">
                      {t(`${P}.test.videoLine`, {
                        seconds: r.video.durationSec ? Math.round(r.video.durationSec) : '—',
                        sampled: r.video.framesSampled,
                        product: r.video.framesWithProduct,
                      })}
                    </Text>
                    {r.video.photo ? photoView(r.video.photo) : <Text size="sm">{t(`${P}.test.noProductFrame`)}</Text>}
                  </Stack>
                )}
              </Stack>
            )}
          </Stack>
        </Card>

        <Card withBorder radius="md" padding="sm">
          <Stack gap="sm">
            <Text fw={600} size="sm">
              {t(`${P}.videos.title`)}
            </Text>
            <Text size="xs" c="dimmed">
              {t(`${P}.videos.help`)}
            </Text>
            {num('productVideoFrames', 1, 12)}
            {sw('productVideoDirect')}
            <NumberInput
              label={t(`${P}.defaultBudgetUsd`)}
              value={form.defaultBudgetUsd}
              onChange={(v) => set('defaultBudgetUsd', Math.min(15, Math.max(0.5, Number(v) || 0.5)))}
              min={0.5}
              max={15}
              step={0.5}
              decimalScale={2}
              prefix="$"
            />
            <Text size="sm">
              {estimate.data
                ? t(`${P}.videos.estimate`, {
                    lots: estimate.data.lots,
                    videos: estimate.data.videos,
                    frames: estimate.data.frameVectors,
                    usd: estimate.data.estimatedUsd.toFixed(2),
                  })
                : t(`${P}.loading`)}
            </Text>
            <Group gap="xs">
              <Button variant="light" size="xs" loading={startRun.isPending} onClick={() => startRun.mutate(true)}>
                {t(`${P}.videos.dryRun`)}
              </Button>
              <Button size="xs" onClick={() => setConfirmRun(true)} disabled={!form.enabled}>
                {t(`${P}.videos.start`)}
              </Button>
            </Group>
            {!form.enabled && (
              <Text size="xs" c="dimmed">
                {t(`${P}.videos.needsEnabled`)}
              </Text>
            )}
            {lastRuns.length === 0 ? (
              <Text size="xs" c="dimmed">
                {t(`${P}.videos.none`)}
              </Text>
            ) : (
              <Stack gap="xs">
                {lastRuns.slice(0, 5).map((run) => (
                  <Card key={run.id} withBorder padding="xs" radius="sm">
                    <Group justify="space-between" wrap="nowrap">
                      <Stack gap={2} style={{ flex: 1 }}>
                        <Group gap="xs">
                          <Badge variant="light">{t(`${P}.status.${run.status}`)}</Badge>
                          {run.dryRun && <Badge variant="outline">{t(`${P}.videos.dryRunBadge`)}</Badge>}
                          <Text size="xs" c="dimmed">
                            {new Date(run.createdAt).toLocaleString()}
                          </Text>
                        </Group>
                        <Progress value={run.total ? (run.processed / run.total) * 100 : 0} size="sm" />
                        <Text size="xs" c="dimmed">
                          {t(`${P}.videos.runLine`, {
                            done: run.processed,
                            total: run.total,
                            failed: run.failed,
                            spent: run.spentUsd.toFixed(3),
                            budget: run.budgetUsd.toFixed(2),
                          })}
                          {run.pauseReason ? ` · ${run.pauseReason}` : ''}
                        </Text>
                      </Stack>
                      <Group gap={4}>
                        {run.status === 'running' && (
                          <Button size="compact-xs" variant="subtle" leftSection={<IconPlayerPause size={12} />} onClick={() => control.mutate({ id: run.id, action: 'pause' })}>
                            {t(`${P}.videos.pause`)}
                          </Button>
                        )}
                        {run.status === 'paused' && (
                          <Button size="compact-xs" variant="subtle" leftSection={<IconPlayerPlay size={12} />} onClick={() => control.mutate({ id: run.id, action: 'resume' })}>
                            {t(`${P}.videos.resume`)}
                          </Button>
                        )}
                        {['running', 'paused', 'queued'].includes(run.status) && (
                          <Button size="compact-xs" variant="subtle" color="danger" onClick={() => control.mutate({ id: run.id, action: 'cancel' })}>
                            {t(`${P}.videos.cancel`)}
                          </Button>
                        )}
                      </Group>
                    </Group>
                  </Card>
                ))}
              </Stack>
            )}
          </Stack>
        </Card>
      </Stack>

      <Modal opened={confirmRun} onClose={() => setConfirmRun(false)} title={t(`${P}.videos.confirmTitle`)}>
        <Stack gap="sm">
          <Text size="sm">
            {t(`${P}.videos.confirmBody`, { usd: (estimate.data?.estimatedUsd ?? 0).toFixed(2), lots: estimate.data?.lots ?? 0 })}
          </Text>
          <NumberInput label={t(`${P}.videos.budget`)} value={budget === '' ? form.defaultBudgetUsd : budget} onChange={setBudget} min={0.5} max={15} step={0.5} decimalScale={2} prefix="$" />
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setConfirmRun(false)}>
              {t('app.cancel')}
            </Button>
            <Button loading={startRun.isPending} onClick={() => startRun.mutate(false)}>
              {t(`${P}.videos.start`)}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
