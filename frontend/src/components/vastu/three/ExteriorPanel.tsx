'use client';

import { Alert, Button, CloseButton, FileButton, Group, NumberInput, Paper, SegmentedControl, Select, SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { FACADE_STYLES, FT, type FacadeSpec, type FacadeStyle, type HouseDesign, type HouseExterior } from '../lib';

type Props = {
  value: HouseExterior;
  onChange: (next: HouseExterior) => void;
  /** There is open ground for a pool behind / beside the house. */
  poolFits: boolean;
  onClose: () => void;
  /** "Make it like this photo": a photo of a house front; AI reads it into the facade. */
  onPhoto?: (f: File) => void;
  photoBusy?: boolean;
  facade?: FacadeSpec | null;
  onClearFacade?: () => void;
  /** A ready elevation style picked (lib/facade-styles.ts). */
  onStyle?: (style: FacadeStyle) => void;
  /** The house's road as set by the user (null = from the map). */
  road?: HouseDesign['road'];
  onRoad?: (road: HouseDesign['road']) => void;
  /** Storeys of this house, and (designed houses) a way to rebuild it with the photo's storeys. */
  storeys: number;
  onStoreys?: (n: number) => void;
  /** Put the camera on the road in front of the house. */
  onStreetView?: () => void;
};

/** Exterior / elevation choices of the 3D house: roof, boundary wall, gate, garden, pool, balcony railings. */
export function ExteriorPanel({ value: v, onChange, poolFits, onClose, onPhoto, photoBusy, facade, onClearFacade, onStyle, road, onRoad, storeys, onStoreys, onStreetView }: Props) {
  const { t } = useT();
  const set = (p: Partial<HouseExterior>) => onChange({ ...v, ...p });
  return (
    <Paper className="vastu-3d-picker" shadow="lg" radius="md" p="sm" style={{ bottom: 'auto' }}>
      <Group justify="space-between" wrap="nowrap" mb={6}>
        <Text fw={700} size="sm">{t('webVastu.ed.extTitle')}</Text>
        <CloseButton size="sm" onClick={onClose} />
      </Group>
      <Stack gap={10}>
        {onStreetView && <Button size="xs" variant="light" onClick={onStreetView}>{t('webVastu.ed.streetView')}</Button>}
        {onRoad && (
          <Stack gap={4}>
            <Group justify="space-between" gap={4}>
              <Text size="xs" fw={600}>{t('webVastu.ed.roadTitle')}</Text>
              <Switch size="xs" checked={!!road} onChange={e => onRoad(e.currentTarget.checked ? { side: 'front', gap: 0, width: 6 } : null)} label={t('webVastu.ed.roadMine')} />
            </Group>
            {road ? (
              <>
                <SegmentedControl size="xs" fullWidth value={road.side} onChange={v => onRoad({ ...road, side: v as NonNullable<HouseDesign['road']>['side'] })}
                  data={(['front', 'left', 'right', 'back'] as const).map(v => ({ value: v, label: t(`webVastu.ed.road_${v}` as never) }))} />
                <Group gap={6} grow wrap="nowrap">
                  <NumberInput size="xs" label={t('webVastu.ed.roadGap')} suffix=" ft" min={0} max={200} step={5} value={Math.round(road.gap / FT)}
                    onChange={v => typeof v === 'number' && onRoad({ ...road, gap: Math.max(0, v) * FT })} />
                  <Select size="xs" label={t('webVastu.ed.roadWidth')} allowDeselect={false} value={String(road.width)}
                    onChange={v => v && onRoad({ ...road, width: +v })}
                    data={[{ value: '4', label: t('webVastu.ed.roadW_lane') }, { value: '6', label: t('webVastu.ed.roadW_street') }, { value: '9', label: t('webVastu.ed.roadW_main') }, { value: '12', label: t('webVastu.ed.roadW_highway') }]} />
                </Group>
              </>
            ) : <Text size="xs" c="dimmed">{t('webVastu.ed.roadAutoHelp')}</Text>}
          </Stack>
        )}
        {onStyle && (
          <Stack gap={4}>
            <Text size="xs" fw={600}>{t('webVastu.ed.styleTitle')}</Text>
            <SimpleGrid cols={3} spacing={4}>
              {FACADE_STYLES.map(st => <Button key={st} size="compact-xs" variant="default" onClick={() => onStyle(st)}>{t(`webVastu.ed.style_${st}` as never)}</Button>)}
            </SimpleGrid>
          </Stack>
        )}
        {onPhoto && (
          <Stack gap={6}>
            <FileButton onChange={f => f && onPhoto(f)} accept="image/*">
              {props => <Button {...props} size="xs" loading={photoBusy} leftSection={<IconPhoto size={14} />}>{t('webVastu.ed.facadeBtn')}</Button>}
            </FileButton>
            <Text size="xs" c="dimmed">{photoBusy ? t('webVastu.ed.facadeBusy') : t('webVastu.ed.facadeHelp')}</Text>
            {facade && (
              <Alert variant="light" p="xs">
                <Stack gap={4}>
                  <Text size="xs">{facade.description}</Text>
                  {facade.floors !== storeys && (
                    <Text size="xs" c="orange">{t('webVastu.ed.facadeFloors', { photo: facade.floors, house: storeys })}</Text>
                  )}
                  <Group gap={6}>
                    {facade.floors !== storeys && onStoreys && <Button size="compact-xs" onClick={() => onStoreys(facade.floors)}>{t('webVastu.ed.facadeRebuild', { n: facade.floors })}</Button>}
                    {onClearFacade && <Button size="compact-xs" variant="subtle" color="gray" onClick={onClearFacade}>{t('webVastu.ed.facadeClear')}</Button>}
                  </Group>
                </Stack>
              </Alert>
            )}
          </Stack>
        )}
        <Text size="xs" c="dimmed">{t('webVastu.ed.extHelp')}</Text>
        <Stack gap={4}>
          <Text size="xs" fw={600}>{t('webVastu.ed.extRoof')}</Text>
          <SegmentedControl size="xs" fullWidth value={v.roof} onChange={x => set({ roof: x as HouseExterior['roof'] })}
            data={[{ value: 'flat', label: t('webVastu.ed.extRoofFlat') }, { value: 'sloped', label: t('webVastu.ed.extRoofSloped') }]} />
        </Stack>
        <Switch size="xs" label={t('webVastu.ed.extParapet')} checked={v.parapet} disabled={v.roof !== 'flat'} onChange={e => set({ parapet: e.currentTarget.checked })} />
        <Switch size="xs" label={t('webVastu.ed.extBoundary')} checked={v.boundary} onChange={e => set({ boundary: e.currentTarget.checked })} />
        <Switch size="xs" label={t('webVastu.ed.extGate')} checked={v.gate} disabled={!v.boundary} onChange={e => set({ gate: e.currentTarget.checked })} />
        <Switch size="xs" label={t('webVastu.ed.extGarden')} checked={v.garden} onChange={e => set({ garden: e.currentTarget.checked })} />
        <Stack gap={2}>
          <Switch size="xs" label={t('webVastu.ed.extPool')} checked={v.pool} onChange={e => set({ pool: e.currentTarget.checked })} />
          {v.pool && !poolFits && <Text size="xs" c="orange">{t('webVastu.ed.extPoolNoRoom')}</Text>}
        </Stack>
        <Stack gap={4}>
          <Text size="xs" fw={600}>{t('webVastu.ed.extRail')}</Text>
          <SegmentedControl size="xs" fullWidth value={v.balconyRail} onChange={x => set({ balconyRail: x as HouseExterior['balconyRail'] })}
            data={[{ value: 'glass', label: t('webVastu.ed.extRailGlass') }, { value: 'steel', label: t('webVastu.ed.extRailSteel') }, { value: 'none', label: t('webVastu.ed.extRailNone') }]} />
        </Stack>
      </Stack>
    </Paper>
  );
}
