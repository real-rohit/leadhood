'use client';

import { useMemo } from 'react';
import { Accordion, ActionIcon, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconTrash, IconWand } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  applyFloor, applyRoomMove, autoFixFloor, idealSpots, roomMoveOptions,
  type Floor, type FloorCtx, type Results, type RoomMoveOption, type VastuState,
} from '../lib';

const FX_COLOR = { good: 'teal', ok: 'yellow', bad: 'red' } as const;
const ORDER = { bad: 0, ok: 1, good: 2 } as const;

type Patch = (p: Partial<VastuState> | ((s: VastuState) => Partial<VastuState> | null)) => void;
type Props = {
  state: VastuState;
  results: Results;
  fixRoom: string | null;
  onFixRoom: (id: string | null) => void;
  onHighlight: (h: { fx: number; fy: number; label: string }[]) => void;
  patch: Patch;
  onRemove: (id: string) => void;
};

const centreOf = (r: { x: number; y: number; w: number; h: number }) => ({ fx: r.x + r.w / 2, fy: r.y + r.h / 2 });

/**
 * Issues first, then every room with its verdict. A room that is not in its ideal zone opens to show where it
 * should go: on a designed plan as one-tap swaps / moves (with the score gain), on an uploaded plan as the
 * nearest spot in each good zone. "Fix all" applies the best moves one after another.
 */
