'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Box, Button, Group, Modal, Pagination, Select, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconCheck, IconSparkles } from '@tabler/icons-react';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { CaptionPreview } from './CaptionPreview';
import { DEMO_KEYWORDS, DEMO_WORDS } from './demo-data';
import {
  CAPTION_STYLE_IDS,
  FAMILY_IDS,
  LOOK_IDS,
  parseStyleId,
  presetIdFor,
  type Aspect,
  type CaptionTimelineInput,
  type TimelineWord,
} from './core';

const PAGE_SIZE = 12;

/** "Word pop · Sunset" (the classic look shows the family name alone). */
export function captionStyleName(t: AppT, id: string): string {
  const p = parseStyleId(presetIdFor(id));
  if (!p) return id;
  const family = t(`captionStyles.family.${p.family}` as AppKey);
  return p.look === 'classic' ? family : `${family} · ${t(`captionStyles.look.${p.look}` as AppKey)}`;
}

/** A short looping sample (the video's own first words when given) for one card. */
function sampleTimeline(styleId: string, aspect: Aspect, words?: TimelineWord[]): CaptionTimelineInput {
  const src = (words && words.length >= 4 ? words : DEMO_WORDS).slice(0, 9);
  const t0 = src[0].startMs - 150;
  const shifted = src.map((w) => ({ text: w.text, startMs: w.startMs - t0, endMs: w.endMs - t0 }));
  return {
    version: 1,
    aspect,
    fps: 30,
    durationMs: shifted[shifted.length - 1].endMs + 500,
    captions: { styleId, words: shifted, keywords: words ? [] : [...DEMO_KEYWORDS], options: { polish: { punchIn: false } } },
  };
}

/** One card: plays its own live preview while it is on screen. */
function StyleCard({
  id,
  selected,
  aspect,
  words,
  onPick,
}: {
  id: string;
  selected: boolean;
  aspect: Aspect;
  words?: TimelineWord[];
  onPick: (id: string) => void;
}) {
  const { t } = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '120px' });
    io.observe(node);
    // Inside the opening modal the first observer report can say "not visible" for cards that are
    // on screen once the open animation settles, and no second report comes: check again then.
    const inView = () => {
      const r = node.getBoundingClientRect();
      if (r.height > 0 && r.top < window.innerHeight + 120 && r.bottom > -120) setVisible(true);
    };
    const timers = [250, 700].map((ms) => window.setTimeout(inView, ms));
    return () => {
      io.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, []);
  const timeline = useMemo(() => sampleTimeline(id, aspect, words), [id, aspect, words]);

  return (
    <UnstyledButton
      ref={ref}
      onClick={() => onPick(id)}
      aria-pressed={selected}
      style={{
        borderRadius: 'var(--mantine-radius-md)',
        border: `2px solid ${selected ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
        padding: 6,
        background: 'var(--mantine-color-body)',
      }}
    >
      <Box style={{ minHeight: 200 }}>
        {visible ? <CaptionPreview timeline={timeline} autoPlay controls={false} maxHeight={200} /> : null}
      </Box>
      <Group gap={6} mt={6} wrap="nowrap" justify="space-between">
        <Text size="xs" fw={600} lineClamp={1}>
          {captionStyleName(t, id)}
        </Text>
        {selected ? <IconCheck size={16} color="var(--mantine-primary-color-filled)" /> : null}
      </Group>
    </UnstyledButton>
  );
}

/** The catalog: filter by animation and colours, every card animates its own sample. */
export function CaptionStylePicker({
  value,
  onChange,
  aspect = '9:16',
  words,
}: {
  value: string;
  onChange: (id: string) => void;
  aspect?: Aspect;
  words?: TimelineWord[];
}) {
  const { t } = useT();
  const [family, setFamily] = useState<string>('all');
  const [look, setLook] = useState<string>('all');
  const [page, setPage] = useState(1);
  const ids = useMemo(
    () =>
      CAPTION_STYLE_IDS.filter((id) => {
        const p = parseStyleId(id);
        return !!p && (family === 'all' || p.family === family) && (look === 'all' || p.look === look);
      }),
    [family, look],
  );
  const pages = Math.max(1, Math.ceil(ids.length / PAGE_SIZE));
  const shown = ids.slice((Math.min(page, pages) - 1) * PAGE_SIZE, Math.min(page, pages) * PAGE_SIZE);

  return (
    <Stack gap="sm">
      <Group gap="sm" align="flex-end" wrap="wrap">
        <Select
          label={t('captionStyles.animation')}
          value={family}
          allowDeselect={false}
          onChange={(v) => {
            setFamily(v ?? 'all');
            setPage(1);
          }}
          data={[{ value: 'all', label: t('captionStyles.all') }, ...FAMILY_IDS.map((f) => ({ value: f, label: t(`captionStyles.family.${f}` as AppKey) }))]}
          w={200}
        />
        <Select
          label={t('captionStyles.colors')}
          value={look}
          allowDeselect={false}
          onChange={(v) => {
            setLook(v ?? 'all');
            setPage(1);
          }}
          data={[{ value: 'all', label: t('captionStyles.all') }, ...LOOK_IDS.map((l) => ({ value: l, label: t(`captionStyles.look.${l}` as AppKey) }))]}
          w={180}
        />
        <Badge variant="light" size="lg" tt="none">
          {t('captionStyles.count', { count: ids.length })}
        </Badge>
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing="sm">
        {shown.map((id) => (
          <StyleCard key={id} id={id} selected={id === value} aspect={aspect} words={words} onPick={onChange} />
        ))}
      </SimpleGrid>
      {pages > 1 ? (
        <Group justify="center">
          <Pagination total={pages} value={Math.min(page, pages)} onChange={setPage} size="sm" />
        </Group>
      ) : null}
    </Stack>
  );
}

/** Field: the current style as a live card + "Browse all styles" (opens the catalog). */
export function CaptionStyleField({
  value,
  onChange,
  disabled,
  aspect = '9:16',
  words,
  label,
  description,
}: {
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  aspect?: Aspect;
  words?: TimelineWord[];
  label?: string;
  description?: string;
}) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 48em)');
  const [open, setOpen] = useState(false);
  const current = presetIdFor(value);
  const timeline = useMemo(() => sampleTimeline(current, aspect, words), [current, aspect, words]);

  return (
    <Stack gap={6}>
      {label ? (
        <Text size="sm" fw={500}>
          {label}
        </Text>
      ) : null}
      {description ? (
        <Text size="xs" c="dimmed">
          {description}
        </Text>
      ) : null}
      <Group gap="sm" align="center" wrap="nowrap">
        <Box w={120}>
          <CaptionPreview timeline={timeline} autoPlay controls={false} maxHeight={200} />
        </Box>
        <Stack gap={6}>
          <Text size="sm" fw={600}>
            {captionStyleName(t, current)}
          </Text>
          <Button size="xs" variant="light" leftSection={<IconSparkles size={14} />} disabled={disabled} onClick={() => setOpen(true)}>
            {t('captionStyles.browse', { count: CAPTION_STYLE_IDS.length })}
          </Button>
        </Stack>
      </Group>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('captionStyles.title')} size={phone ? '100%' : 1000} fullScreen={!!phone}>
        <CaptionStylePicker
          value={current}
          aspect={aspect}
          words={words}
          onChange={(id) => {
            onChange(id);
            setOpen(false);
          }}
        />
      </Modal>
    </Stack>
  );
}
