'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ActionIcon, Button, CloseButton, ColorInput, Group, Image, NumberInput, Paper, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Switch, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconArrowBackUp } from '@tabler/icons-react';
import * as THREE from 'three';
import { useT } from '@/i18n/app';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import {
  BATH_DEFAULT, CEILING_FEATURES, CEILING_KINDS, CEILING_SUGGEST, HANDLES, KITCHEN_DEFAULT, KITCHEN_LAYOUTS, SHUTTERS, STRIP_COLOURS, TILE_SIZES_BATH, WALLPAPERS, WALL_KINDS, WOODS,
  type BathDesign, type CeilingChoice, type FloorLaying, type HouseDesign, type House3D, type KitchenDesign, type RoomDesign, type RoomSide, type RoomType, type StoneRef, type VastuState, type WallDesign,
} from '../lib';
import { LayingControls } from './Laying';
import { StonePicker } from './StonePicker';
import { DEFAULT_STONE, PAINTS, WALL_INSIDE, builtinPreview } from './stones';
import { FITTING_COL, SHUTTER_COL, WOOD_COL, wallpaperPreview, type RoomPick } from './RoomDesign3D';

type Patch = (p: Partial<VastuState> | ((s: VastuState) => Partial<VastuState> | null)) => void;
type Props = {
  model: House3D;
  storey: number;
  design: HouseDesign;
  patch: Patch;
  /** What is being designed (a tap in 3D sets it too). */
  pick: RoomPick | null;
  onPick: (p: RoomPick) => void;
  onClose: () => void;
};
type Tab = 'floor' | 'walls' | 'ceiling' | 'room';
type Target = 'floor' | 'skirting' | 'border' | 'wall' | 'dado' | 'vanityTop' | 'bathTile' | 'counter' | 'splash';
const SIDES: RoomSide[] = ['top', 'right', 'bottom', 'left'];
const EMPTY: HouseDesign = { floorStone: {}, defaultStone: null };
const hex = (c: number) => `#${new THREE.Color(c).getHexString()}`;
const CEIL_PAINTS = PAINTS.slice(0, 8);

/** The parts of the design Room Design changes (kept for undo). */
type Snap = Pick<HouseDesign, 'rooms' | 'ceiling' | 'floorStone' | 'floorLaying'>;
const snap = (d: HouseDesign): Snap => ({ rooms: d.rooms, ceiling: d.ceiling, floorStone: d.floorStone, floorLaying: d.floorLaying });

function StoneThumb({ value }: { value: StoneRef }) {
  const img = useResolvedMediaUrl(value.kind === 'product' ? value.image ?? null : null, null, null, { previewWidth: 120 });
  const src = value.kind === 'builtin' ? builtinPreview(value.id) : img.url;
  return src ? <Image src={src} alt="" w={36} h={36} radius="sm" fit="cover" /> : <div className="vastu-rd-thumb" />;
}

/** A stone in use with a button to change it. */
function StoneRow({ label, value, onChange }: { label: string; value: StoneRef; onChange: () => void }) {
  const { t } = useT();
  return (
    <UnstyledButton onClick={onChange} className="vastu-rd-row">
      <Group gap={8} wrap="nowrap">
        <StoneThumb value={value} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <Text size="10px" c="dimmed">{label}</Text>
          <Text size="xs" fw={600} truncate>{value.name}</Text>
        </div>
        <Text size="xs" c="orange">{t('webVastu.rd.change')}</Text>
      </Group>
    </UnstyledButton>
  );
}

