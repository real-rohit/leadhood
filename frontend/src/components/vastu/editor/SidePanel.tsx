'use client';

import { Button, Checkbox, Divider, Group, Paper, SegmentedControl, Stack, Switch, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { COMPASS_LAYERS, type Chakra, type CompassLayer, type Results, type Side, type VastuState } from '../lib';
import { ResultCard } from './ResultCard';

type Props = {
  state: VastuState;
  results: Results | null;
  /** What the pointer is over on the compass, from the map or the plan editor. */
  hover: string | null;
  /** Show the facing card (the plan editor shows facing in its own bar). */
  card?: boolean;
  onFront: (side: Side) => void;
  patch: (p: Partial<VastuState> | ((s: VastuState) => Partial<VastuState> | null)) => void;
};

/**
 * Facing / score card, the compass type and which of its rings to show, and the reading of the compass ring under
 * the pointer. Sits in the left column of the map and the plan editor, so nothing floats over the map.
 */
export function SidePanel({ state: s, results, hover, card = true, onFront, patch }: Props) {
  const { t } = useT();
  const hidden = new Set((s.compassHide ?? []) as CompassLayer[]);
  const compassOn = s.chakra !== 'off';
  const setHidden = (next: Set<CompassLayer>) => patch({ compassHide: COMPASS_LAYERS.filter(l => next.has(l)) });

  return (
    <Stack gap="md">
      {card && results && <><Divider /><ResultCard state={s} results={results} onFront={onFront} patch={patch} /></>}
      {card && <Divider />}
      <Stack gap={8}>
        <Group justify="space-between" wrap="nowrap">
          <Text fw={card ? 700 : 500} size="sm">{card ? t('webVastu.cp.title') : t('webVastu.cp.show')}</Text>
          <Switch
            size="sm"
            checked={compassOn}
            aria-label={t('webVastu.cp.show')}
            onChange={() => patch(cur => ({ chakra: cur.chakra === 'off' ? (cur.lastChakra || 'compass') : 'off', lastChakra: cur.chakra === 'off' ? cur.lastChakra : cur.chakra }))}
          />
        </Group>
        {compassOn && (
          <SegmentedControl size="xs" fullWidth value={s.chakra} onChange={v => patch({ chakra: v as Chakra })}
            data={[{ value: 'compass', label: t('webVastu.cp.full') }, { value: '16', label: '16' }, { value: '32', label: '32' }, { value: '8', label: '8' }]} />
        )}
        {compassOn && s.chakra === 'compass' && (
          <>
            <Group justify="space-between" wrap="nowrap">
              <Text size="xs" c="dimmed" fw={600} tt="uppercase">{t('webVastu.cp.layers')}</Text>
              <Group gap={4} wrap="nowrap">
                <Button size="compact-xs" variant="subtle" onClick={() => setHidden(new Set())}>{t('webVastu.cp.all')}</Button>
                <Button size="compact-xs" variant="subtle" onClick={() => setHidden(new Set(COMPASS_LAYERS))}>{t('webVastu.cp.none')}</Button>
              </Group>
            </Group>
            {COMPASS_LAYERS.map(l => (
              <Checkbox
                key={l}
                size="xs"
                label={t(`webVastu.cp.l_${l}` as never)}
                checked={!hidden.has(l)}
                onChange={e => {
                  const next = new Set(hidden);
                  if (e.currentTarget.checked) next.delete(l); else next.add(l);
                  setHidden(next);
                }}
              />
            ))}
          </>
        )}
        {compassOn && (
          <Paper withBorder radius="md" p="xs" className="vastu-side-read">
            <Text size="xs" style={{ whiteSpace: 'pre-line' }} c={hover ? undefined : 'dimmed'}>{hover || t('webVastu.cp.hoverHint')}</Text>
          </Paper>
        )}
      </Stack>
    </Stack>
  );
}
