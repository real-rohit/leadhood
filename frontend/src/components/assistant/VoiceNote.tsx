'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Button, Group, Text, Tooltip } from '@mantine/core';
import {
  IconMicrophone,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconPlayerStopFilled,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';

/** Longest voice note the owner can record. */
export const VOICE_MAX_SECONDS = 120;
const LEVEL_BARS = 24;
const WAVE_BARS = 32;

export type RecordedVoice = {
  blob: Blob;
  /** Object URL for playback before upload (revoked by the recorder). */
  url: string;
  seconds: number;
  mimeType: string;
};

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Raw base64 (no data: prefix) for POST /assistant/directives/voice. */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const o of options) {
    try {
      if (MediaRecorder.isTypeSupported(o)) return o;
    } catch {
      /* older browsers */
    }
  }
  return '';
}

/** Stable pseudo-random bar heights for a waveform (same note → same shape). */
function waveShape(seed: string, n: number): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const r = ((h >>> 0) % 1000) / 1000;
    // A soft envelope so it looks like speech, not noise.
    const env = 0.55 + 0.45 * Math.sin((i / (n - 1)) * Math.PI);
    out.push(Math.max(0.18, Math.min(1, r * env + 0.15)));
  }
  return out;
}

/* ---------- Player ---------- */

/**
 * Play button + waveform for a voice note ("Harshit's voice · 0:12").
 * `onFirstPlay` fires once (members: marks the directive seen).
 */
export function VoicePlayer({
  url,
  seconds,
  label,
  seed,
  onFirstPlay,
  compact,
}: {
  url: string;
  seconds?: number | null;
  /** e.g. "Harshit's voice". */
  label: string;
  /** Keeps the waveform shape stable (directive id). */
  seed?: string;
  onFirstPlay?: () => void;
  compact?: boolean;
}) {
  const { t } = useT();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const firedRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState<number>(seconds ?? 0);
  const bars = useMemo(() => waveShape(seed || url, WAVE_BARS), [seed, url]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, [url]);

  const ensureAudio = () => {
    if (audioRef.current) return audioRef.current;
    const a = new Audio(url);
    a.preload = 'metadata';
    a.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration);
    });
    a.addEventListener('timeupdate', () => {
      const d = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : seconds || 0;
      setProgress(d ? Math.min(1, a.currentTime / d) : 0);
    });
    a.addEventListener('ended', () => {
      setPlaying(false);
      setProgress(0);
    });
    a.addEventListener('pause', () => setPlaying(false));
    a.addEventListener('play', () => setPlaying(true));
    audioRef.current = a;
    return a;
  };

  const toggle = async () => {
    const a = ensureAudio();
    if (!a.paused) {
      a.pause();
      return;
    }
    try {
      await a.play();
      if (!firedRef.current) {
        firedRef.current = true;
        onFirstPlay?.();
      }
    } catch {
      setPlaying(false);
      notifications.show({ color: 'danger', message: t('webAgent.voiceNote.playFailed') });
    }
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !Number.isFinite(a.duration) || !a.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    a.currentTime = ((e.clientX - rect.left) / rect.width) * a.duration;
  };

  const played = Math.round(progress * WAVE_BARS);
  return (
    <div className={`vq-voice${playing ? ' is-playing' : ''}${compact ? ' is-compact' : ''}`}>
      <ActionIcon
        size={compact ? 34 : 40}
        radius="xl"
        variant="filled"
        color="primary"
        onClick={() => void toggle()}
        aria-label={playing ? t('webAgent.voiceNote.pause') : t('webAgent.voiceNote.play')}
      >
        {playing ? <IconPlayerPauseFilled size={16} /> : <IconPlayerPlayFilled size={16} />}
      </ActionIcon>
      <div className="vq-voice__body">
        <div className="vq-voice__wave" onClick={seek} aria-hidden>
          {bars.map((v, i) => (
            <span
              key={i}
              className={i < played ? 'is-played' : undefined}
              style={{ ['--h' as string]: v, ['--i' as string]: i }}
            />
          ))}
        </div>
        <Text size="xs" c="dimmed" fw={600}>
          {label} · {formatClock(playing || progress ? progress * duration : duration)}
        </Text>
      </div>
    </div>
  );
}

/* ---------- Recorder ---------- */

type RecState = 'idle' | 'starting' | 'recording';

/**
 * Owner records a voice note: live timer + level bars, stops itself at 2 min,
 * then play back / record again / delete. The parent uploads on send.
 */
