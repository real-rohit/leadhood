'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Switch,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowUp,
  IconBookmark,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerRecordFilled,
  IconPlayerStopFilled,
  IconRewindBackward10,
  IconSend,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { FramingGuide } from './FramingGuide';
import { TakeCard } from './TakeCard';
import { Teleprompter } from './Teleprompter';
import {
  addLineMark,
  canRecordMore,
  clampMaxTakes,
  formatClock,
  initialPrompterSettings,
  prepareScript,
  takesReducer,
} from './logic';
import { DEFAULT_CHUNK_BYTES, useChunkedUpload } from './useChunkedUpload';
import { useLiveHints } from './useLiveHints';
import { useMediaDevices } from './useMediaDevices';
import { usePrompter } from './usePrompter';
import { useTakeRecorder, type FinishedRecording } from './useTakeRecorder';
import { useVoiceFollow } from './useVoiceFollow';
import type { LineMark, LineMarkSource, PrompterSettings, ReadyTake, RecordedTake, StudioRecorderProps } from './types';
import classes from './StudioRecorder.module.css';

export const DEFAULT_PROMPTER: PrompterSettings = {
  wpm: 140,
  fontSize: 32,
  mirror: false,
  highlight: true,
  voiceFollow: true,
  placement: 'overlay',
  countdown: true,
  guide: true,
};

