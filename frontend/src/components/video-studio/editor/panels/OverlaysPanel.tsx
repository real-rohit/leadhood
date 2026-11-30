'use client';

/** Overlays: the list, add buttons (logo, lower third, call to action, text) and the editor for one. */
import React, { useState } from 'react';
import {
  Button,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { IconPhoto, IconPlus, IconTrash } from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import {
  OVERLAY_KINDS,
  timelineDurationMs,
  type Overlay,
  type OverlayKind,
  type Timeline,
} from '../timeline.types';
import { formatMs } from '../timeline.utils';
import { OVERLAY_LABEL, POSITION_LABEL, label } from '../labels';
import { SecondsInput, Section, type PanelProps } from './shared';
import { ShapeFields, StickerFields } from '../pro/OverlayFields';

const CORNERS = [
  'top_left',
  'top_right',
  'bottom_left',
  'bottom_right',
] as const;
const LINES = ['top', 'center', 'bottom'] as const;

/** Starting text for new overlays. English on purpose: it becomes timeline data (CLAUDE.md: no Hinglish in data). */
const SAMPLE = {
  title: 'Your name',
  subtitle: 'Your business',
  cta: 'Message us on WhatsApp',
  text: 'Your text here',
} as const;

/** A new overlay of `kind` at the playhead with simple starting text. */
/** Long enough for every card's entrance animation (pop, fade, slide). */
const ENTER_MS = 500;

export function newOverlay(
  kind: OverlayKind,
  t: Timeline,
  atMs: number,
): Overlay {
  const total = Math.max(timelineDurationMs(t), 3000);
  if (kind === 'logo')
    return {
      kind,
      atMs: 0,
      durMs: total,
      props: { mediaKey: '', position: 'top_right' },
    };
  const dur = kind === 'cta' ? 3000 : 2500;
  // Start half a second before the playhead, so the new card has finished its pop / fade-in and
  // shows right away in the paused preview (at its first frame it is still invisible).
  const at = Math.max(0, Math.min(atMs - ENTER_MS, total - dur));
  if (kind === 'sticker')
    return {
      kind,
      atMs: at,
      durMs: dur,
      props: { emoji: '🔥', x: 0.75, y: 0.22, size: 0.22, animation: 'pop' },
    };
  if (kind === 'shape')
    return {
      kind,
      atMs: at,
      durMs: dur,
      props: { shape: 'arrow', x: 0.15, y: 0.4, w: 0.35, h: 0.08, opacity: 1 },
    };
  if (kind === 'lower_third')
    return {
      kind,
      atMs: at,
      durMs: dur,
      props: { title: SAMPLE.title, subtitle: SAMPLE.subtitle },
    };
  if (kind === 'cta')
    return {
      kind,
      atMs: at,
      durMs: dur,
      props: { text: SAMPLE.cta, subtext: '' },
    };
  return {
    kind,
    atMs: at,
    durMs: dur,
    props: { text: SAMPLE.text, position: 'top' },
  };
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function OverlayEditor({
  index,
  overlay: o,
  dispatch,
  actions,
  mediaResolver,
  readOnly,
}: PanelProps & { index: number; overlay: Overlay }) {
  const { t } = useT();
  const [picking, setPicking] = useState(false);
  const setProps = (props: Record<string, unknown>) =>
    dispatch({ type: 'updateOverlay', index, patch: { props } });
  const field = (key: string, title: string) => (
    <TextInput
      key={`${index}:${key}`}
      size="xs"
      label={title}
      disabled={readOnly}
      defaultValue={str(o.props[key])}
      onBlur={(e) =>
        e.currentTarget.value !== str(o.props[key]) &&
        setProps({ [key]: e.currentTarget.value })
      }
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
  const logo =
    o.kind === 'logo' && str(o.props.mediaKey)
      ? mediaResolver({ kind: 'overlay', key: str(o.props.mediaKey) })
      : null;

  return (
    <Stack gap="sm">
      <Text fw={600} size="sm">
        {label(t, OVERLAY_LABEL, o.kind)}
      </Text>
      {o.kind === 'logo' && (
        <>
          <Group gap="sm">
            {logo?.url ? (
              <img
                src={logo.thumbUrl ?? logo.url}
                alt=""
                style={{
                  width: 48,
                  height: 48,
                  objectFit: 'contain',
                  borderRadius: 6,
                  background: cssVar.bg.subtle,
                }}
              />
            ) : (
              <Text size="xs" c="dimmed">
                {t('webVideoEditor.overlays.noLogo')}
              </Text>
            )}
            {actions.pickLogo && (
              <Button
                size="xs"
                variant="light"
                leftSection={<IconPhoto size={14} />}
                loading={picking}
                disabled={readOnly}
                onClick={async () => {
                  setPicking(true);
                  try {
                    const key = await actions.pickLogo!();
                    if (key) setProps({ mediaKey: key });
                  } finally {
                    setPicking(false);
                  }
                }}
              >
                {t('webVideoEditor.overlays.chooseLogo')}
              </Button>
            )}
          </Group>
          <Select
            size="xs"
            label={t('webVideoEditor.overlays.position')}
            disabled={readOnly}
            allowDeselect={false}
            value={str(o.props.position) || 'top_right'}
            onChange={(v) => v && setProps({ position: v })}
            data={CORNERS.map((p) => ({
              value: p,
              label: label(t, POSITION_LABEL, p),
            }))}
          />
        </>
      )}
      {o.kind === 'lower_third' && (
        <>
          {field('title', t('webVideoEditor.overlays.title'))}
          {field('subtitle', t('webVideoEditor.overlays.subtitle'))}
        </>
      )}
      {o.kind === 'cta' && (
        <>
          {field('text', t('webVideoEditor.overlays.ctaText'))}
          {field('subtext', t('webVideoEditor.overlays.ctaSubtext'))}
        </>
      )}
      {o.kind === 'sticker' && (
        <StickerFields props={o.props} setProps={setProps} actions={actions} readOnly={readOnly} />
      )}
      {o.kind === 'shape' && (
        <ShapeFields props={o.props} setProps={setProps} readOnly={readOnly} />
      )}
      {o.kind === 'text' && (
        <>
          {field('text', t('webVideoEditor.overlays.text'))}
          <Select
            size="xs"
            label={t('webVideoEditor.overlays.position')}
            disabled={readOnly}
            allowDeselect={false}
            value={str(o.props.position) || 'top'}
            onChange={(v) => v && setProps({ position: v })}
            data={LINES.map((p) => ({
              value: p,
              label: label(t, POSITION_LABEL, p),
            }))}
          />
        </>
      )}
      <Group grow>
        <SecondsInput
          label={t('webVideoEditor.clip.startsAt')}
          valueMs={o.atMs}
          disabled={readOnly}
          onChangeMs={(ms) =>
            dispatch({ type: 'updateOverlay', index, patch: { atMs: ms } })
          }
        />
        <SecondsInput
          label={t('webVideoEditor.clip.length')}
          valueMs={o.durMs}
          minMs={200}
          disabled={readOnly}
          onChangeMs={(ms) =>
            dispatch({ type: 'updateOverlay', index, patch: { durMs: ms } })
          }
        />
      </Group>
      <Button
        size="xs"
        color="danger"
        variant="subtle"
        leftSection={<IconTrash size={14} />}
        disabled={readOnly}
        onClick={() =>
          dispatch({ type: 'delete', ref: { track: 'overlays', index } })
        }
      >
        {t('webVideoEditor.action.delete')}
      </Button>
    </Stack>
  );
}

export function OverlaysPanel(
  props: PanelProps & {
    selectedIndex: number | null;
    onSelect: (index: number) => void;
  },
) {
  const { timeline, dispatch, playheadMs, readOnly, selectedIndex, onSelect } =
    props;
  const { t } = useT();
  const selected =
    selectedIndex !== null ? timeline.overlays[selectedIndex] : undefined;

  return (
    <Stack gap="md">
      <Section
        title={t('webVideoEditor.overlays.add')}
        hint={t('webVideoEditor.overlays.addHint')}
      >
        <Group gap={6}>
          {OVERLAY_KINDS.map((k) => (
            <Button
              key={k}
              size="xs"
              variant="light"
              leftSection={<IconPlus size={12} />}
              disabled={readOnly}
              onClick={() => {
                dispatch({
                  type: 'addOverlay',
                  overlay: newOverlay(k, timeline, playheadMs),
                });
                onSelect(timeline.overlays.length);
              }}
            >
              {label(t, OVERLAY_LABEL, k)}
            </Button>
          ))}
        </Group>
      </Section>

      {timeline.overlays.length > 0 && (
        <Stack gap={4}>
          {timeline.overlays.map((o, i) => (
            <UnstyledButton
              key={i}
              onClick={() => onSelect(i)}
              style={{
                padding: '6px 8px',
                borderRadius: 6,
                border: `1px solid ${i === selectedIndex ? cssVar.border.focus : cssVar.border.default}`,
                background:
                  i === selectedIndex ? cssVar.bg.selected : undefined,
              }}
            >
              <Group justify="space-between" wrap="nowrap">
                <Text size="xs" fw={600} truncate>
                  {label(t, OVERLAY_LABEL, o.kind)}
                  {str(o.props.title || o.props.text)
                    ? ` · ${str(o.props.title || o.props.text)}`
                    : ''}
                </Text>
                <Text size="xs" c="dimmed" ff="monospace">
                  {formatMs(o.atMs)}
                </Text>
              </Group>
            </UnstyledButton>
          ))}
        </Stack>
      )}

      {selected && selectedIndex !== null && (
        <OverlayEditor
          key={selectedIndex}
          {...props}
          index={selectedIndex}
          overlay={selected}
        />
      )}
    </Stack>
  );
}