export function RoomsPanel({ state: s, results: r, fixRoom, onFixRoom, onHighlight, patch, onRemove }: Props) {
  const { t } = useT();
  const cur = s.curFloor || 0;
  const floor: Floor | null = s.generated && s.floorsData ? s.floorsData[cur] ?? null : null;
  const ctx: FloorCtx | null = s.genCtx ? { W: s.genCtx.W, D: s.genCtx.D, theta: s.genCtx.theta, decl: s.decl } : null;
  const rooms = useMemo(() => [...r.rooms].sort((a, b) => (ORDER[a.fx ?? 'good'] ?? 3) - (ORDER[b.fx ?? 'good'] ?? 3)), [r.rooms]);
  const bad = r.rooms.filter(rm => rm.fx === 'bad').length;

  const setFloor = (f: Floor) => patch(prev => {
    const floorsData = [...(prev.floorsData || [])];
    floorsData[cur] = f;
    return { floorsData, ...(applyFloor({ floorsData }, cur) ?? {}) };
  });

  const fixAll = () => {
    if (!floor || !ctx) return;
    const out = autoFixFloor(floor, ctx);
    if (!out.steps.length) { notifications.show({ message: t('webVastu.ed.fixNone') }); return; }
    setFloor(out.floor);
    onHighlight([]);
    notifications.show({ color: 'teal', title: t('webVastu.ed.fixedTitle', { n: out.steps.length }), message: out.steps.map(st => `${st.room}: ${st.from} → ${st.to}`).join(' · ') });
  };

  const optionLabel = (o: RoomMoveOption) => {
    if (!floor) return '';
    if (o.kind === 'swap') return t('webVastu.ed.optSwap', { zone: o.zone, other: floor.rects[o.target]?.name ?? '' });
    return t('webVastu.ed.optMove', { zone: o.zone });
  };
  const optionSpot = (o: RoomMoveOption) => {
    if (!floor) return null;
    const rect = o.kind === 'swap' ? floor.rects[o.target] : floor.open[o.target];
    return rect ? centreOf(rect) : null;
  };

  return (
    <Stack gap={6}>
      {floor && bad > 0 && <Button size="xs" variant="light" leftSection={<IconWand size={14} />} onClick={fixAll}>{t('webVastu.ed.fixAll')}</Button>}
      {r.issues.length > 0 && (
        <Stack gap={4}>
          {r.issues.slice(0, 4).map((is, i) => (
            <Text key={i} size="xs" component="div"><Badge size="xs" color={is.severe ? 'red' : 'orange'} mr={4}>{is.severe ? t('webVastu.ed.serious') : t('webVastu.ed.fix')}</Badge>{is.title}</Text>
          ))}
        </Stack>
      )}
      {!rooms.length && <Text size="xs" c="dimmed">{t('webVastu.ed.noRooms')}</Text>}
      <Accordion variant="separated" value={fixRoom} onChange={v => { onFixRoom(v); if (!v) onHighlight([]); }} chevronPosition="left">
        {rooms.map(rm => {
          const idx = s.rooms.findIndex(x => x.id === rm.id);
          const needsFix = rm.fx === 'bad' || rm.fx === 'ok';
          const opts = needsFix && floor && ctx && idx >= 0 ? roomMoveOptions(floor, idx, ctx).slice(0, 4) : [];
          const spots = needsFix && !floor && idx >= 0 ? idealSpots(s, idx) : [];
          return (
            <Accordion.Item key={rm.id} value={rm.id}>
              <Accordion.Control
                onMouseEnter={() => {
                  if (fixRoom !== rm.id) return;
                  onHighlight(floor ? opts.map(o => ({ ...optionSpot(o)!, label: o.zone })).filter(h => h.fx != null) : spots.map(sp => ({ fx: sp.fx, fy: sp.fy, label: sp.zone })));
                }}
              >
                <Group justify="space-between" wrap="nowrap" gap={6}>
                  <div>
                    <Text size="sm" fw={500}>{rm.label}</Text>
                    <Text size="xs" c="dimmed">{rm.b.toFixed(1)}° · {rm.z} zone</Text>
                  </div>
                  {rm.fx && <Badge size="sm" variant="light" color={FX_COLOR[rm.fx]}>{rm.verdict}</Badge>}
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <Stack gap={6}>
                  <Text size="xs">{rm.reason}</Text>
                  {needsFix && <Text size="xs" c="dimmed">{t('webVastu.ed.idealZones', { zones: rm.ideal })}</Text>}
                  {opts.length > 0 && (
                    <Stack gap={4}>
                      <Text size="xs" fw={600}>{t('webVastu.ed.moveTo')}</Text>
                      {opts.map((o, i) => (
                        <Button
                          key={i} size="compact-sm" variant={i === 0 ? 'filled' : 'light'} color={FX_COLOR[o.fx]} justify="space-between"
                          rightSection={o.gain > 0 ? `+${Math.round(o.gain)}` : undefined}
                          onMouseEnter={() => { const p = optionSpot(o); if (p) onHighlight([{ ...p, label: o.zone }]); }}
                          onMouseLeave={() => onHighlight([])}
                          onClick={() => { if (!floor) return; setFloor(applyRoomMove(floor, idx, o)); onHighlight([]); onFixRoom(null); notifications.show({ color: 'teal', message: t('webVastu.ed.moved', { room: rm.label, zone: o.zone }) }); }}
                        >
                          {optionLabel(o)}
                        </Button>
                      ))}
                    </Stack>
                  )}
                  {needsFix && floor && !opts.length && <Text size="xs" c="dimmed">{t('webVastu.ed.noMoves')}</Text>}
                  {spots.length > 0 && (
                    <Stack gap={4}>
                      <Text size="xs" fw={600}>{t('webVastu.ed.spotsTitle')}</Text>
                      {spots.map(sp => (
                        <Button
                          key={sp.zone} size="compact-sm" variant="light" color="teal"
                          onMouseEnter={() => onHighlight([{ fx: sp.fx, fy: sp.fy, label: sp.zone }])}
                          onMouseLeave={() => onHighlight([])}
                          onClick={() => { patch(prev => ({ rooms: prev.rooms.map(x => (x.id === rm.id ? { ...x, fx: sp.fx, fy: sp.fy } : x)) })); onHighlight([]); }}
                        >
                          {t('webVastu.ed.useSpot', { zone: sp.zone })}
                        </Button>
                      ))}
                      <Text size="xs" c="dimmed">{t('webVastu.ed.spotsHint')}</Text>
                    </Stack>
                  )}
                  {rm.fx !== 'good' && rm.tip && <Text size="xs">💡 {rm.tip}</Text>}
                  <Group justify="flex-end">
                    <ActionIcon size="sm" variant="subtle" color="red" onClick={() => onRemove(rm.id)} aria-label={t('webVastu.list.delete')}><IconTrash size={14} /></ActionIcon>
                  </Group>
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          );
        })}
      </Accordion>
    </Stack>
  );
}
