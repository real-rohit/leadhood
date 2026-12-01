'use client';

/**
 * Avatar mode of the Video Studio: pick a presenter, write the script, make the voice, preview, and
 * record an A-roll clip that drops into Timeline v1. B-roll, captions and music are then added by the
 * shared editor, as in the other modes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StudioConsent } from '@/services/video-studio.service';
import { ConsentRecorder } from '@/components/social/studio/avatar/ConsentRecorder';
import {
  Alert,
  Button,
  Checkbox,
  Code,
  Modal,
  Group,
  Paper,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  FileButton,
} from '@mantine/core';
import { IconDeviceFloppy, IconDownload, IconPlayerPlay, IconPlayerStop, IconPhoto, IconVideo, IconWaveSine } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { Aspect, SpeechProvider, SpeechResult } from './core/types';
import { ASPECTS, outputSize, type Quality } from './core/layout';
import { buildPerformance } from './core/performance';
import { envelopeFromSamples } from './core/schedule';
import { buildAvatarTimeline, type TimelineV1 } from './core/timeline';
import { AvatarStage, type TakeResult } from './export/stage';
import { BACKGROUND_PRESETS, type AvatarBackground } from './renderers/background';
import { StockAvatarRenderer, stockAvatarById } from './renderers/stock';
import { PhotoAvatarRenderer } from './renderers/photo';
import type { AvatarRenderer } from './renderers/types';
import { AvatarPicker, type AvatarChoice, type SavedAvatarOption } from './AvatarPicker';
import { PhotoAvatarSetup } from './PhotoAvatarSetup';
import classes from './AvatarStudio.module.css';

export interface AvatarVoice {
  id: string;
  label: string;
}

/** Saves the recorded clip (R2) and returns its storage key. */
export type UploadTake = (take: TakeResult, meta: { aspect: Aspect; avatar: string }) => Promise<{ takeKey: string }>;

export interface AvatarStudioProps {
  speech: SpeechProvider;
  uploadTake: UploadTake;
  voices: AvatarVoice[];
  onTimeline?: (timeline: TimelineV1) => void;
  defaultScript?: string;
  /** The org's saved avatars, shown above the stock presenters. */
  savedAvatars?: SavedAvatarOption[];
  /** The avatar the studio opens with (e.g. the video's pick or the member's default). */
  initialChoice?: AvatarChoice;
  /** The person picked another avatar (a saved one carries `savedId`). */
  onChoiceChange?: (choice: AvatarChoice) => void;
  /** Saves the current avatar under a name; resolves with the saved avatar's id. */
  /** consentId: FR-29 consent record of the person in a photo / 3D avatar (required for those). */
  onSaveAvatar?: (choice: AvatarChoice, name: string, consent: boolean, consentId?: string) => Promise<string>;
}

type Status = 'idle' | 'voicing' | 'ready' | 'playing' | 'recording' | 'uploading' | 'done';

async function makeRenderer(choice: AvatarChoice): Promise<AvatarRenderer> {
  if (choice.kind === 'stock') return new StockAvatarRenderer(stockAvatarById(choice.id));
  if (choice.kind === 'photo') return new PhotoAvatarRenderer(choice.src, choice.landmarks);
  const { VrmAvatarRenderer } = await import('./renderers/vrm');
  return new VrmAvatarRenderer(choice.url);
}