/** Colour swatches (paints, shutters, woods…). */
function Swatches({ items, value, onPick, cols = 6 }: { items: { key: string; color: string; label: string; img?: string }[]; value: string | undefined; onPick: (k: string) => void; cols?: number }) {
  return (
    <SimpleGrid cols={cols} spacing={4}>
      {items.map(s => (
        <Tooltip key={s.key} label={s.label} openDelay={300}>
          <UnstyledButton onClick={() => onPick(s.key)} aria-pressed={value === s.key} aria-label={s.label} className={`vastu-stone${value === s.key ? ' on' : ''}`}>
            <div className="vastu-rd-swatch" style={s.img ? { backgroundImage: `url(${s.img})` } : { background: s.color }} />
          </UnstyledButton>
        </Tooltip>
      ))}
    </SimpleGrid>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <Stack gap={4}><Text size="xs" fw={600}>{label}</Text>{children}</Stack>
);

/**
 * Room Design: pick a room (or tap its floor, a wall or the ceiling in 3D) and design every surface — floor stone,
 * laying, border and skirting; each wall's finish, feature and dado; the ceiling's design, paint and lights; the
 * bathroom or the modular kitchen. Changes show live in 3D; undo steps back; "apply to all" copies the room's
 * design to every room of its type. A bottom sheet on phones.
 */
export function RoomDesignPanel({ model, storey, design, patch, pick, onPick, onClose }: Props) {
  const { t } = useT();
  const rooms = useMemo(() => model.storeys[storey].slabs.filter(sl => sl.roomId && !sl.outside && sl.type !== 'open'), [model, storey]);
  const roomId = pick && rooms.some(r => r.roomId === pick.roomId) ? pick.roomId : rooms[0]?.roomId ?? null;
  const slab = rooms.find(r => r.roomId === roomId) ?? null;
  const part = pick && pick.roomId === roomId ? pick.part : 'floor';
  // The Bath / Kitchen tab stays while the same surface is picked (a tap in 3D or another room leaves it).
  const [roomTab, setRoomTab] = useState<string | null>(null);
  const pickKey = `${roomId}:${part}`, special = slab?.type === 'toilet' || slab?.type === 'kitchen';
  const tab: Tab = roomTab === pickKey && special ? 'room' : part === 'floor' ? 'floor' : part === 'ceiling' ? 'ceiling' : 'walls';
  const side: RoomSide | 'all' = SIDES.includes(part as RoomSide) ? (part as RoomSide) : 'top';
  const [allSides, setAllSides] = useState(false);
  const [chooser, setChooser] = useState<Target | null>(null);
  const [history, setHistory] = useState<Snap[]>([]);
  if (!roomId || !slab) return null;
  const type = slab.type as RoomType, rd: RoomDesign = design.rooms?.[roomId] ?? {};
  const wet = type === 'toilet', cook = type === 'kitchen';

  /** One change to the design, remembered for undo. */
  const change = (fn: (d: HouseDesign) => HouseDesign) => {
    setHistory(h => [...h.slice(-29), snap(design)]);
    patch(cur => ({ design: fn(cur.design ?? EMPTY) }));
  };
  const undo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory(h => h.slice(0, -1));
    patch(cur => ({ design: { ...(cur.design ?? EMPTY), ...last } }));
  };
  const setRoom = (fn: (r: RoomDesign) => RoomDesign) => change(d => ({ ...d, rooms: { ...(d.rooms ?? {}), [roomId]: fn(d.rooms?.[roomId] ?? {}) } }));
  const ceil: CeilingChoice = design.ceiling?.[roomId] ?? { kind: CEILING_SUGGEST[type] ?? 'none' };
  const setCeil = (c: Partial<CeilingChoice>) => change(d => ({ ...d, ceiling: { ...(d.ceiling ?? {}), [roomId]: { ...ceil, ...c } } }));
  const floor = design.floorStone[roomId] || design.defaultStone || DEFAULT_STONE;
  const wall: WallDesign = rd.walls?.[side as RoomSide] ?? { kind: 'paint', color: design.wallFinish?.[roomId]?.kind === 'paint' ? (design.wallFinish[roomId] as { color: string }).color : WALL_INSIDE };
  const setWall = (w: Partial<WallDesign>) => setRoom(r => {
    const next = { ...wall, ...w }, walls = { ...(r.walls ?? {}) };
    for (const s of allSides ? SIDES : [side as RoomSide]) walls[s] = { ...(walls[s] ?? wall), ...w, kind: next.kind };
    return { ...r, walls };
  });
  const bath: BathDesign = rd.bath ?? BATH_DEFAULT;
  const setBath = (b: Partial<BathDesign>) => setRoom(r => ({ ...r, bath: { ...(r.bath ?? BATH_DEFAULT), ...b } }));
  const kit: KitchenDesign = rd.kitchen ?? KITCHEN_DEFAULT;
  const setKit = (k: Partial<KitchenDesign>) => setRoom(r => ({ ...r, kitchen: { ...(r.kitchen ?? KITCHEN_DEFAULT), ...k } }));
  const applyAll = () => {
    const same = model.storeys.flatMap(st => st.slabs).filter(sl => sl.roomId && sl.type === type && sl.roomId !== roomId).map(sl => sl.roomId!);
    change(d => {
      const out = { ...d, rooms: { ...(d.rooms ?? {}) }, ceiling: { ...(d.ceiling ?? {}) }, floorStone: { ...d.floorStone }, floorLaying: { ...(d.floorLaying ?? {}) } };
      for (const id of same) {
        if (d.rooms?.[roomId]) out.rooms[id] = d.rooms[roomId]; else delete out.rooms[id];
        if (d.ceiling?.[roomId]) out.ceiling[id] = d.ceiling[roomId];
        if (d.floorStone[roomId]) out.floorStone[id] = d.floorStone[roomId];
        if (d.floorLaying?.[roomId]) out.floorLaying[id] = d.floorLaying[roomId]; else delete out.floorLaying[id];
      }
      return out;
    });
  };

  // The stone chooser replaces the panel until a stone is picked or it is closed.
  if (chooser) {
    const current: StoneRef = chooser === 'floor' ? floor
      : chooser === 'skirting' ? rd.skirting ?? floor
      : chooser === 'border' ? rd.border?.stone ?? floor
      : chooser === 'wall' ? wall.stone ?? floor
      : chooser === 'dado' ? wall.dadoStone ?? floor
      : chooser === 'vanityTop' ? bath.vanityTop ?? DEFAULT_STONE
      : chooser === 'bathTile' ? bath.tile ?? DEFAULT_STONE
      : chooser === 'counter' ? kit.counter ?? design.counterFinish ?? DEFAULT_STONE
      : kit.splashStone ?? DEFAULT_STONE;
    const set = (ref: StoneRef) => {
      if (chooser === 'floor') change(d => ({ ...d, floorStone: { ...d.floorStone, [roomId]: ref } }));
      else if (chooser === 'skirting') setRoom(r => ({ ...r, skirting: ref }));
      else if (chooser === 'border') setRoom(r => ({ ...r, border: { width: 0.1, gap: 0.3, ...(r.border ?? {}), stone: ref } }));
      else if (chooser === 'wall') setWall({ kind: 'stone', stone: ref });
      else if (chooser === 'dado') setWall({ dadoStone: ref, dado: wall.dado || 1.2 });
      else if (chooser === 'vanityTop') setBath({ vanityTop: ref });
      else if (chooser === 'bathTile') setBath({ tile: ref });
      else if (chooser === 'counter') setKit({ counter: ref });
      else setKit({ splash: 'stone', splashStone: ref });
    };
    return (
      <StonePicker key={chooser} title={t(`webVastu.rd.t_${chooser}` as never)} roomName={slab.name} current={current}
        onPick={f => f.kind !== 'paint' && set(f)} onClose={() => setChooser(null)} />
    );
  }

  const go = (p: RoomPick['part']) => { setRoomTab(null); onPick({ roomId, part: p }); };
  const tabs = [
    { value: 'floor', label: t('webVastu.rd.floor') }, { value: 'walls', label: t('webVastu.rd.walls') }, { value: 'ceiling', label: t('webVastu.rd.ceiling') },
    ...(wet ? [{ value: 'room', label: t('webVastu.rd.bath') }] : cook ? [{ value: 'room', label: t('webVastu.rd.kitchen') }] : []),
  ];
  const opt = <K extends string>(keys: readonly K[], prefix: string) => keys.map(k => ({ value: k, label: t(`webVastu.rd.${prefix}_${k}` as never) }));

  return (
    <Paper className="vastu-3d-picker vastu-rd" shadow="lg" radius="md" p="sm">
      <Stack gap={8} h="100%">
        <Group justify="space-between" wrap="nowrap" gap={6}>
          <Select size="xs" style={{ flex: 1 }} allowDeselect={false} aria-label={t('webVastu.rd.room')} value={roomId}
            data={rooms.map(r => ({ value: r.roomId!, label: r.name }))} onChange={v => v && onPick({ roomId: v, part: 'floor' })} />
          <Tooltip label={t('webVastu.rd.undo')}>
            <ActionIcon variant="default" disabled={!history.length} onClick={undo} aria-label={t('webVastu.rd.undo')}><IconArrowBackUp size={16} /></ActionIcon>
          </Tooltip>
          <CloseButton onClick={onClose} aria-label={t('webVastu.rd.close')} />
        </Group>
        <SegmentedControl size="xs" fullWidth value={tab} data={tabs}
          onChange={v => {
            if (v === 'room') setRoomTab(pickKey); else go(v === 'walls' ? (side as RoomSide) : (v as 'floor' | 'ceiling'));
          }} />
        <ScrollArea style={{ flex: 1 }} offsetScrollbars>
          <Stack gap={12}>
            {tab === 'floor' && (
              <>
                <StoneRow label={t('webVastu.rd.floorStone')} value={floor} onChange={() => setChooser('floor')} />
                <LayingControls value={design.floorLaying?.[roomId] ?? null}
                  onChange={(l: FloorLaying | null) => change(d => { const all = { ...(d.floorLaying ?? {}) }; if (l) all[roomId] = l; else delete all[roomId]; return { ...d, floorLaying: all }; })} />
                <Switch size="xs" label={t('webVastu.rd.border')} checked={!!rd.border}
                  onChange={e => { const on = e.currentTarget.checked; setRoom(r => ({ ...r, border: on ? { stone: { kind: 'builtin', id: 'absolute-black', name: 'Absolute black granite' }, width: 0.1, gap: 0.3 } : null })); }} />
                {rd.border && (
                  <>
                    <StoneRow label={t('webVastu.rd.borderStone')} value={rd.border.stone} onChange={() => setChooser('border')} />
                    <Field label={t('webVastu.rd.borderWidth')}>
                      <SegmentedControl size="xs" value={String(rd.border.width)} data={['0.05', '0.1', '0.15', '0.2'].map(v => ({ value: v, label: `${Math.round(Number(v) * 100)} cm` }))}
                        onChange={v => setRoom(r => ({ ...r, border: r.border ? { ...r.border, width: Number(v) } : null }))} />
                    </Field>
                    <Field label={t('webVastu.rd.borderGap')}>
                      <SegmentedControl size="xs" value={String(rd.border.gap)} data={['0', '0.15', '0.3', '0.6'].map(v => ({ value: v, label: `${Math.round(Number(v) * 100)} cm` }))}
                        onChange={v => setRoom(r => ({ ...r, border: r.border ? { ...r.border, gap: Number(v) } : null }))} />
                    </Field>
                  </>
                )}
                {!wet && (
                  <Field label={t('webVastu.rd.skirting')}>
                    <SegmentedControl size="xs" value={rd.skirting === null ? 'none' : rd.skirting ? 'own' : 'floor'}
                      data={[{ value: 'floor', label: t('webVastu.rd.skFloor') }, { value: 'own', label: t('webVastu.rd.skOwn') }, { value: 'none', label: t('webVastu.rd.skNone') }]}
                      onChange={v => (v === 'own' ? setChooser('skirting') : setRoom(r => { const n = { ...r }; if (v === 'none') n.skirting = null; else delete n.skirting; return n; }))} />
                  </Field>
                )}
              </>
            )}

            {tab === 'walls' && (
              <>
                <Field label={t('webVastu.rd.whichWall')}>
                  <SegmentedControl size="xs" value={allSides ? 'all' : side} onChange={v => { if (v === 'all') setAllSides(true); else { setAllSides(false); go(v as RoomSide); } }}
                    data={[...SIDES.map(s => ({ value: s, label: t(`webVastu.rd.side_${s}` as never) })), { value: 'all', label: t('webVastu.rd.sideAll') }]} />
                </Field>
                <Text size="10px" c="dimmed">{t('webVastu.rd.tapWall')}</Text>
                <SegmentedControl size="xs" fullWidth value={wall.kind} data={opt(WALL_KINDS, 'wk')} onChange={v => (v === 'stone' && !wall.stone ? setChooser('wall') : setWall({ kind: v as WallDesign['kind'] }))} />
                {wall.kind === 'paint' && (
                  <>
                    <Swatches items={PAINTS.map(p => ({ key: p.color, color: p.color, label: p.name }))} value={wall.color} onPick={c => setWall({ color: c })} />
                    <ColorInput size="xs" label={t('webVastu.ed.finishOwn')} value={wall.color ?? ''} format="hex" onChangeEnd={v => /^#[0-9a-f]{6}$/i.test(v) && setWall({ color: v })} />
                  </>
                )}
                {wall.kind === 'stone' && <StoneRow label={t('webVastu.rd.cladding')} value={wall.stone ?? floor} onChange={() => setChooser('wall')} />}
                {wall.kind === 'wallpaper' && <Swatches cols={3} items={WALLPAPERS.map(p => ({ key: p, color: '', img: wallpaperPreview(p), label: t(`webVastu.rd.wp_${p}` as never) }))} value={wall.paper ?? 'damask'} onPick={p => setWall({ paper: p as WallDesign['paper'] })} />}
                {(wall.kind === 'wood' || wall.kind === 'fluted') && <Swatches cols={4} items={WOODS.map(w => ({ key: w, color: hex(WOOD_COL[w]), label: t(`webVastu.rd.wood_${w}` as never) }))} value={wall.wood ?? 'walnut'} onPick={w => setWall({ wood: w as WallDesign['wood'] })} />}
                {wall.kind !== 'paint' && <Switch size="xs" label={t('webVastu.rd.feature')} checked={!!wall.feature} onChange={e => setWall({ feature: e.currentTarget.checked })} />}
                {!wet && (
                  <Field label={t('webVastu.rd.dado')}>
                    <SegmentedControl size="xs" value={String(wall.dado ?? 0)} data={[{ value: '0', label: t('webVastu.rd.none') }, { value: '0.9', label: '3 ft' }, { value: '1.2', label: '4 ft' }]}
                      onChange={v => setWall({ dado: Number(v) })} />
                    {!!wall.dado && <StoneRow label={t('webVastu.rd.dadoStone')} value={wall.dadoStone ?? floor} onChange={() => setChooser('dado')} />}
                  </Field>
                )}
              </>
            )}

            {tab === 'ceiling' && (
              <>
                <SimpleGrid cols={2} spacing={4}>
                  {CEILING_KINDS.map(k => (
                    <Button key={k} size="compact-xs" variant={ceil.kind === k ? 'filled' : 'default'} onClick={() => setCeil({ kind: k })}>{t(`webVastu.bt.ceil_${k}` as never)}</Button>
                  ))}
                </SimpleGrid>
                {ceil.kind !== 'none' && (
                  <>
                    <Field label={t('webVastu.rd.ceilPaint')}>
                      <Swatches cols={8} items={CEIL_PAINTS.map(p => ({ key: p.color, color: p.color, label: p.name }))} value={ceil.color} onPick={c => setCeil({ color: c })} />
                    </Field>
                    <NumberInput size="xs" label={t('webVastu.rd.downlights')} min={0} max={24} placeholder={t('webVastu.rd.auto')} value={ceil.lights ?? ''}
                      onChange={v => setCeil({ lights: typeof v === 'number' ? v : undefined })} />
                    <Field label={t('webVastu.rd.centre')}>
                      <SegmentedControl size="xs" value={ceil.feature ?? 'none'} data={opt(CEILING_FEATURES, 'cf')} onChange={v => setCeil({ feature: v as CeilingChoice['feature'] })} />
                    </Field>
                    {!['plain', 'slats', 'stretch'].includes(ceil.kind) && (
                      <Field label={t('webVastu.rd.strip')}>
                        <SegmentedControl size="xs" value={ceil.strip ?? 'warm'} data={opt(STRIP_COLOURS, 'sc')} onChange={v => setCeil({ strip: v as CeilingChoice['strip'] })} />
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {tab === 'room' && wet && (
              <>
                {bath.tile ? (
                  <>
                    <StoneRow label={t('webVastu.rd.wallTile')} value={bath.tile} onChange={() => setChooser('bathTile')} />
                    <Button size="compact-xs" variant="subtle" onClick={() => setBath({ tile: null })}>{t('webVastu.rd.useCeramic')}</Button>
                  </>
                ) : (
                  <Group justify="space-between" gap={6}>
                    <Text size="xs">{t('webVastu.rd.wallTile')}: {t('webVastu.rd.ceramic')}</Text>
                    <Button size="compact-xs" variant="light" onClick={() => setChooser('bathTile')}>{t('webVastu.rd.stoneTile')}</Button>
                  </Group>
                )}
                <Field label={t('webVastu.rd.tileSize')}>
                  <SegmentedControl size="xs" value={bath.size} data={TILE_SIZES_BATH.map(s => ({ value: s, label: s }))} onChange={v => setBath({ size: v as BathDesign['size'] })} />
                </Field>
                <Group grow gap={6}>
                  <SegmentedControl size="xs" value={bath.pattern} data={opt(['stack', 'brick', 'vertical'] as const, 'tp')} onChange={v => setBath({ pattern: v as BathDesign['pattern'] })} />
                  <SegmentedControl size="xs" value={bath.height} data={[{ value: '7ft', label: '7 ft' }, { value: 'full', label: t('webVastu.rd.toCeiling') }]} onChange={v => setBath({ height: v as BathDesign['height'] })} />
                </Group>
                <Field label={t('webVastu.rd.wet')}>
                  <SegmentedControl size="xs" value={bath.wet} data={opt(['glass', 'tub', 'none'] as const, 'wz')} onChange={v => setBath({ wet: v as BathDesign['wet'] })} />
                </Field>
                <Field label={t('webVastu.rd.wc')}>
                  <SegmentedControl size="xs" value={bath.wc} data={opt(['wall', 'floor'] as const, 'wc')} onChange={v => setBath({ wc: v as BathDesign['wc'] })} />
                </Field>
                <Switch size="xs" label={t('webVastu.rd.vanity')} checked={bath.vanity} onChange={e => setBath({ vanity: e.currentTarget.checked })} />
                {bath.vanity && <StoneRow label={t('webVastu.rd.vanityTop')} value={bath.vanityTop ?? DEFAULT_STONE} onChange={() => setChooser('vanityTop')} />}
                <Switch size="xs" label={t('webVastu.rd.mirror')} checked={bath.mirror} onChange={e => setBath({ mirror: e.currentTarget.checked })} />
                <Switch size="xs" label={t('webVastu.rd.niche')} checked={bath.niche} onChange={e => setBath({ niche: e.currentTarget.checked })} />
                <Field label={t('webVastu.rd.fittings')}>
                  <Swatches cols={6} items={(['chrome', 'black', 'gold'] as const).map(f => ({ key: f, color: hex(FITTING_COL[f]), label: t(`webVastu.rd.fit_${f}` as never) }))} value={bath.fittings} onPick={f => setBath({ fittings: f as BathDesign['fittings'] })} />
                </Field>
              </>
            )}

            {tab === 'room' && cook && (
              <>
                <Field label={t('webVastu.rd.layout')}>
                  <SegmentedControl size="xs" value={kit.layout} data={opt(KITCHEN_LAYOUTS, 'kl')} onChange={v => setKit({ layout: v as KitchenDesign['layout'] })} />
                </Field>
                <Text size="10px" c="dimmed">{t('webVastu.rd.layoutHelp')}</Text>
                <Field label={t('webVastu.rd.shutter')}>
                  <Swatches items={SHUTTERS.map(s => ({ key: s, color: hex(SHUTTER_COL[s]), label: t(`webVastu.rd.sh_${s}` as never) }))} value={kit.shutter} onPick={s => setKit({ shutter: s as KitchenDesign['shutter'] })} />
                </Field>
                <Field label={t('webVastu.rd.handle')}>
                  <SegmentedControl size="xs" value={kit.handle} data={opt(HANDLES, 'hd')} onChange={v => setKit({ handle: v as KitchenDesign['handle'] })} />
                </Field>
                <StoneRow label={t('webVastu.rd.counter')} value={kit.counter ?? design.counterFinish ?? { kind: 'builtin', id: 'absolute-black', name: 'Absolute black granite' }} onChange={() => setChooser('counter')} />
                <Field label={t('webVastu.rd.splash')}>
                  <SegmentedControl size="xs" value={kit.splash} data={opt(['counter', 'tile', 'stone'] as const, 'sp')} onChange={v => (v === 'stone' ? setChooser('splash') : setKit({ splash: v as KitchenDesign['splash'] }))} />
                </Field>
                <Switch size="xs" label={t('webVastu.rd.wallUnits')} checked={kit.wallUnits} onChange={e => setKit({ wallUnits: e.currentTarget.checked })} />
                <Switch size="xs" label={t('webVastu.rd.tall')} checked={kit.tall} onChange={e => setKit({ tall: e.currentTarget.checked })} />
              </>
            )}
            <Text size="10px" c="dimmed">{t('webVastu.rd.walkHint')}</Text>
          </Stack>
        </ScrollArea>
        <Button size="xs" variant="light" onClick={applyAll}>{t('webVastu.rd.applyAll', { type: slab.name.replace(/\s*\d+$/, '') })}</Button>
      </Stack>
    </Paper>
  );
}
