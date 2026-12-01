'use client';

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, CloseButton, ColorInput, Group, Image, Loader, Paper, ScrollArea, SegmentedControl, SimpleGrid, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconSearch } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { VastuService, type VastuStoneProduct } from '@/services/vastu.service';
import type { Finish, StoneRef } from '../lib';
import { BUILTIN_STONES, PAINTS, builtinPreview } from './stones';

type Props = {
  /** What is being finished ("Floor stone for", "Walls of", …) and its name. */
  title: string;
  roomName: string;
  current: Finish;
  /** Offer wall paint as well as stone. */
  paint?: boolean;
  onPick: (f: Finish) => void;
  /** "Use everywhere" button and its label; hidden without it. */
  onPickAll?: (f: Finish) => void;
  allLabel?: string;
  /** Extra controls under the title (e.g. floor / walls / outside switch). */
  header?: ReactNode;
  /** Vastu suggestion for this room: a line and colour words that search the catalog. */
  suggest?: { label: string; words: string[] } | null;
  onClose: () => void;
};

const same = (a: Finish, b: Finish) =>
  a.kind === 'paint' ? b.kind === 'paint' && a.color === b.color
    : a.kind === 'builtin' ? b.kind === 'builtin' && a.id === b.id : b.kind === 'product' && a.productId === b.productId;

function Tile({ src, label, on, onClick }: { src: string | null; label: string; on: boolean; onClick: () => void }) {
  return (
    <UnstyledButton onClick={onClick} aria-pressed={on} className={`vastu-stone${on ? ' on' : ''}`}>
      {src ? <Image src={src} alt="" h={70} radius="sm" fit="cover" /> : <div className="vastu-stone-empty" />}
      <Text size="10px" lineClamp={2} mt={2}>{label}</Text>
    </UnstyledButton>
  );
}

function ProductTile({ p, on, onClick }: { p: VastuStoneProduct; on: boolean; onClick: () => void }) {
  const img = useResolvedMediaUrl(p.images?.[0] ?? null, null, null, { previewWidth: 240 });
  return <Tile src={img.url} label={p.name} on={on} onClick={onClick} />;
}

/**
 * A finish for a floor, a room's walls, the outside of the house or the kitchen counters: a marble / granite from
 * the organization's own catalog, a built-in stone, or (walls) a paint colour.
 */
export function StonePicker({ title, roomName, current, paint, onPick, onPickAll, allLabel, header, suggest, onClose }: Props) {
  const { t } = useT();
  const [tab, setTab] = useState<'catalog' | 'builtin' | 'paint'>(paint && current.kind === 'paint' ? 'paint' : 'catalog');
  const [q, setQ] = useState('');
  const [search] = useDebouncedValue(q.trim(), 300);
  const stones = useQuery({
    queryKey: ['vastu', 'stones', search],
    queryFn: () => VastuService.stones({ search: search || undefined }),
    enabled: tab === 'catalog',
    staleTime: 5 * 60_000,
  });
  const [chosen, setChosen] = useState<Finish>(current);
  const choose = (f: Finish) => { setChosen(f); onPick(f); };

  return (
    <Paper className="vastu-3d-picker" shadow="lg" radius="md" p="sm">
      <Stack gap={8} h="100%">
        <Group justify="space-between" wrap="nowrap">
          <div>
            <Text size="xs" c="dimmed">{title}</Text>
            <Text fw={700}>{roomName}</Text>
          </div>
          <CloseButton onClick={onClose} />
        </Group>
        {header}
        <SegmentedControl size="xs" fullWidth value={tab} onChange={v => setTab(v as typeof tab)}
          data={[
            ...(paint ? [{ value: 'paint', label: t('webVastu.ed.finishPaint') }] : []),
            { value: 'catalog', label: t('webVastu.ed.stoneCatalog') }, { value: 'builtin', label: t('webVastu.ed.stoneBuiltin') },
          ]} />
        {tab === 'catalog' && (
          <>
            <TextInput size="xs" leftSection={<IconSearch size={14} />} placeholder={t('webVastu.ed.stoneSearch')} value={q} onChange={e => setQ(e.currentTarget.value)} />
            <Group gap={4}>
              {['Marble', 'Granite', 'Italian', 'Black', 'White'].map(w => <Button key={w} size="compact-xs" variant={q === w ? 'filled' : 'default'} onClick={() => setQ(q === w ? '' : w)}>{w}</Button>)}
            </Group>
            {suggest && (
              <Group gap={4}>
                <Text size="xs" c="teal" fw={600}>{suggest.label}</Text>
                {suggest.words.map(w => <Button key={w} size="compact-xs" color="teal" variant={q === w ? 'filled' : 'light'} onClick={() => setQ(q === w ? '' : w)}>{w}</Button>)}
              </Group>
            )}
          </>
        )}
        <ScrollArea style={{ flex: 1 }} offsetScrollbars>
          {tab === 'paint' ? (
            <Stack gap={8}>
              <SimpleGrid cols={4} spacing={6}>
                {PAINTS.map(c => {
                  const f: Finish = { kind: 'paint', color: c.color, name: c.name };
                  return (
                    <UnstyledButton key={c.color} onClick={() => choose(f)} aria-pressed={same(chosen, f)} className={`vastu-stone${same(chosen, f) ? ' on' : ''}`}>
                      <div className="vastu-swatch" style={{ background: c.color }} />
                      <Text size="10px" lineClamp={1} mt={2}>{c.name}</Text>
                    </UnstyledButton>
                  );
                })}
              </SimpleGrid>
              <ColorInput size="xs" label={t('webVastu.ed.finishOwn')} value={chosen.kind === 'paint' ? chosen.color : ''} format="hex"
                onChangeEnd={v => /^#[0-9a-f]{6}$/i.test(v) && choose({ kind: 'paint', color: v, name: v })} />
            </Stack>
          ) : tab === 'builtin' ? (
            <SimpleGrid cols={3} spacing={6}>
              {BUILTIN_STONES.map(b => {
                const ref: StoneRef = { kind: 'builtin', id: b.id, name: b.name };
                return <Tile key={b.id} src={builtinPreview(b.id)} label={b.name} on={same(chosen, ref)} onClick={() => choose(ref)} />;
              })}
            </SimpleGrid>
          ) : stones.isLoading ? <Group justify="center" p="md"><Loader size="sm" /></Group> : (
            <>
              {!stones.data?.items.length && <Text size="xs" c="dimmed">{t('webVastu.ed.stoneNone')}</Text>}
              <SimpleGrid cols={3} spacing={6}>
                {(stones.data?.items ?? []).filter(p => p.images?.length).map(p => {
                  const ref: StoneRef = { kind: 'product', productId: p.id, name: p.name, image: p.images[0] };
                  return <ProductTile key={p.id} p={p} on={same(chosen, ref)} onClick={() => choose(ref)} />;
                })}
              </SimpleGrid>
            </>
          )}
        </ScrollArea>
        {onPickAll && <Button size="xs" variant="light" onClick={() => onPickAll(chosen)}>{allLabel ?? t('webVastu.ed.stoneAll')}</Button>}
      </Stack>
    </Paper>
  );
}