export function AvatarStudio({
  speech,
  uploadTake,
  voices,
  onTimeline,
  defaultScript = '',
  savedAvatars,
  initialChoice,
  onChoiceChange,
  onSaveAvatar,
}: AvatarStudioProps) {
  const { t } = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<AvatarStage | null>(null);
  const [choice, setChoice] = useState<AvatarChoice>(initialChoice ?? { kind: 'stock', id: 'aarav' });
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveConsent, setSaveConsent] = useState(false);
  const [consentRec, setConsentRec] = useState<StudioConsent | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const pick = (c: AvatarChoice) => {
    setError(null);
    setChoice(c);
    onChoiceChange?.(c);
  };
  const saveAvatar = async () => {
    if (!onSaveAvatar) return;
    // Say what is missing instead of a greyed-out Save button.
    if (!saveName.trim()) return setSaveError(t('webStudioVoice.avatars.needName'));
    if (choice.kind !== 'stock' && !consentRec) return setSaveError(t('webStudioTrust.consent.needSave'));
    if (choice.kind !== 'stock' && !saveConsent) return setSaveError(t('webStudioVoice.avatars.needConsent'));
    setSaving(true);
    setSaveError(null);
    try {
      const savedId = await onSaveAvatar(choice, saveName.trim(), saveConsent, consentRec?.id);
      // Same renderer input, now known as a saved avatar: the stage is rebuilt, the take stays.
      pick({ ...choice, savedId });
      setSaveOpen(false);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const [photoSrc, setPhotoSrc] = useState<string | null>(null);
  const [bgId, setBgId] = useState('studio');
  const [customBg, setCustomBg] = useState<string | null>(null);
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [quality, setQuality] = useState<Quality>('hd');
  const [script, setScript] = useState(defaultScript);
  const [voiceId, setVoiceId] = useState<string>(voices[0]?.id ?? '');
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [take, setTake] = useState<SpeechResult | null>(null);
  const [result, setResult] = useState<{ timeline: TimelineV1; url: string } | null>(null);

  const size = useMemo(() => outputSize(aspect, quality), [aspect, quality]);
  const background: AvatarBackground = useMemo(
    () =>
      bgId === 'custom' && customBg
        ? { kind: 'image', url: customBg }
        : (BACKGROUND_PRESETS.find((b) => b.id === bgId) ?? BACKGROUND_PRESETS[0]).bg,
    [bgId, customBg],
  );

  // (Re)build the stage when the avatar, the background or the frame size changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    canvas.width = size.width;
    canvas.height = size.height;
    void (async () => {
      try {
        const renderer = await makeRenderer(choice);
        await renderer.load();
        if (cancelled) return renderer.dispose();
        const stage = new AvatarStage(canvas, renderer, background, aspect, stageRef.current?.performance ?? null);
        await stage.setBackground(background);
        stageRef.current?.stop();
        stageRef.current = stage;
        if (take) await stage.setTake(stage.performance ?? buildPerformance(take), take.audio);
        if (!cancelled) stage.startIdle();
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      stageRef.current?.stop();
    };
    // `take` is applied by makeVoice; re-running for it would rebuild the renderer for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice, background, aspect, size.width, size.height]);

  useEffect(() => () => stageRef.current?.dispose(), []);

  const busy = status === 'voicing' || status === 'recording' || status === 'uploading';

  const makeVoice = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage || !script.trim()) return;
    setError(null);
    setResult(null);
    setStatus('voicing');
    try {
      const s = await speech.getSpeech(script.trim(), voiceId);
      await stage.setTake(buildPerformance(s), s.audio);
      // A voice with no word timings: follow the loudness of the audio instead.
      if (!s.words.length && !s.visemes?.length && stage.audioSamples) {
        const { samples, sampleRate } = stage.audioSamples;
        await stage.setTake(buildPerformance(s, { envelope: envelopeFromSamples(samples, sampleRate), envelopeStepMs: 10 }), s.audio);
      }
      setTake(s);
      stage.drawAt(0);
      setStatus('ready');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('idle');
    }
  }, [script, speech, voiceId]);

  const play = () => {
    const stage = stageRef.current;
    if (!stage || !take) return;
    if (status === 'playing') {
      stage.stop();
      stage.drawAt(0);
      setStatus('ready');
      return;
    }
    setStatus('playing');
    stage.play(() => setStatus('ready'));
  };

  const record = async () => {
    const stage = stageRef.current;
    if (!stage || !take) return;
    setError(null);
    setStatus('recording');
    setProgress(0);
    try {
      const clip = await stage.record(setProgress);
      setStatus('uploading');
      const avatar = choice.kind === 'stock' ? choice.id : choice.kind;
      const { takeKey } = await uploadTake(clip, { aspect, avatar });
      const timeline = buildAvatarTimeline({
        takeKey,
        durationMs: clip.durationMs,
        aspect,
        words: take.words,
        faceBox: stage.faceBox,
      });
      setResult((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { timeline, url: URL.createObjectURL(clip.blob) };
      });
      onTimeline?.(timeline);
      setStatus('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('ready');
    }
  };

  const statusText: Record<Status, string> = {
    idle: t('webVideoAvatar.status.idle'),
    voicing: t('webVideoAvatar.status.voicing'),
    ready: t('webVideoAvatar.status.ready'),
    playing: t('webVideoAvatar.status.playing'),
    recording: t('webVideoAvatar.status.recording'),
    uploading: t('webVideoAvatar.status.uploading'),
    done: t('webVideoAvatar.status.done'),
  };

  return (
    <div className={classes.layout}>
      <Stack gap="md">
        <Paper withBorder p="sm" radius="md">
          <Stack gap="xs">
            <AvatarPicker
              value={choice}
              onChange={pick}
              onPhoto={(f) => setPhotoSrc(URL.createObjectURL(f))}
              saved={savedAvatars}
            />
            {onSaveAvatar && !choice.savedId && (
              <Button
                variant="light"
                size="xs"
                leftSection={<IconDeviceFloppy size={14} />}
                disabled={busy}
                onClick={() => {
                  setSaveName(choice.kind === 'vrm' ? choice.name.replace(/\.vrm$/i, '') : '');
                  setSaveConsent(false);
                  setSaveError(null);
                  setSaveOpen(true);
                }}
              >
                {t('webVideoAvatar.save.button')}
              </Button>
            )}
          </Stack>
        </Paper>

        <Paper withBorder p="sm" radius="md">
          <Stack gap="xs">
            <Textarea
              label={t('webVideoAvatar.script.label')}
              description={t('webVideoAvatar.script.help')}
              placeholder={t('webVideoAvatar.script.placeholder')}
              autosize
              minRows={4}
              maxRows={10}
              maxLength={3000}
              value={script}
              onChange={(e) => setScript(e.currentTarget.value)}
            />
            <Select
              label={t('webVideoAvatar.voice.label')}
              data={voices.map((v) => ({ value: v.id, label: v.label }))}
              value={voiceId}
              onChange={(v) => v && setVoiceId(v)}
              allowDeselect={false}
            />
            <Button leftSection={<IconWaveSine size={16} />} onClick={() => void makeVoice()} loading={status === 'voicing'} disabled={busy || !script.trim()}>
              {take ? t('webVideoAvatar.voice.remake') : t('webVideoAvatar.voice.make')}
            </Button>
          </Stack>
        </Paper>

        <Paper withBorder p="sm" radius="md">
          <Stack gap="xs">
            <Text fw={600} size="sm">
              {t('webVideoAvatar.bg.title')}
            </Text>
            <SimpleGrid cols={3} spacing="xs">
              {BACKGROUND_PRESETS.map((b) => (
                <Button key={b.id} size="xs" variant={bgId === b.id ? 'filled' : 'default'} onClick={() => setBgId(b.id)} disabled={busy}>
                  {t(b.nameKey)}
                </Button>
              ))}
            </SimpleGrid>
            <FileButton
              accept="image/png,image/jpeg,image/webp"
              onChange={(f) => {
                if (!f) return;
                setCustomBg(URL.createObjectURL(f));
                setBgId('custom');
              }}
            >
              {(p) => (
                <Button {...p} size="xs" variant={bgId === 'custom' ? 'filled' : 'default'} leftSection={<IconPhoto size={14} />} disabled={busy}>
                  {t('webVideoAvatar.bg.upload')}
                </Button>
              )}
            </FileButton>
            <Text fw={600} size="sm" mt="xs">
              {t('webVideoAvatar.aspect.title')}
            </Text>
            <SegmentedControl value={aspect} onChange={(v) => setAspect(v as Aspect)} data={ASPECTS} disabled={busy} fullWidth />
            <SegmentedControl
              value={quality}
              onChange={(v) => setQuality(v as Quality)}
              disabled={busy}
              fullWidth
              data={[
                { value: 'hd', label: t('webVideoAvatar.quality.hd') },
                { value: 'fullhd', label: t('webVideoAvatar.quality.fullhd') },
              ]}
            />
          </Stack>
        </Paper>
      </Stack>

      <Stack gap="sm">
        <div className={classes.stageWrap}>
          <canvas ref={canvasRef} className={classes.stage} aria-label={t('webVideoAvatar.preview.alt')} />
        </div>
        <Group justify="space-between">
          <Text size="sm" c="dimmed">
            {statusText[status]}
          </Text>
          <Group gap="xs">
            <Button
              variant="default"
              leftSection={status === 'playing' ? <IconPlayerStop size={16} /> : <IconPlayerPlay size={16} />}
              onClick={play}
              disabled={!take || busy}
            >
              {status === 'playing' ? t('webVideoAvatar.preview.stop') : t('webVideoAvatar.preview.play')}
            </Button>
            <Button leftSection={<IconVideo size={16} />} onClick={() => void record()} disabled={!take || busy || status === 'playing'} loading={status === 'recording' || status === 'uploading'}>
              {t('webVideoAvatar.export.record')}
            </Button>
          </Group>
        </Group>
        {status === 'recording' && <Progress value={progress * 100} animated aria-label={t('webVideoAvatar.status.recording')} />}
        <Text size="xs" c="dimmed">
          {t('webVideoAvatar.export.help')}
        </Text>
        {error && (
          <Alert color="red" title={t('webVideoAvatar.error.title')}>
            {error}
          </Alert>
        )}
        {result && (
          <Paper withBorder p="sm" radius="md">
            <Stack gap="xs">
              <Group justify="space-between">
                <Text fw={600} size="sm">
                  {t('webVideoAvatar.export.done')}
                </Text>
                <Button component="a" href={result.url} download={`avatar-${aspect.replace(':', 'x')}.webm`} size="xs" variant="default" leftSection={<IconDownload size={14} />}>
                  {t('webVideoAvatar.export.download')}
                </Button>
              </Group>
              <Text size="xs" c="dimmed">
                {t('webVideoAvatar.export.timeline')}
              </Text>
              <Code block className={classes.json}>
                {JSON.stringify(result.timeline, null, 2)}
              </Code>
            </Stack>
          </Paper>
        )}
      </Stack>

      <PhotoAvatarSetup
        key={photoSrc ?? 'none'}
        src={photoSrc}
        onClose={() => setPhotoSrc(null)}
        onDone={(src, landmarks) => {
          pick({ kind: 'photo', src, landmarks });
          setPhotoSrc(null);
        }}
      />

      <Modal opened={saveOpen} onClose={() => !saving && setSaveOpen(false)} title={t('webVideoAvatar.save.title')} centered>
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t('webVideoAvatar.save.help')}
          </Text>
          <TextInput
            label={t('webVideoAvatar.save.name')}
            placeholder={t('webVideoAvatar.save.namePlaceholder')}
            value={saveName}
            maxLength={120}
            onChange={(e) => {
              setSaveName(e.currentTarget.value);
              setSaveError(null);
            }}
            data-autofocus
          />
          {choice.kind !== 'stock' && (
            <ConsentRecorder
              subjectKind="avatar"
              value={consentRec}
              onSaved={(c) => {
                setConsentRec(c);
                setSaveError(null);
              }}
            />
          )}
          {choice.kind !== 'stock' && (
            <Checkbox
              checked={saveConsent}
              onChange={(e) => {
                setSaveConsent(e.currentTarget.checked);
                setSaveError(null);
              }}
              label={t('webVideoAvatar.save.consent')}
            />
          )}
          {saveError && (
            <Alert color="red" p="xs">
              {saveError}
            </Alert>
          )}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={saving} onClick={() => setSaveOpen(false)}>
              {t('webVideoAvatar.save.cancel')}
            </Button>
            <Button loading={saving} onClick={() => void saveAvatar()}>
              {t('webVideoAvatar.save.confirm')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </div>
  );
}
