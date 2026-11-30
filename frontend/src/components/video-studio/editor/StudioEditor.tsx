'use client';

/**
 * Video Studio timeline editor. Controlled: it shows `timeline` and calls `onChange` with the
 * next one after each edit. Backend work (media pickers, AI regenerate, renders) goes through
 * `actions`, media keys become URLs through `mediaResolver`. See README.md in this folder.
 */
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useElementSize, useMediaQuery, useViewportSize } from '@mantine/hooks';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Grid,
  Group,
  Menu,
  Paper,
  ScrollArea,
  Slider,
  Stack,
  Tabs,
  Text,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconCut,
  IconMagnet,
  IconPhoto,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerSkipBack,
  IconPlus,
  IconRocket,
  IconSparkles,
  IconTrash,
  IconZoomIn,
  IconZoomOut,
  IconEye,
  IconLayoutBoardSplit,
  IconChevronDown,
} from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import {
  TimelineSchema,
  arollDurMs,
  timelineDurationMs,
  type BrollClip,
  type Timeline,
} from './timeline.types';
import {
  emptyHistory,
  recordHistory,
  redoHistory,
  timelineReducer,
  undoHistory,
  type ClipRef,
  type History,
  type TimelineAction,
} from './timelineReducer';
import { formatMs, refAt, toFrameMs } from './timeline.utils';
import type { StudioEditorProps } from './editor.types';
import { TimelineView } from './TimelineView';
import { PreviewPlayer, type PreviewPin } from './PreviewPlayer';
import { ReviewScrubber } from './ReviewScrubber';
import { commentAt } from './review.utils';
import { ArollPanel } from './panels/ArollPanel';
import { BrollPanel } from './panels/BrollPanel';
import {
  AudioPanel,
  CaptionsPanel,
  FormatPanel,
  LookPanel,
} from './panels/SettingsPanels';
import { OverlaysPanel } from './panels/OverlaysPanel';
import type { PanelProps } from './panels/shared';
import { EffectsPanel } from './pro/ProControls';
import { cutsOf, punchIn } from './pro/pro.utils';

const ZOOM_MIN = 0.01; // px per ms (10 px a second)
const ZOOM_MAX = 1;
const ZOOM_DEFAULT = 0.08;
const FRAME_MS = 1000 / 30;
const NEW_BROLL_MS = 2500;

type PanelTab = 'review' | 'clip' | 'look' | 'fx' | 'audio' | 'captions' | 'format' | 'overlays';
/** Tabs behind "More" while the review panel is open. */
const MORE_TABS: PanelTab[] = ['look', 'fx', 'format', 'overlays'];
const MORE_TAB_LABEL = {
  captions: 'webVideoEditor.tab.captions',
  audio: 'webVideoEditor.tab.audio',
  look: 'webVideoEditor.tab.look',
  fx: 'webVideoPro.tab.effects',
  format: 'webVideoEditor.tab.format',
  overlays: 'webVideoEditor.tab.overlays',
} as const;
/** Below this side-panel width Audio and Captions fold into "More" too (1280 / 1024 wide screens). */
const NARROW_PANEL_PX = 420;
/** Preview height when reviewing: as big as fits with the timeline still on screen. */
const REVIEW_PREVIEW_MIN = 320;
const REVIEW_PREVIEW_MAX = 620;
/** Room left for the page header, toolbar and the first timeline rows. */
const REVIEW_CHROME_PX = 520;