type Phase = 'idle' | 'countdown' | 'recording';

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `take-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * The Video Studio web recorder: camera + mic with framing hints, a teleprompter near the
 * lens, up to three takes with review, and chunked uploads through `uploadTake`.
 * See README.md in this folder for the props.
 */
export function StudioRecorder(props: StudioRecorderProps) {
  // Camera, MediaRecorder and speech APIs exist only in the browser: render after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) {
    return (
      <Group justify="center" p="xl">
        <Loader size="sm" />
      </Group>
    );
  }
  return <RecorderInner {...props} />;
}

function RecorderInner({
  script: scriptInput,
  uploadTake,
  onTakesReady,
  maxTakes: maxTakesProp,
  chunkSizeBytes = DEFAULT_CHUNK_BYTES,
  speechLang = 'en-IN',
  countdownSeconds = 3,
  maxTakeSeconds = 600,
  videoBitsPerSecond = 5_000_000,
  faceDetection = {},
  initialPrompter,
  onCancel,
  onTakeDropped,
  startSignal = 0,
  portrait = false,
}: StudioRecorderProps) {
  const { t } = useT();
  const maxTakes = clampMaxTakes(maxTakesProp);
  const script = useMemo(() => prepareScript(scriptInput), [scriptInput]);
  const [settings, setSettings] = useState<PrompterSettings>(() =>
    initialPrompterSettings(DEFAULT_PROMPTER, initialPrompter, window.innerWidth),
  );
  const set = <K extends keyof PrompterSettings>(key: K, value: PrompterSettings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  const media = useMediaDevices(portrait);
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [aspect, setAspect] = useState(16 / 9);

  const [phase, setPhase] = useState<Phase>('idle');
  const [count, setCount] = useState(0);
  const [textPaused, setTextPaused] = useState(false);
  const [takes, dispatch] = useReducer(takesReducer, [] as RecordedTake[]);
  const [sent, setSent] = useState(false);
  const marksRef = useRef<LineMark[]>([]);
  const urlsRef = useRef(new Set<string>());
  const uploads = useChunkedUpload(uploadTake, chunkSizeBytes);

  const hints = useLiveHints(videoRef, media.stream, faceDetection);

  // ── Recorder ──
  const takesRef = useRef(takes);
  useEffect(() => {
    takesRef.current = takes;
  }, [takes]);

  const onFinished = useCallback((rec: FinishedRecording) => {
    const url = URL.createObjectURL(rec.blob);
    urlsRef.current.add(url);
    const take: RecordedTake = {
      id: newId(),
      number: takesRef.current.length + 1,
      blob: rec.blob,
      url,
      mimeType: rec.mimeType,
      durationMs: rec.durationMs,
      marks: marksRef.current,
      createdAt: Date.now(),
      state: 'review',
    };
    dispatch({ type: 'add', take });
    setPhase('idle');
    setTextPaused(false);
  }, []);

  const recorder = useTakeRecorder(media.stream, onFinished, {
    videoBitsPerSecond,
    maxMs: maxTakeSeconds * 1000,
  });
  const recording = phase === 'recording' && recorder.recording;

  // ── Teleprompter ──
  const voiceWanted = settings.voiceFollow && recording && !textPaused;
  const prompterRef = useRef<ReturnType<typeof usePrompter> | null>(null);
  const voiceStatus = useVoiceFollow({
    active: voiceWanted,
    lang: speechLang,
    words: script.words,
    getPosition: () => prompterRef.current?.voiceFrom() ?? 0,
    onPosition: (pos) => prompterRef.current?.setTarget(pos, 'voice'),
  });

  const onTargetLine = useCallback(
    (line: number, source: LineMarkSource) => {
      const at = recorder.now();
      if (at < 0) return;
      const l = script.lines[line];
      if (l) marksRef.current = addLineMark(marksRef.current, line, l.id, at, source);
    },
    [recorder, script],
  );

  const prompter = usePrompter({
    script,
    wpm: settings.wpm,
    running: recording && !textPaused,
    // A recognizer that says it listens but hears nothing still lets the text scroll (usePrompter).
    voiceListening: voiceWanted && voiceStatus === 'listening',
    onTargetLine,
  });
  useEffect(() => {
    prompterRef.current = prompter;
  });

  // ── Take flow ──
  const canRecord = canRecordMore(takes, maxTakes) && !!media.stream && recorder.supported && !sent;

  const beginRecording = useCallback(() => {
    prompter.reset();
    marksRef.current = [];
    if (recorder.start()) {
      const first = script.lines[0];
      if (first) marksRef.current = [{ lineIndex: 0, lineId: first.id, atMs: 0, source: 'start' }];
      setTextPaused(false);
      setPhase('recording');
    } else setPhase('idle');
  }, [prompter, recorder, script]);

  const startTake = (force = false) => {
    if (phase !== 'idle' || (!force && !canRecord)) return;
    if (settings.countdown && countdownSeconds > 0) {
      setCount(countdownSeconds);
      setPhase('countdown');
    } else beginRecording();
  };

  // "Record now" from outside (the step's card): bring the recorder into view and start a take
  // once the camera is on. Kept pending while the camera starts; a camera error shows on the stage.
  const [pendingStart, setPendingStart] = useState(0);
  useEffect(() => {
    if (startSignal <= 0) return;
    setPendingStart(startSignal);
    rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [startSignal]);
  const startRef = useRef(startTake);
  useEffect(() => {
    startRef.current = startTake;
  });
  useEffect(() => {
    if (!pendingStart) return;
    if (media.starting) return;
    // Camera blocked / missing, or no take left: the stage shows why; nothing waits to start later.
    setPendingStart(0);
    if (media.stream && canRecord) startRef.current();
  }, [pendingStart, media.stream, media.starting, canRecord]);

  // Countdown from a deadline, so frequent re-renders (hints, meter) can't hold it back.
  const beginRef = useRef(beginRecording);
  useEffect(() => {
    beginRef.current = beginRecording;
  });
  useEffect(() => {
    if (phase !== 'countdown') return;
    const endsAt = performance.now() + countdownSeconds * 1000;
    const id = setInterval(() => {
      const left = Math.ceil((endsAt - performance.now()) / 1000);
      if (left <= 0) {
        clearInterval(id);
        beginRef.current();
      } else setCount(left);
    }, 100);
    return () => clearInterval(id);
  }, [phase, countdownSeconds]);

  const stopTake = useCallback(() => {
    if (phase === 'countdown') setPhase('idle');
    else if (phase === 'recording') recorder.stop();
  }, [phase, recorder]);

  const addManualMark = useCallback(() => {
    const at = recorder.now();
    if (at < 0) return;
    const line = prompter.line;
    const l = script.lines[line];
    if (l) marksRef.current = addLineMark(marksRef.current, line, l.id, at, 'manual');
  }, [recorder, prompter.line, script]);

  const dropTake = useCallback(
    (take: RecordedTake, type: 'redo' | 'remove') => {
      uploads.forget(take.id);
      onTakeDropped?.(take.id);
      URL.revokeObjectURL(take.url);
      urlsRef.current.delete(take.url);
      dispatch({ type, id: take.id });
    },
    [uploads, onTakeDropped],
  );

  const keepTake = useCallback(
    (take: RecordedTake) => {
      dispatch({ type: 'keep', id: take.id });
      uploads.upload({ ...take, state: 'kept' });
    },
    [uploads],
  );

  const redoTake = (take: RecordedTake) => {
    dropTake(take, 'redo');
    // The slot is free again: go straight into the next take.
    startTake(true);
  };

  // Numbers shift after a redo/remove; the upload meta uses the number at upload time.
  const kept = takes.filter((tk) => tk.state === 'kept');
  const allUploaded = kept.length > 0 && kept.every((tk) => uploads.uploads[tk.id]?.status === 'done');
  const reviewing = takes.some((tk) => tk.state === 'review');

  const sendTakes = () => {
    if (!allUploaded || reviewing) return;
    const ready: ReadyTake[] = kept.map((tk) => {
      const u = uploads.uploads[tk.id];
      return {
        id: tk.id,
        number: tk.number,
        mimeType: tk.mimeType,
        durationMs: tk.durationMs,
        sizeBytes: tk.blob.size,
        marks: tk.marks,
        uploadId: u?.uploadId ?? null,
        result: u?.result ?? null,
        blob: tk.blob,
      };
    });
    setSent(true);
    onTakesReady(ready);
  };

  // Revoke every object URL on unmount.
  useEffect(() => {
    const urls = urlsRef.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  // ── Preview ──
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.srcObject = media.stream;
    if (media.stream) v.play().catch(() => undefined);
  }, [media.stream]);

  const onMeta = () => {
    const v = videoRef.current;
    if (v?.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight);
  };

  // ── Keyboard and clicker ──
  const keyState = useRef({ phase, startTake, stopTake, prompter, addManualMark });
  useEffect(() => {
    keyState.current = { phase, startTake, stopTake, prompter, addManualMark };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = keyState.current;
      const key = e.key;
      let handled = true;
      if (key === ' ' || key === 'Spacebar' || key === 'b' || key === 'B' || key === '.') {
        if (k.phase === 'idle' && key !== 'b' && key !== 'B' && key !== '.') k.startTake();
        else if (k.phase === 'recording') setTextPaused((p) => !p);
        else if (k.phase === 'countdown') k.stopTake();
      } else if (key === 'F5') {
        if (k.phase === 'idle') k.startTake();
      } else if (key === 'PageDown' || key === 'ArrowDown' || key === 'ArrowRight') {
        k.prompter.next();
      } else if (key === 'PageUp' || key === 'ArrowUp' || key === 'ArrowLeft') {
        k.prompter.prev();
      } else if (key === 'Enter' || key === 'Escape') {
        if (k.phase !== 'idle') k.stopTake();
        else handled = false;
      } else if (key === 'm' || key === 'M') {
        k.addManualMark();
      } else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ── Render ──
  const hintKeys = hints.hints.slice(0, 2);
  const levelPct = Math.max(0, Math.min(100, ((hints.levelDb + 60) / 60) * 100));
  const stageMaxVh = settings.placement === 'above' ? 50 : 68;
  const used = takes.length;
  const prompterStatus =
    recording && settings.voiceFollow
      ? voiceStatus === 'listening'
        ? prompter.autoScrolling && !textPaused
          ? t('webVideoRecorder.prompter.voiceQuiet')
          : t('webVideoRecorder.prompter.listening')
        : voiceStatus === 'failed'
          ? t('webVideoRecorder.prompter.voiceFailed')
          : voiceStatus === 'unsupported'
            ? t('webVideoRecorder.prompter.voiceUnsupported')
            : undefined
      : undefined;

  const teleprompter = (
    <Teleprompter
      script={script}
      shownRef={prompter.shownRef}
      line={prompter.line}
      fontSize={settings.fontSize}
      mirror={settings.mirror}
      highlight={settings.highlight}
      placement={settings.placement}
      emptyText={t('webVideoRecorder.prompter.empty')}
      endText={t('webVideoRecorder.prompter.end')}
      atEnd={prompter.atEnd}
      status={prompterStatus}
    />
  );

  const deviceData = (list: MediaDeviceInfo[]) =>
    list.map((d, i) => ({ value: d.deviceId, label: d.label || t('webVideoRecorder.deviceDefault', { n: i + 1 }) }));

  return (
    <div ref={rootRef} className={classes.root} data-testid="studio-recorder" data-phase={phase}>
      <div className={classes.layout}>
        <div className={classes.stageColumn}>
          {settings.placement === 'above' ? teleprompter : null}

          <div
            className={classes.stage}
            style={{ aspectRatio: String(aspect), width: `min(100%, ${(stageMaxVh * aspect).toFixed(1)}vh)` }}
          >
            <video
              ref={videoRef}
              className={`${classes.video} ${classes.mirrored}`}
              autoPlay
              muted
              playsInline
              onLoadedMetadata={onMeta}
              onResize={onMeta}
              data-testid="preview"
            />
            {settings.guide ? <FramingGuide aspect={aspect} /> : null}
            {settings.placement === 'overlay' ? teleprompter : null}

            {!media.stream ? (
              <Stack align="center" justify="center" gap="sm" p="md" style={{ position: 'absolute', inset: 0, zIndex: 5 }}>
                {media.starting ? (
                  <>
                    <Loader color="gray" size="sm" />
                    <Text c="var(--color-overlay-on-media)" size="sm">
                      {t('webVideoRecorder.loading')}
                    </Text>
                  </>
                ) : (
                  <>
                    <Text c="var(--color-overlay-on-media)" size="sm" ta="center" maw={420}>
                      {t(`webVideoRecorder.error.${media.error ?? 'other'}` as AppKey)}
                    </Text>
                    {media.error !== 'insecure' && media.error !== 'unsupported' ? (
                      <Button size="xs" variant="white" onClick={media.restart}>
                        {t('webVideoRecorder.retryCamera')}
                      </Button>
                    ) : null}
                  </>
                )}
              </Stack>
            ) : null}

            {phase === 'recording' ? (
              <div className={classes.recBadge} data-testid="rec-badge">
                <span className={classes.recDot} />
                {t('webVideoRecorder.recording')} {formatClock(recorder.elapsedMs)}
              </div>
            ) : null}

            {phase === 'countdown' ? (
              <div className={classes.countdown} data-testid="countdown">
                <span key={count} className={classes.countdownNumber}>
                  {Math.max(1, count)}
                </span>
              </div>
            ) : null}

            {media.stream && phase !== 'countdown' ? (
              <div className={classes.hints} aria-live="polite" data-testid="hints">
                {hintKeys.map((h) => (
                  <span
                    key={h}
                    className={`${classes.hint} ${h === 'good' ? classes.hintGood : classes.hintWarn}`}
                    data-hint={h}
                  >
                    {t(`webVideoRecorder.hint.${h}` as AppKey)}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <div className={classes.controlBar}>
            <Tooltip label={t('webVideoRecorder.prompter.prev')}>
              <ActionIcon variant="default" size="lg" onClick={prompter.prev} aria-label={t('webVideoRecorder.prompter.prev')}>
                <IconArrowUp size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('webVideoRecorder.prompter.next')}>
              <ActionIcon variant="default" size="lg" onClick={prompter.next} aria-label={t('webVideoRecorder.prompter.next')}>
                <IconArrowDown size={18} />
              </ActionIcon>
            </Tooltip>

            {phase === 'idle' ? (
              <Button
                size="md"
                color="danger"
                leftSection={<IconPlayerRecordFilled size={18} />}
                onClick={() => startTake()}
                disabled={!canRecord}
                data-testid="record"
              >
                {t('webVideoRecorder.record', { n: Math.min(used + 1, maxTakes) })}
              </Button>
            ) : (
              <Button
                size="md"
                color="danger"
                variant={phase === 'countdown' ? 'light' : 'filled'}
                leftSection={<IconPlayerStopFilled size={18} />}
                onClick={stopTake}
                data-testid="stop"
              >
                {phase === 'countdown' ? t('webVideoRecorder.cancelCountdown') : t('webVideoRecorder.stop')}
              </Button>
            )}

            {phase === 'recording' ? (
              <>
                <Button
                  size="md"
                  variant="default"
                  leftSection={textPaused ? <IconPlayerPlay size={18} /> : <IconPlayerPause size={18} />}
                  onClick={() => setTextPaused((p) => !p)}
                  data-testid="pause-text"
                >
                  {textPaused ? t('webVideoRecorder.prompter.resume') : t('webVideoRecorder.prompter.pause')}
                </Button>
                <Tooltip label={t('webVideoRecorder.mark')}>
                  <ActionIcon variant="default" size="lg" onClick={addManualMark} aria-label={t('webVideoRecorder.mark')}>
                    <IconBookmark size={18} />
                  </ActionIcon>
                </Tooltip>
              </>
            ) : (
              <Tooltip label={t('webVideoRecorder.prompter.restart')}>
                <ActionIcon variant="default" size="lg" onClick={prompter.reset} aria-label={t('webVideoRecorder.prompter.restart')}>
                  <IconRewindBackward10 size={18} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>

          {!canRecord && phase === 'idle' && media.stream && !sent ? (
            <Text size="sm" c="dimmed" ta="center">
              {reviewing ? t('webVideoRecorder.reviewFirst') : t('webVideoRecorder.maxReached', { max: maxTakes })}
            </Text>
          ) : null}
          {recorder.error ? (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />} py={6}>
              {t('webVideoRecorder.error.recorder', { reason: recorder.error })}
            </Alert>
          ) : null}
          <Text className={classes.keys}>{t('webVideoRecorder.keys')}</Text>
        </div>

        <div className={classes.panel}>
          <Card withBorder padding="sm" radius="md">
            <Stack gap={8}>
              <Select
                label={t('webVideoRecorder.camera')}
                data={deviceData(media.cameras)}
                value={media.cameraId}
                onChange={(v) => v && media.setCameraId(v)}
                disabled={phase !== 'idle' || media.cameras.length < 2}
                allowDeselect={false}
                size="xs"
                comboboxProps={{ withinPortal: true }}
              />
              <Select
                label={t('webVideoRecorder.mic')}
                data={deviceData(media.mics)}
                value={media.micId}
                onChange={(v) => v && media.setMicId(v)}
                disabled={phase !== 'idle' || media.mics.length < 2}
                allowDeselect={false}
                size="xs"
                comboboxProps={{ withinPortal: true }}
              />
              <div>
                <Text size="xs" c="dimmed" mb={4}>
                  {t('webVideoRecorder.micLevel')}
                </Text>
                <div className={classes.meter} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(levelPct)}>
                  <div className={classes.meterFill} style={{ width: `${levelPct}%` }} />
                </div>
              </div>
              {faceDetection && hints.faceStatus === 'off' ? (
                <Text size="xs" c="dimmed">
                  {t('webVideoRecorder.hint.faceOff')}
                </Text>
              ) : null}
            </Stack>
          </Card>

          <Card withBorder padding="sm" radius="md">
            <Stack gap={10}>
              <Text fw={600} size="sm">
                {t('webVideoRecorder.settings')}
              </Text>
              <div>
                <Group justify="space-between">
                  <Text size="xs">{t('webVideoRecorder.prompter.speed')}</Text>
                  <Text size="xs" c="dimmed">
                    {t('webVideoRecorder.prompter.wpm', { n: settings.wpm })}
                  </Text>
                </Group>
                <Slider min={60} max={240} step={10} value={settings.wpm} onChange={(v) => set('wpm', v)} label={null} />
              </div>
              <div>
                <Text size="xs">{t('webVideoRecorder.prompter.fontSize')}</Text>
                <Slider min={18} max={72} step={2} value={settings.fontSize} onChange={(v) => set('fontSize', v)} />
              </div>
              <div>
                <Text size="xs" mb={4}>
                  {t('webVideoRecorder.prompter.placement')}
                </Text>
                <SegmentedControl
                  fullWidth
                  size="xs"
                  value={settings.placement}
                  onChange={(v) => set('placement', v as PrompterSettings['placement'])}
                  data={[
                    { value: 'overlay', label: t('webVideoRecorder.prompter.overlay') },
                    { value: 'above', label: t('webVideoRecorder.prompter.above') },
                  ]}
                />
              </div>
              <Switch size="sm" label={t('webVideoRecorder.prompter.voiceFollow')} checked={settings.voiceFollow} onChange={(e) => set('voiceFollow', e.currentTarget.checked)} />
              {settings.voiceFollow && voiceStatus === 'unsupported' ? (
                <Text size="xs" c="dimmed">
                  {t('webVideoRecorder.prompter.voiceUnsupported')}
                </Text>
              ) : null}
              <Switch size="sm" label={t('webVideoRecorder.prompter.highlight')} checked={settings.highlight} onChange={(e) => set('highlight', e.currentTarget.checked)} />
              <Switch size="sm" label={t('webVideoRecorder.prompter.mirror')} checked={settings.mirror} onChange={(e) => set('mirror', e.currentTarget.checked)} />
              <Switch size="sm" label={t('webVideoRecorder.prompter.countdown')} checked={settings.countdown} onChange={(e) => set('countdown', e.currentTarget.checked)} />
              <Switch size="sm" label={t('webVideoRecorder.prompter.guide')} checked={settings.guide} onChange={(e) => set('guide', e.currentTarget.checked)} />
            </Stack>
          </Card>

          <Card withBorder padding="sm" radius="md">
            <Stack gap={8}>
              <Group justify="space-between">
                <Text fw={600} size="sm">
                  {t('webVideoRecorder.takes')}
                </Text>
                <Badge variant="light" color="neutral">
                  {t('webVideoRecorder.takesLeft', { used, max: maxTakes })}
                </Badge>
              </Group>
              {takes.length === 0 ? (
                <Text size="xs" c="dimmed">
                  {t('webVideoRecorder.noTakes')}
                </Text>
              ) : null}
              {takes.map((tk) => (
                <TakeCard
                  key={tk.id}
                  take={tk}
                  upload={uploads.uploads[tk.id]}
                  disabled={phase !== 'idle' || sent}
                  onKeep={() => keepTake(tk)}
                  onRedo={() => redoTake(tk)}
                  onRemove={() => dropTake(tk, 'remove')}
                  onResumeUpload={() => uploads.upload(tk)}
                  onPauseUpload={() => uploads.pause(tk.id)}
                />
              ))}
              {sent ? (
                <Alert color="success" py={6} data-testid="sent">
                  {t('webVideoRecorder.sent')}
                </Alert>
              ) : (
                <Button
                  leftSection={<IconSend size={16} />}
                  onClick={sendTakes}
                  disabled={!allUploaded || reviewing || phase !== 'idle'}
                  data-testid="use-takes"
                >
                  {kept.length > 0 && !allUploaded ? t('webVideoRecorder.waitUpload') : t('webVideoRecorder.useTakes')}
                </Button>
              )}
              {onCancel ? (
                <Button variant="subtle" color="neutral" onClick={onCancel}>
                  {t('webVideoRecorder.close')}
                </Button>
              ) : null}
            </Stack>
          </Card>
        </div>
      </div>
    </div>
  );
}