export function VoiceRecorder({
  value,
  onChange,
  existing,
  onRemoveExisting,
  disabled,
}: {
  value: RecordedVoice | null;
  onChange: (v: RecordedVoice | null) => void;
  /** Voice note already saved on the instruction being edited. */
  existing?: { url: string; seconds?: number | null } | null;
  onRemoveExisting?: () => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [state, setState] = useState<RecState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(LEVEL_BARS).fill(0.08));
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const tickRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const chunksRef = useRef<Blob[]>([]);
  const urlRef = useRef<string | null>(null);
  const discardRef = useRef(false);
  const mountedRef = useRef(true);

  const supported =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  const teardown = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    tickRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, []);

  // Revoke the playback URL when the note is replaced / removed / unmounted.
  useEffect(() => {
    const prev = urlRef.current;
    urlRef.current = value?.url ?? null;
    if (prev && prev !== value?.url) URL.revokeObjectURL(prev);
  }, [value]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discardRef.current = true;
      try {
        if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      } catch {
        /* already stopped */
      }
      teardown();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, [teardown]);

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state === 'recording') rec.stop();
  }, []);

  const start = async () => {
    if (!supported) {
      notifications.show({ color: 'warning', message: t('webAgent.voiceNote.unsupported') });
      return;
    }
    setState('starting');
    discardRef.current = false;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      if (!mountedRef.current) return;
      setState('idle');
      notifications.show({
        color: 'warning',
        title: t('webAgent.voiceNote.deniedTitle'),
        message: t('webAgent.voiceNote.denied'),
      });
      return;
    }
    // Left the screen (or discarded) while the permission prompt was open: free the mic.
    if (!mountedRef.current || discardRef.current) {
      stream.getTracks().forEach((tr) => tr.stop());
      return;
    }
    streamRef.current = stream;
    const mimeType = pickMimeType();
    let rec: MediaRecorder;
    try {
      rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      teardown();
      setState('idle');
      notifications.show({ color: 'warning', message: t('webAgent.voiceNote.unsupported') });
      return;
    }
    recorderRef.current = rec;
    chunksRef.current = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) chunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      const secs = Math.min(VOICE_MAX_SECONDS, (performance.now() - startedAtRef.current) / 1000);
      teardown();
      setState('idle');
      setLevels(Array(LEVEL_BARS).fill(0.08));
      if (discardRef.current) return;
      const type = (rec.mimeType || mimeType || 'audio/webm').split(';')[0];
      const blob = new Blob(chunksRef.current, { type });
      if (!blob.size) return;
      onChange({ blob, url: URL.createObjectURL(blob), seconds: Math.max(1, Math.round(secs)), mimeType: type });
    };

    // Level meter from the mic.
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        const ac = new Ctor();
        audioCtxRef.current = ac;
        const src = ac.createMediaStreamSource(stream);
        const analyser = ac.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let lastPush = 0;
        const loop = (now: number) => {
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i] - 128));
          if (now - lastPush > 70) {
            lastPush = now;
            const level = Math.min(1, 0.08 + (peak / 128) * 1.6);
            setLevels((prev) => [...prev.slice(1), level]);
          }
          rafRef.current = requestAnimationFrame(loop);
        };
        rafRef.current = requestAnimationFrame(loop);
      }
    } catch {
      /* meter is decoration only */
    }

    startedAtRef.current = performance.now();
    setElapsed(0);
    tickRef.current = window.setInterval(() => {
      const secs = (performance.now() - startedAtRef.current) / 1000;
      setElapsed(secs);
      if (secs >= VOICE_MAX_SECONDS) {
        notifications.show({ color: 'neutral', message: t('webAgent.voiceNote.maxReached'), autoClose: 3000 });
        stop();
      }
    }, 200);
    rec.start(250);
    setState('recording');
  };

  const rerecord = () => {
    onChange(null);
    void start();
  };

  if (state === 'recording' || state === 'starting') {
    return (
      <div className="vq-rec is-live">
        <span className="vq-rec__dot" aria-hidden />
        <Text size="sm" fw={700} className="vq-rec__time">
          {formatClock(elapsed)}
          <Text span size="xs" c="dimmed" fw={500}>
            {' '}
            / {formatClock(VOICE_MAX_SECONDS)}
          </Text>
        </Text>
        <div className="vq-rec__levels" aria-hidden>
          {levels.map((v, i) => (
            <span key={i} style={{ ['--h' as string]: v }} />
          ))}
        </div>
        <Text size="xs" c="dimmed" visibleFrom="xs">
          {t('webAgent.voiceNote.recording')}
        </Text>
        <Button
          size="compact-sm"
          color="danger"
          radius="xl"
          leftSection={<IconPlayerStopFilled size={14} />}
          onClick={stop}
          loading={state === 'starting'}
        >
          {t('webAgent.voiceNote.stop')}
        </Button>
      </div>
    );
  }

  const shown = value ?? null;
  const saved = !shown && existing?.url ? existing : null;
  if (shown || saved) {
    return (
      <Group gap={8} wrap="nowrap" className="vq-rec">
        <div style={{ flex: 1, minWidth: 0 }}>
          <VoicePlayer
            url={shown ? shown.url : saved!.url}
            seconds={shown ? shown.seconds : saved!.seconds}
            label={t('webAgent.voiceNote.yours')}
            compact
          />
        </div>
        <Tooltip label={t('webAgent.voiceNote.rerecord')}>
          <ActionIcon
            variant="light"
            radius="xl"
            size="lg"
            disabled={disabled}
            onClick={rerecord}
            aria-label={t('webAgent.voiceNote.rerecord')}
          >
            <IconRefresh size={16} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('webAgent.voiceNote.delete')}>
          <ActionIcon
            variant="light"
            color="danger"
            radius="xl"
            size="lg"
            disabled={disabled}
            onClick={() => (shown ? onChange(null) : onRemoveExisting?.())}
            aria-label={t('webAgent.voiceNote.delete')}
          >
            <IconTrash size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>
    );
  }

  return (
    <Group gap={10} wrap="nowrap" align="center">
      <Button
        variant="light"
        radius="xl"
        leftSection={<IconMicrophone size={16} />}
        onClick={() => void start()}
        disabled={disabled || !supported}
      >
        {t('webAgent.voiceNote.record')}
      </Button>
      <Text size="xs" c="dimmed">
        {supported ? t('webAgent.voiceNote.help') : t('webAgent.voiceNote.unsupported')}
      </Text>
    </Group>
  );
}