let idSeq = 0;
/** Short unique id for new clips. */
export function newClipId(prefix: string): string {
  idSeq += 1;
  return `${prefix}_${Date.now().toString(36)}${idSeq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function exists(t: Timeline, ref: ClipRef | null): boolean {
  if (!ref) return false;
  if (ref.track === 'aroll') return t.aroll.some((c) => c.id === ref.id);
  if (ref.track === 'broll') return t.broll.some((c) => c.id === ref.id);
  if (ref.track === 'overlays') return !!t.overlays[ref.index];
  return !!t.captions?.words[ref.index];
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  );
}

export function StudioEditor({
  timeline,
  onChange,
  mediaResolver,
  actions = {},
  musicOptions,
  lookPresets,
  captionStyles,
  readOnly,
  timelineHeight,
  review,
  handleRef,
  captionsExtra,
  captionDisplay,
}: StudioEditorProps) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 48em)') ?? false;
  const { height: viewH } = useViewportSize();
  const { ref: panelRef, width: panelW } = useElementSize();
  const moreTabs: PanelTab[] =
    panelW > 0 && panelW < NARROW_PANEL_PX ? ['audio', 'captions', ...MORE_TABS] : MORE_TABS;
  const reviewPreviewH = Math.round(
    Math.min(REVIEW_PREVIEW_MAX, Math.max(REVIEW_PREVIEW_MIN, (viewH || 900) - REVIEW_CHROME_PX)),
  );
  const [safeZone, setSafeZone] = useState(false);
  const parsed = useMemo(() => TimelineSchema.safeParse(timeline), [timeline]);

  const [history, setHistory] = useState<History>(emptyHistory);
  const [draft, setDraft] = useState<TimelineAction | null>(null);
  const [selectionRaw, setSelection] = useState<ClipRef | null>(null);
  const [tab, setTab] = useState<PanelTab>(review ? 'review' : 'look');
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pxPerMs, setPxPerMs] = useState(ZOOM_DEFAULT);
  const [snap, setSnap] = useState(true);
  const [rendering, setRendering] = useState<'preview' | 'final' | null>(null);

  const shown = useMemo(
    () => (draft ? timelineReducer(timeline, draft) : timeline),
    [timeline, draft],
  );
  // The preview draws the caption words in the chosen writing; edits still work on the saved words.
  const previewTimeline = useMemo(() => {
    const words = shown.captions?.words;
    if (!captionDisplay || !words?.length || !Object.keys(captionDisplay).length) return shown;
    return {
      ...shown,
      captions: { ...shown.captions!, words: words.map((w) => (captionDisplay[w.text] ? { ...w, text: captionDisplay[w.text] } : w)) },
    };
  }, [shown, captionDisplay]);
  const durMs = timelineDurationMs(shown);
  const selection = exists(timeline, selectionRaw) ? selectionRaw : null;

  /* ------------------------------ edits + history ----------------------------- */

  // Latest values for the stable callbacks below (the timeline tracks are memoised on them).
  const latest = useRef({ timeline, history, onChange, readOnly });
  useEffect(() => {
    latest.current = { timeline, history, onChange, readOnly };
  });
  const playheadMsRef = useRef(playheadMs);
  const selectionRef = useRef(selection);
  useEffect(() => {
    playheadMsRef.current = playheadMs;
    selectionRef.current = selection;
  });

  const dispatch = useCallback((action: TimelineAction) => {
    const {
      timeline: cur,
      history: h,
      onChange: emit,
      readOnly: ro,
    } = latest.current;
    if (ro) return;
    const next = timelineReducer(cur, action);
    if (next === cur) return;
    const nh = recordHistory(h, cur);
    latest.current = { ...latest.current, timeline: next, history: nh };
    setHistory(nh);
    emit(next);
  }, []);

  const undo = useCallback(() => {
    const {
      timeline: cur,
      history: h,
      onChange: emit,
      readOnly: ro,
    } = latest.current;
    const res = !ro && undoHistory(h, cur);
    if (!res) return;
    latest.current = {
      ...latest.current,
      timeline: res.present,
      history: res.history,
    };
    setHistory(res.history);
    emit(res.present);
  }, []);

  const redo = useCallback(() => {
    const {
      timeline: cur,
      history: h,
      onChange: emit,
      readOnly: ro,
    } = latest.current;
    const res = !ro && redoHistory(h, cur);
    if (!res) return;
    latest.current = {
      ...latest.current,
      timeline: res.present,
      history: res.history,
    };
    setHistory(res.history);
    emit(res.present);
  }, []);

  const select = useCallback((ref: ClipRef | null) => {
    setSelection(ref);
    if (!ref) return;
    setTab(
      ref.track === 'overlays'
        ? 'overlays'
        : ref.track === 'captions'
          ? 'captions'
          : 'clip',
    );
  }, [setSelection, setTab]);

  const seek = useCallback((ms: number) => {
    setPlayheadMs(Math.max(0, Math.round(ms)));
  }, []);

  const zoom = useCallback((factor: number) => {
    setPxPerMs((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z * factor)));
  }, []);

  const selectMusic = useCallback(() => {
    setSelection(null);
    setTab('audio');
  }, [setSelection, setTab]);

  const split = useCallback(() => {
    const cur = latest.current.timeline;
    const at = toFrameMs(playheadMsRef.current);
    const ref =
      (selectionRef.current && exists(cur, selectionRef.current)
        ? selectionRef.current
        : null) ?? refAt(cur, 'aroll', at);
    if (!ref || ref.track === 'captions') return;
    dispatch({
      type: 'split',
      ref,
      atMs: at,
      newId: newClipId(ref.track === 'aroll' ? 'a' : 'b'),
    });
  }, [dispatch]);

  /** T: a transition at the cut nearest the playhead (the default one, else a crossfade). */
  const addTransition = useCallback(() => {
    const cur = latest.current.timeline;
    const at = playheadMsRef.current;
    const cut = cutsOf(cur).sort((a, b) => Math.abs(a.atMs - at) - Math.abs(b.atMs - at))[0];
    if (!cut || Math.abs(cut.atMs - at) > 3000) {
      notifications.show({ message: t('webVideoPro.transition.noCut') });
      return;
    }
    const tr = cur.transitions?.default ?? { type: 'crossfade' as const };
    dispatch({
      type: 'updateAroll',
      id: cut.into.id,
      patch: { transitionIn: tr.type === 'cut' ? { type: 'crossfade' } : tr },
    });
    setSelection({ track: 'aroll', id: cut.into.id });
    setTab('clip');
    notifications.show({ color: 'success', message: t('webVideoPro.transition.added') });
  }, [dispatch, t, setSelection, setTab]);

  /** Z: punch-in at the playhead on the talking clip there. */
  const addPunchIn = useCallback(() => {
    const cur = latest.current.timeline;
    const at = playheadMsRef.current;
    const clip = cur.aroll.find((c) => at >= c.atMs && at < c.atMs + arollDurMs(c));
    if (!clip) return;
    dispatch({
      type: 'updateAroll',
      id: clip.id,
      patch: { zoom: punchIn(clip.zoom, at - clip.atMs, arollDurMs(clip)) },
    });
  }, [dispatch]);

  const remove = useCallback(() => {
    const ref = selectionRef.current;
    if (!ref) return;
    dispatch({ type: 'delete', ref });
    setSelection(null);
  }, [dispatch, setSelection]);

  /* ---------------------------------- clock ---------------------------------- */

  const togglePlay = useCallback(() => {
    setPlaying((p) => {
      if (
        !p &&
        playheadMsRef.current >=
          timelineDurationMs(latest.current.timeline) - FRAME_MS
      )
        setPlayheadMs(0);
      return !p;
    });
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const startedAt = performance.now() - playheadMsRef.current;
    const tick = (now: number) => {
      const ms = now - startedAt;
      const end = timelineDurationMs(latest.current.timeline);
      if (ms >= end) {
        setPlayheadMs(end);
        setPlaying(false);
        return;
      }
      setPlayheadMs(ms);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useImperativeHandle(
    handleRef,
    () => ({
      seek: (ms: number) => setPlayheadMs(Math.max(0, Math.round(ms))),
      pause: () => setPlaying(false),
      playheadMs: () => Math.round(playheadMsRef.current),
    }),
    [],
  );

  // A new pin / range, or a comment picked elsewhere, brings the review tab forward.
  const hasReview = !!review;
  const focusKey = review?.focusKey;
  const activeCommentId = review?.activeCommentId;
  useEffect(() => {
    if (hasReview && (focusKey !== undefined || activeCommentId)) setTab('review');
  }, [hasReview, focusKey, activeCommentId]);

  const pinFrame = useCallback(
    (pt: { x: number; y: number }) => {
      setPlaying(false);
      review?.onPinFrame?.({ ...pt, timeMs: Math.round(playheadMsRef.current) });
    },
    [review],
  );

  /* -------------------------------- shortcuts -------------------------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        redo();
      } else if (mod) {
        return;
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (k === 's') {
        split();
      } else if (k === 't') {
        addTransition();
      } else if (k === 'z') {
        addPunchIn();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectionRef.current) {
          e.preventDefault();
          remove();
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 1000 : FRAME_MS;
        setPlayheadMs((ms) =>
          Math.max(0, Math.round(ms + (e.key === 'ArrowLeft' ? -step : step))),
        );
      } else if (e.key === 'Home') {
        setPlayheadMs(0);
      } else if (e.key === '=' || e.key === '+') {
        zoom(1.25);
      } else if (e.key === '-') {
        zoom(1 / 1.25);
      } else if (k === 'n') {
        setSnap((s) => !s);
      } else if (e.key === 'Escape') {
        setSelection(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, togglePlay, split, remove, zoom, addTransition, addPunchIn]);

  /* --------------------------------- actions --------------------------------- */

  const addBroll = async (source: 'pick' | 'ai') => {
    const atMs = toFrameMs(playheadMs);
    const base: BrollClip = {
      id: newClipId('b'),
      kind: 'ai_video',
      mediaKey: '',
      atMs,
      durMs: NEW_BROLL_MS,
      layout: 'full',
      motion: 'kenburns_in',
      transition: 'fade',
      prompt: '',
    };
    if (source === 'pick' && actions.pickMedia) {
      try {
        const picked = await actions.pickMedia({
          slot: null,
          accept: ['image', 'video'],
        });
        if (!picked) return;
        const clip: BrollClip = {
          ...base,
          kind: picked.kind,
          mediaKey: picked.mediaKey,
          durMs: picked.durMs ?? NEW_BROLL_MS,
        };
        if (picked.kind.endsWith('video')) clip.motion = 'none';
        delete clip.prompt;
        dispatch({ type: 'addBroll', clip });
        select({ track: 'broll', id: clip.id });
      } catch {
        notifications.show({
          color: 'danger',
          message: t('webVideoEditor.broll.pickFailed'),
        });
      }
      return;
    }
    dispatch({ type: 'addBroll', clip: base });
    select({ track: 'broll', id: base.id });
  };

  const render = async (kind: 'preview' | 'final') => {
    const fn = kind === 'preview' ? actions.previewRender : actions.finalRender;
    if (!fn) return;
    setPlaying(false);
    setRendering(kind);
    try {
      await fn(timeline);
      notifications.show({
        color: 'success',
        message: t(
          kind === 'preview'
            ? 'webVideoEditor.render.previewStarted'
            : 'webVideoEditor.render.finalStarted',
        ),
      });
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webVideoEditor.render.failed'),
        message: err instanceof Error ? err.message : '',
      });
    } finally {
      setRendering(null);
    }
  };

  if (!parsed.success) {
    return (
      <Alert color="danger" title={t('webVideoEditor.invalid')}>
        <Text size="xs" ff="monospace">
          {parsed.error.issues
            .slice(0, 5)
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('\n')}
        </Text>
      </Alert>
    );
  }

  const panelProps: PanelProps = {
    timeline,
    dispatch,
    mediaResolver,
    actions,
    playheadMs,
    readOnly,
  };
  const selAroll =
    selection?.track === 'aroll'
      ? timeline.aroll.find((c) => c.id === selection.id)
      : undefined;
  const selBroll =
    selection?.track === 'broll'
      ? timeline.broll.find((c) => c.id === selection.id)
      : undefined;
  const emptySlots = timeline.broll.filter((c) => !c.mediaKey).length;
  const pins: PreviewPin[] = [];
  if (review) {
    for (const c of review.comments) {
      if (c.x == null || c.y == null) continue;
      if (c.id !== review.activeCommentId && !commentAt(c, playheadMs)) continue;
      pins.push({
        id: c.id,
        x: c.x,
        y: c.y,
        label: c.label,
        active: c.id === review.activeCommentId,
        resolved: c.status === 'resolved',
      });
    }
    const d = review.draft;
    if (d && d.x != null && d.y != null) pins.push({ id: '__draft', x: d.x, y: d.y, label: '+', draft: true, active: true });
  }
  const preview = (height?: number) => (
    <PreviewPlayer
      timeline={previewTimeline}
      timeMs={playheadMs}
      playing={playing}
      mediaResolver={mediaResolver}
      onTogglePlay={togglePlay}
      height={height}
      safeZone={safeZone}
      pins={pins}
      onFrameClick={review?.onPinFrame ? pinFrame : undefined}
      onPinClick={review?.onSelectComment}
    />
  );
  const safeZoneButton = (
    <Tooltip label={t('webVideoEditor.safe.help')}>
      <Button
        size="compact-xs"
        variant={safeZone ? 'light' : 'subtle'}
        leftSection={<IconLayoutBoardSplit size={14} />}
        onClick={() => setSafeZone((v) => !v)}
        aria-pressed={safeZone}
      >
        {t('webVideoEditor.safe.toggle')}
      </Button>
    </Tooltip>
  );

  // Phone: review only (watch, tap the video to comment, approve). Editing stays on a wide screen.
  if (review && phone) {
    return (
      <Stack gap="xs" pb={review.primary ? 72 : 0}>
        <Box style={{ background: cssVar.bg.inverse, borderRadius: 12, padding: 4 }}>
          {preview(Math.round(Math.min(520, (viewH || 844) * 0.48)))}
        </Box>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Group gap={4} wrap="nowrap">
            <ActionIcon
              size="lg"
              variant="filled"
              onClick={togglePlay}
              aria-label={t(playing ? 'webVideoEditor.action.pause' : 'webVideoEditor.action.play')}
            >
              {playing ? <IconPlayerPause size={18} /> : <IconPlayerPlay size={18} />}
            </ActionIcon>
            <Text size="sm" ff="monospace">
              {formatMs(playheadMs)} / {formatMs(durMs)}
            </Text>
          </Group>
          {safeZoneButton}
        </Group>
        <ReviewScrubber
          durMs={durMs}
          playheadMs={playheadMs}
          comments={review.comments}
          activeId={review.activeCommentId}
          onSeek={seek}
          onSelect={review.onSelectComment}
          label={t('webVideoEditor.track.comments')}
        />
        <Text size="xs" c="dimmed" ta="center">
          {t('webVideoEditor.review.tapToComment')}
        </Text>
        <Box>{review.panel}</Box>
        {review.primary && (
          <Box
            style={{
              position: 'fixed',
              left: 0,
              right: 0,
              bottom: 0,
              padding: '10px 16px calc(10px + env(safe-area-inset-bottom))',
              background: cssVar.bg.card,
              borderTop: `1px solid ${cssVar.border.default}`,
              zIndex: 150,
            }}
          >
            <Group grow>{review.primary}</Group>
          </Box>
        )}
      </Stack>
    );
  }

  const tip = (label: string, keys: string) => `${label} (${keys})`;

  return (
    <Stack gap="sm">
      {/* Toolbar */}
      <Paper withBorder radius="md" p={6}>
        <Group justify="space-between" gap="xs" wrap="wrap">
          <Group gap={4} wrap="nowrap">
            <Tooltip label={tip(t('webVideoEditor.action.toStart'), 'Home')}>
              <ActionIcon
                variant="subtle"
                onClick={() => seek(0)}
                aria-label={t('webVideoEditor.action.toStart')}
              >
                <IconPlayerSkipBack size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip
              label={tip(
                t(
                  playing
                    ? 'webVideoEditor.action.pause'
                    : 'webVideoEditor.action.play',
                ),
                'Space',
              )}
            >
              <ActionIcon
                variant="filled"
                onClick={togglePlay}
                aria-label={t(
                  playing
                    ? 'webVideoEditor.action.pause'
                    : 'webVideoEditor.action.play',
                )}
              >
                {playing ? (
                  <IconPlayerPause size={18} />
                ) : (
                  <IconPlayerPlay size={18} />
                )}
              </ActionIcon>
            </Tooltip>
            <Text size="sm" ff="monospace" px={6}>
              {formatMs(playheadMs)} / {formatMs(durMs)}
            </Text>
            <Tooltip label={tip(t('webVideoEditor.action.undo'), 'Ctrl+Z')}>
              <ActionIcon
                variant="subtle"
                onClick={undo}
                disabled={readOnly || !history.past.length}
                aria-label={t('webVideoEditor.action.undo')}
              >
                <IconArrowBackUp size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip
              label={tip(t('webVideoEditor.action.redo'), 'Ctrl+Shift+Z')}
            >
              <ActionIcon
                variant="subtle"
                onClick={redo}
                disabled={readOnly || !history.future.length}
                aria-label={t('webVideoEditor.action.redo')}
              >
                <IconArrowForwardUp size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={tip(t('webVideoEditor.action.split'), 'S')}>
              <ActionIcon
                variant="subtle"
                onClick={split}
                disabled={readOnly}
                aria-label={t('webVideoEditor.action.split')}
              >
                <IconCut size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={tip(t('webVideoEditor.action.delete'), 'Del')}>
              <ActionIcon
                variant="subtle"
                color="danger"
                onClick={remove}
                disabled={readOnly || !selection}
                aria-label={t('webVideoEditor.action.delete')}
              >
                <IconTrash size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip
              label={tip(
                t(
                  snap
                    ? 'webVideoEditor.action.snapOn'
                    : 'webVideoEditor.action.snapOff',
                ),
                'N',
              )}
            >
              <ActionIcon
                variant={snap ? 'light' : 'subtle'}
                onClick={() => setSnap((s) => !s)}
                aria-label={t('webVideoEditor.action.snapOn')}
                aria-pressed={snap}
              >
                <IconMagnet size={18} />
              </ActionIcon>
            </Tooltip>
            <Menu position="bottom-start" withinPortal>
              <Menu.Target>
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconPlus size={14} />}
                  disabled={readOnly}
                >
                  {t('webVideoEditor.action.addBroll')}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                {actions.pickMedia && (
                  <Menu.Item
                    leftSection={<IconPhoto size={14} />}
                    onClick={() => void addBroll('pick')}
                  >
                    {t('webVideoEditor.action.addFromProducts')}
                  </Menu.Item>
                )}
                <Menu.Item
                  leftSection={<IconSparkles size={14} />}
                  onClick={() => void addBroll('ai')}
                >
                  {t('webVideoEditor.action.addAiSlot')}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>

          <Group gap="xs" wrap="nowrap">
            <ActionIcon
              variant="subtle"
              onClick={() => zoom(1 / 1.25)}
              aria-label={t('webVideoEditor.action.zoomOut')}
            >
              <IconZoomOut size={18} />
            </ActionIcon>
            <Slider
              display={review ? 'none' : undefined}
              w={110}
              size="xs"
              min={Math.log(ZOOM_MIN)}
              max={Math.log(ZOOM_MAX)}
              step={0.01}
              value={Math.log(pxPerMs)}
              onChange={(v) => setPxPerMs(Math.exp(v))}
              label={null}
              aria-label={t('webVideoEditor.action.zoom')}
            />
            <ActionIcon
              variant="subtle"
              onClick={() => zoom(1.25)}
              aria-label={t('webVideoEditor.action.zoomIn')}
            >
              <IconZoomIn size={18} />
            </ActionIcon>
            {actions.previewRender && (
              <Button
                size="xs"
                variant="default"
                leftSection={<IconEye size={14} />}
                loading={rendering === 'preview'}
                disabled={rendering !== null}
                onClick={() => void render('preview')}
              >
                {t('webVideoEditor.render.preview')}
              </Button>
            )}
            {actions.finalRender && (
              <Button
                size="xs"
                variant={review?.primary ? 'default' : 'filled'}
                leftSection={<IconRocket size={14} />}
                loading={rendering === 'final'}
                disabled={readOnly || rendering !== null || emptySlots > 0}
                onClick={() => void render('final')}
              >
                {t('webVideoEditor.render.final')}
              </Button>
            )}
            {review?.primary}
          </Group>
        </Group>
        {emptySlots > 0 && actions.finalRender && (
          <Text size="xs" c="dimmed" px={6} pt={4}>
            {t('webVideoEditor.render.emptySlots', { n: emptySlots })}
          </Text>
        )}
      </Paper>

      <Grid gap="sm">
        <Grid.Col span={review ? { base: 12, md: 7 } : { base: 12, md: 7, lg: 8 }}>
          <Paper
            withBorder
            radius="md"
            p="sm"
            style={{ background: cssVar.bg.subtle }}
          >
            {preview(review ? reviewPreviewH : undefined)}
            <Group justify="center" gap={6} mt={6}>
              <Badge variant="light" size="sm">
                {shown.aspect}
              </Badge>
              {safeZoneButton}
              <Text size="xs" c="dimmed">
                {review?.onPinFrame
                  ? t('webVideoEditor.review.clickToComment')
                  : t('webVideoEditor.preview.note')}
              </Text>
            </Group>
          </Paper>
        </Grid.Col>
        <Grid.Col span={review ? { base: 12, md: 5 } : { base: 12, md: 5, lg: 4 }}>
          <Paper ref={panelRef} withBorder radius="md" p={0} style={{ height: '100%' }}>
            <Tabs
              value={tab}
              onChange={(v) => v && setTab(v as PanelTab)}
              keepMounted={false}
            >
              <Tabs.List
                grow={!review}
                style={review ? { flexWrap: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none' } : undefined}
              >
                {review && (
                  <Tabs.Tab
                    value="review"
                    rightSection={
                      review.comments.some((c) => c.status === 'open') ? (
                        <Badge size="xs" circle color="danger">
                          {review.comments.filter((c) => c.status === 'open').length}
                        </Badge>
                      ) : undefined
                    }
                  >
                    {review.panelLabel}
                  </Tabs.Tab>
                )}
                <Tabs.Tab value="clip">{t('webVideoEditor.tab.clip')}</Tabs.Tab>
                {!review && <Tabs.Tab value="look">{t('webVideoEditor.tab.look')}</Tabs.Tab>}
                {!review && <Tabs.Tab value="fx">{t('webVideoPro.tab.effects')}</Tabs.Tab>}
                {!(review && moreTabs.includes('audio')) && (
                  <Tabs.Tab value="audio">{t('webVideoEditor.tab.audio')}</Tabs.Tab>
                )}
                {!(review && moreTabs.includes('captions')) && (
                  <Tabs.Tab value="captions">{t('webVideoEditor.tab.captions')}</Tabs.Tab>
                )}
                {!review && (
                  <Tabs.Tab value="format">
                    {t('webVideoEditor.tab.format')}
                  </Tabs.Tab>
                )}
                {!review && (
                  <Tabs.Tab value="overlays">
                    {t('webVideoEditor.tab.overlays')}
                  </Tabs.Tab>
                )}
                {review && (
                  // Review mode keeps the panel narrow: the less used tabs fold into "More".
                  <Menu position="bottom-end" withinPortal>
                    <Menu.Target>
                      <Button
                        variant={moreTabs.includes(tab) ? 'light' : 'subtle'}
                        rightSection={<IconChevronDown size={14} />}
                        size="compact-sm"
                        my={6}
                        ml="auto"
                        mr={6}
                        aria-label={t('webVideoEditor.tab.more')}
                      >
                        {moreTabs.includes(tab)
                          ? t(MORE_TAB_LABEL[tab as keyof typeof MORE_TAB_LABEL])
                          : t('webVideoEditor.tab.more')}
                      </Button>
                    </Menu.Target>
                    <Menu.Dropdown>
                      {moreTabs.map((value) => (
                        <Menu.Item key={value} onClick={() => setTab(value)}>
                          {t(MORE_TAB_LABEL[value as keyof typeof MORE_TAB_LABEL])}
                        </Menu.Item>
                      ))}
                    </Menu.Dropdown>
                  </Menu>
                )}
              </Tabs.List>
              <ScrollArea.Autosize mah={review ? reviewPreviewH + 20 : 560}>
                <Box p="sm">
                  {review && <Tabs.Panel value="review">{review.panel}</Tabs.Panel>}
                  <Tabs.Panel value="clip">
                    {selAroll ? (
                      <ArollPanel
                        {...panelProps}
                        clip={selAroll}
                        onSplit={split}
                      />
                    ) : selBroll ? (
                      <BrollPanel {...panelProps} clip={selBroll} />
                    ) : (
                      <Text size="sm" c="dimmed">
                        {t('webVideoEditor.clip.nothingSelected')}
                      </Text>
                    )}
                  </Tabs.Panel>
                  <Tabs.Panel value="look">
                    <LookPanel {...panelProps} presets={lookPresets} />
                  </Tabs.Panel>
                  <Tabs.Panel value="fx">
                    <EffectsPanel timeline={timeline} dispatch={dispatch} readOnly={readOnly} />
                  </Tabs.Panel>
                  <Tabs.Panel value="audio">
                    <AudioPanel {...panelProps} musicOptions={musicOptions} />
                  </Tabs.Panel>
                  <Tabs.Panel value="captions">
                    <CaptionsPanel
                      {...panelProps}
                      styles={captionStyles}
                      onSeek={seek}
                      extra={captionsExtra}
                    />
                  </Tabs.Panel>
                  <Tabs.Panel value="format">
                    <FormatPanel {...panelProps} />
                  </Tabs.Panel>
                  <Tabs.Panel value="overlays">
                    <OverlaysPanel
                      {...panelProps}
                      selectedIndex={
                        selection?.track === 'overlays' ? selection.index : null
                      }
                      onSelect={(index) =>
                        setSelection({ track: 'overlays', index })
                      }
                    />
                  </Tabs.Panel>
                </Box>
              </ScrollArea.Autosize>
            </Tabs>
          </Paper>
        </Grid.Col>
      </Grid>

      <Box style={{ minHeight: timelineHeight }}>
        <TimelineView
          timeline={shown}
          pxPerMs={pxPerMs}
          playheadMs={playheadMs}
          selection={selection}
          snap={snap}
          readOnly={readOnly}
          mediaResolver={mediaResolver}
          follow={playing}
          onSeek={seek}
          onSelect={select}
          onDrag={setDraft}
          onCommit={dispatch}
          onSelectMusic={selectMusic}
          onZoom={zoom}
          comments={review?.comments}
          activeCommentId={review?.activeCommentId}
          commentDraft={review?.draft}
          onSelectComment={review?.onSelectComment}
          onRangeComment={review?.onRangeComment}
        />
        <Text size="xs" c="dimmed" mt={4}>
          {t('webVideoEditor.shortcuts')} · {t('webVideoPro.shortcuts')}
        </Text>
      </Box>
    </Stack>
  );
}
