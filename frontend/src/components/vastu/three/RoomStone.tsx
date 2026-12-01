'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Box, Button, FileButton, Group, Image, Loader, Modal, ScrollArea, SegmentedControl, SimpleGrid, Slider, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconDownload, IconPhoto, IconSearch, IconWand } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { VastuService, type VastuStoneProduct } from '@/services/vastu.service';
import { base64Of, thumbnailOf } from '../editor/plan-file';
import { BUILTIN_STONES, builtinPreview, stoneLook } from './stones';
import type { StoneRef } from '../lib';

function ProductTile({ p, on, onClick }: { p: VastuStoneProduct; on: boolean; onClick: () => void }) {
  const img = useResolvedMediaUrl(p.images?.[0] ?? null, null, null, { previewWidth: 240 });
  return (
    <UnstyledButton onClick={onClick} className={`vastu-stone${on ? ' on' : ''}`} aria-pressed={on}>
      {img.url ? <Image src={img.url} alt="" h={64} radius="sm" fit="cover" /> : <div className="vastu-stone-empty" />}
      <Text size="10px" lineClamp={2} mt={2}>{p.name}</Text>
    </UnstyledButton>
  );
}

/**
 * "See this stone in my room": the customer's own room photo, a surface (floor / wall / counter) and a catalog
 * stone → the image model lays that stone in the photo; before / after slider to compare, download to send.
 */
export function RoomStone() {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [room, setRoom] = useState<string | null>(null);
  const [surface, setSurface] = useState<'floor' | 'wall' | 'counter'>('floor');
  const [stone, setStone] = useState<StoneRef | null>(null);
  const [q, setQ] = useState('');
  const [search] = useDebouncedValue(q.trim(), 300);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [after, setAfter] = useState<string | null>(null);
  const [split, setSplit] = useState(50);
  const stones = useQuery({ queryKey: ['vastu', 'stones', search], queryFn: () => VastuService.stones({ search: search || undefined }), enabled: open, staleTime: 5 * 60_000 });

  const pickPhoto = async (f: File | null) => {
    if (!f) return;
    const url = URL.createObjectURL(f);
    setRoom(await thumbnailOf(url, 1600).finally(() => URL.revokeObjectURL(url)));
    setAfter(null);
  };
  const make = async () => {
    if (!room || !stone) return;
    setBusy(true); setError(''); setAfter(null);
    try {
      // The seamless texture of the stone: AI-made for catalog stones, painted for built-in ones.
      const swatch = stone.kind === 'product'
        ? await VastuService.texture(stone.productId).then(x => `data:${x.mime};base64,${x.data}`)
        : stone.kind === 'builtin' ? builtinPreview(stone.id) : null;
      if (!swatch) return;
      const res = await VastuService.roomStone({
        imageBase64: base64Of(room), swatchBase64: base64Of(swatch), stoneName: stone.name, surface,
        finish: stoneLook(stone).polished ? 'polished' : 'matt',
      });
      setAfter(`data:${res.mime};base64,${res.data}`);
      setSplit(50);
    } catch (e) {
      setError((e as Error).message || t('webVastu.ed.aiFailed'));
    } finally {
      setBusy(false);
    }
  };
  const download = () => { if (!after) return; const a = document.createElement('a'); a.href = after; a.download = 'my-room-stone.jpg'; a.click(); };
  const same = (s: StoneRef) => !!stone && (s.kind === 'product' ? stone.kind === 'product' && stone.productId === s.productId : stone.kind === 'builtin' && s.kind === 'builtin' && stone.id === s.id);

  return (
    <>
      <Button size="xs" variant="default" leftSection={<IconPhoto size={14} />} onClick={() => setOpen(true)}>{t('webVastu.ed.roomStoneBtn')}</Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webVastu.ed.roomStoneTitle')} size="xl" centered>
        <Group align="flex-start" wrap="wrap" gap="md">
          <Stack gap={8} style={{ flex: '1 1 260px', maxWidth: '100%' }}>
            <FileButton onChange={f => void pickPhoto(f)} accept="image/*">
              {props => <Button {...props} variant={room ? 'default' : 'filled'} leftSection={<IconPhoto size={14} />}>{room ? t('webVastu.ed.roomStoneChange') : t('webVastu.ed.roomStoneUpload')}</Button>}
            </FileButton>
            <SegmentedControl size="xs" fullWidth value={surface} onChange={v => setSurface(v as typeof surface)}
              data={[{ value: 'floor', label: t('webVastu.ed.pickFloor') }, { value: 'wall', label: t('webVastu.ed.pickWalls') }, { value: 'counter', label: t('webVastu.ed.roomStoneCounter') }]} />
            <TextInput size="xs" leftSection={<IconSearch size={14} />} placeholder={t('webVastu.ed.stoneSearch')} value={q} onChange={e => setQ(e.currentTarget.value)} />
            <ScrollArea h={300} offsetScrollbars>
              {stones.isLoading ? <Group justify="center" p="md"><Loader size="sm" /></Group> : (
                <SimpleGrid cols={3} spacing={6}>
                  {(stones.data?.items ?? []).filter(p => p.images?.length).map(p => {
                    const ref: StoneRef = { kind: 'product', productId: p.id, name: p.name, image: p.images[0] };
                    return <ProductTile key={p.id} p={p} on={same(ref)} onClick={() => setStone(ref)} />;
                  })}
                  {BUILTIN_STONES.map(b => {
                    const ref: StoneRef = { kind: 'builtin', id: b.id, name: b.name };
                    return (
                      <UnstyledButton key={b.id} onClick={() => setStone(ref)} className={`vastu-stone${same(ref) ? ' on' : ''}`}>
                        <Image src={builtinPreview(b.id)} alt="" h={64} radius="sm" fit="cover" />
                        <Text size="10px" lineClamp={2} mt={2}>{b.name}</Text>
                      </UnstyledButton>
                    );
                  })}
                </SimpleGrid>
              )}
            </ScrollArea>
            <Button leftSection={<IconWand size={14} />} disabled={!room || !stone} loading={busy} onClick={() => void make()}>{t('webVastu.ed.roomStoneMake')}</Button>
            {error && <Text size="xs" c="red">{error}</Text>}
          </Stack>
          <Stack gap={8} style={{ flex: '1 1 300px', minWidth: 0 }}>
            {!room && <Text size="sm" c="dimmed">{t('webVastu.ed.roomStoneHelp')}</Text>}
            {room && (
              <Box className="vastu-ba">
                <Image src={room} alt="" radius="md" />
                {after && <Image src={after} alt="" radius="md" className="vastu-ba-after" style={{ clipPath: `inset(0 0 0 ${split}%)` }} />}
                {busy && <div className="vastu-ba-busy"><Loader /></div>}
              </Box>
            )}
            {after && (
              <>
                <Slider value={split} onChange={setSplit} label={v => (v < 50 ? t('webVastu.ed.roomStoneAfter') : t('webVastu.ed.roomStoneBefore'))} />
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">{t('webVastu.ed.roomStoneSlide')}</Text>
                  <Button size="xs" leftSection={<IconDownload size={14} />} onClick={download}>{t('webVastu.ed.renderDownload')}</Button>
                </Group>
              </>
            )}
          </Stack>
        </Group>
      </Modal>
    </>
  );
}
