'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Progress,
  ScrollArea,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconMicrophone, IconPlayerStop, IconRefresh, IconUpload, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { noiseFloorDb, rmsDb, formatClock } from '@/components/video-studio/recorder/logic';
import {
  videoStudioService,
  type StudioMemberVoice,
  type StudioVoiceSampleChecks,
} from '@/services/video-studio.service';
import {
  STUDIO_NOISE_CHECK_MS,
  STUDIO_VOICE_SAMPLE_MAX_BYTES,
  STUDIO_VOICE_SILENT_DB,
  levelPercent,
  noiseVerdict,
  pickVoiceMimeType,
  sampleMimeParam,
} from './voice.util';

type Phase = 'idle' | 'checking' | 'ready' | 'recording' | 'recorded' | 'uploading';

interface Recorded {
  blob: Blob;
  mimeType: string;
  seconds: number;
  url: string;
}

/**
 * The "My voice" sampler: open the mic, measure the room for a few seconds (background noise),
 * read the sample text aloud for `minSeconds`..`maxSeconds` with a live level meter, listen back,
 * tick the consent box and upload. The consent text shown here is the text the server stores.
 */
export function VoiceSampler({
  minSeconds,
  maxSeconds,
  defaultName,
  onDone,
  onCancel,
}: {
  minSeconds: number;
  maxSeconds: number;
  defaultName: string;
  onDone: (voice: StudioMemberVoice) => void;
  onCancel?: () => void;
}) {
  const { t } = useT();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [levelDb, setLevelDb] = useState(-100);
  const [noiseDb, setNoiseDb] = useState<number | null>(null);
  const [peakDb, setPeakDb] = useState(-100);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recorded, setRecorded] = useState<Recorded | null>(null);
  const [name, setName] = useState(defaultName);
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState(0);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const levelsRef = useRef<number[]>([]);
  const peakRef = useRef(-100);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);

  const consentText = t('webStudioVoice.sampler.consentText');

  const stopMic = useCallback(() => {
    if (meterRef.current) clearInterval(meterRef.current);
    meterRef.current = null;
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, []);

  useEffect(
    () => () => {
      try {
        const rec = recorderRef.current;
        if (rec) {
          // Leaving mid-recording: no result to show, so no late state update or object URL.
          rec.onstop = null;
          rec.ondataavailable = null;
          if (rec.state === 'recording') rec.stop();
        }
      } catch {
        // Already stopped.
      }
      stopMic();
    },
    [stopMic],
  );
  useEffect(() => () => {
    if (recorded) URL.revokeObjectURL(recorded.url);
  }, [recorded]);

  /** Opens the mic and the level meter, then measures the quiet room. */
  const startCheck = async () => {
    setError(null);
    setNoiseDb(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError(t('webStudioVoice.sampler.noMicSupport'));
      return;
    }
    try {
      stopMic();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true },
      });
      streamRef.current = stream;
      const AC: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        const ac = new AC();
        audioCtxRef.current = ac;
        void ac.resume().catch(() => undefined);
        const analyser = ac.createAnalyser();
        analyser.fftSize = 1024;
        ac.createMediaStreamSource(stream).connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        meterRef.current = setInterval(() => {
          analyser.getFloatTimeDomainData(buf);
          const db = rmsDb(buf);
          levelsRef.current.push(db);
          if (levelsRef.current.length > 300) levelsRef.current.shift();
          if (db > peakRef.current) peakRef.current = db;
          setLevelDb(db);
        }, 66);
      }
      levelsRef.current = [];
      setPhase('checking');
      window.setTimeout(() => {
        if (!streamRef.current) return;
        setNoiseDb(noiseFloorDb(levelsRef.current, 0.5));
        setPhase('ready');
      }, STUDIO_NOISE_CHECK_MS);
    } catch (e) {
      setError(e instanceof Error && e.name === 'NotAllowedError' ? t('webStudioVoice.sampler.micBlocked') : t('webStudioVoice.sampler.micFailed'));
      setPhase('idle');
    }
  };

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state === 'recording') rec.stop();
  }, []);

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    setError(null);
    const mimeType = pickVoiceMimeType(MediaRecorder.isTypeSupported?.bind(MediaRecorder));
    let rec: MediaRecorder;
    try {
      rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      setError(t('webStudioVoice.sampler.micFailed'));
      return;
    }
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = null;
      const seconds = (Date.now() - startedAtRef.current) / 1000;
      const type = rec.mimeType || mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type });
      setPeakDb(peakRef.current);
      setRecorded({ blob, mimeType: type, seconds, url: URL.createObjectURL(blob) });
      setPhase('recorded');
      stopMic();
    };
    peakRef.current = -100;
    recorderRef.current = rec;
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    rec.start(1000);
    setPhase('recording');
    tickRef.current = setInterval(() => {
      const ms = Date.now() - startedAtRef.current;
      setElapsedMs(ms);
      if (ms >= maxSeconds * 1000) stopRecording();
    }, 250);
  };

  const discard = () => {
    setRecorded(null);
    setConsent(false);
    setProgress(0);
    setPhase('idle');
  };

  const upload = async () => {
    if (!recorded || !consent) return;
    if (recorded.blob.size > STUDIO_VOICE_SAMPLE_MAX_BYTES) {
      setError(t('webStudioVoice.sampler.tooBig'));
      return;
    }
    setError(null);
    setProgress(0);
    setPhase('uploading');
    const checks: StudioVoiceSampleChecks = {
      ...(noiseDb !== null ? { noiseDb: Math.round(noiseDb * 10) / 10, noiseOk: noiseVerdict(noiseDb) === 'quiet' } : {}),
      peakDb: Math.round(peakDb * 10) / 10,
    };
    try {
      const voice = await videoStudioService.createVoice({
        name: name.trim().slice(0, 80) || defaultName,
        consent: true,
        consentText,
        durationSec: Math.round(recorded.seconds),
        checks,
      });
      const done = await videoStudioService.uploadVoiceSample(voice.id, recorded.blob, sampleMimeParam(recorded.mimeType), setProgress);
      setRecorded(null);
      setConsent(false);
      setPhase('idle');
      onDone(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('webStudioVoice.sampler.uploadFailed'));
      setPhase('recorded');
    }
  };

  const seconds = Math.floor(elapsedMs / 1000);
  const longEnough = seconds >= minSeconds;
  const timerPct = Math.min(100, (elapsedMs / (maxSeconds * 1000)) * 100);
  const noisy = noiseDb !== null && noiseVerdict(noiseDb) === 'noisy';
  const tooShort = !!recorded && recorded.seconds < minSeconds;
  const silent = !!recorded && peakDb < STUDIO_VOICE_SILENT_DB;
  const micOn = phase === 'checking' || phase === 'ready' || phase === 'recording';

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="md">
        <Stack gap={2}>
          <Text fw={600}>{t('webStudioVoice.sampler.title')}</Text>
          <Text size="sm" c="dimmed">{t('webStudioVoice.sampler.intro', { min: minSeconds, max: maxSeconds })}</Text>
        </Stack>

        {/* ---------------- Sample text ---------------- */}
        <Card withBorder radius="sm" p="sm" bg="var(--mantine-color-default-hover)">
          <Text size="xs" c="dimmed" mb={4}>{t('webStudioVoice.sampler.readThis')}</Text>
          <ScrollArea.Autosize mah={220} type="auto">
            <Text size="md" style={{ lineHeight: 1.6, whiteSpace: 'pre-line' }}>{t('webStudioVoice.sampler.sampleText')}</Text>
          </ScrollArea.Autosize>
        </Card>

        {/* ---------------- Mic level + noise ---------------- */}
        {micOn && (
          <Stack gap={4}>
            <Group justify="space-between">
              <Text size="xs" c="dimmed">{t('webStudioVoice.sampler.level')}</Text>
              <Text size="xs" c="dimmed">{Math.round(levelDb)} dB</Text>
            </Group>
            <Progress
              value={levelPercent(levelDb)}
              color={levelDb > -6 ? 'danger' : levelDb > -40 ? 'success' : 'neutral'}
              size="lg"
              aria-label={t('webStudioVoice.sampler.level')}
              transitionDuration={60}
            />
          </Stack>
        )}
        {phase === 'checking' && <Alert color="info" p="xs">{t('webStudioVoice.sampler.checking')}</Alert>}
        {noiseDb !== null && phase !== 'idle' && (
          <Alert color={noisy ? 'warning' : 'success'} p="xs">
            {noisy
              ? t('webStudioVoice.sampler.noisy', { db: Math.round(noiseDb) })
              : t('webStudioVoice.sampler.quiet', { db: Math.round(noiseDb) })}
          </Alert>
        )}

        {/* ---------------- Timer ---------------- */}
        {phase === 'recording' && (
          <Stack gap={4}>
            <Group justify="space-between">
              <Badge color="danger" variant="filled">{t('webStudioVoice.sampler.recording')}</Badge>
              <Text size="sm" fw={600}>
                {formatClock(elapsedMs)} / {formatClock(maxSeconds * 1000)}
              </Text>
            </Group>
            <Progress value={timerPct} color={longEnough ? 'success' : 'primary'} size="sm" />
            <Text size="xs" c="dimmed">
              {longEnough
                ? t('webStudioVoice.sampler.canStop')
                : t('webStudioVoice.sampler.keepReading', { n: Math.max(0, minSeconds - seconds) })}
            </Text>
          </Stack>
        )}

        {/* ---------------- Listen back + consent ---------------- */}
        {recorded && (phase === 'recorded' || phase === 'uploading') && (
          <Stack gap="sm">
            <audio controls src={recorded.url} style={{ width: '100%' }} />
            <Text size="xs" c="dimmed">{t('webStudioVoice.sampler.length', { n: Math.round(recorded.seconds) })}</Text>
            {tooShort && <Alert color="warning" p="xs">{t('webStudioVoice.sampler.tooShort', { n: minSeconds })}</Alert>}
            {silent && <Alert color="warning" p="xs">{t('webStudioVoice.sampler.silent')}</Alert>}
            <TextInput
              label={t('webStudioVoice.sampler.name')}
              value={name}
              maxLength={80}
              disabled={phase === 'uploading'}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Checkbox
              checked={consent}
              disabled={phase === 'uploading'}
              onChange={(e) => setConsent(e.currentTarget.checked)}
              label={<Text size="sm">{consentText}</Text>}
            />
            {phase === 'uploading' && (
              <Stack gap={4}>
                <Progress value={Math.round(progress * 100)} size="sm" animated />
                <Text size="xs" c="dimmed">
                  {progress < 1 ? t('webStudioVoice.sampler.uploading', { n: Math.round(progress * 100) }) : t('webStudioVoice.sampler.cloning')}
                </Text>
              </Stack>
            )}
          </Stack>
        )}

        {error && <Alert color="danger" p="xs">{error}</Alert>}

        <Group gap="xs" wrap="wrap">
          {phase === 'idle' && (
            <Button leftSection={<IconMicrophone size={16} />} onClick={() => void startCheck()}>
              {t('webStudioVoice.sampler.checkMic')}
            </Button>
          )}
          {phase === 'ready' && (
            <>
              <Button color="danger" leftSection={<IconMicrophone size={16} />} onClick={startRecording}>
                {t('webStudioVoice.sampler.start')}
              </Button>
              <Button variant="default" leftSection={<IconRefresh size={16} />} onClick={() => void startCheck()}>
                {t('webStudioVoice.sampler.checkAgain')}
              </Button>
            </>
          )}
          {phase === 'recording' && (
            <Button leftSection={<IconPlayerStop size={16} />} disabled={!longEnough} onClick={stopRecording}>
              {t('webStudioVoice.sampler.stop')}
            </Button>
          )}
          {recorded && phase === 'recorded' && (
            <>
              <Button leftSection={<IconUpload size={16} />} disabled={!consent || tooShort} onClick={() => void upload()}>
                {t('webStudioVoice.sampler.upload')}
              </Button>
              <Button variant="default" leftSection={<IconRefresh size={16} />} onClick={discard}>
                {t('webStudioVoice.sampler.again')}
              </Button>
            </>
          )}
          {onCancel && phase !== 'uploading' && phase !== 'recording' && (
            <Button
              variant="subtle"
              color="neutral"
              leftSection={<IconX size={16} />}
              onClick={() => {
                stopMic();
                discard();
                onCancel();
              }}
            >
              {t('webStudio.action.cancel')}
            </Button>
          )}
        </Group>
        {recorded && phase === 'recorded' && !consent && <Text size="xs" c="dimmed">{t('webStudioVoice.sampler.consentNeeded')}</Text>}
      </Stack>
    </Card>
  );
}
