'use client';

import { useMemo, useState } from 'react';
import { ActionIcon, Badge, Button, Card, Chip, Group, Image, SegmentedControl, SimpleGrid, Slider, Stack, Switch, Text, UnstyledButton } from '@mantine/core';
import { IconMinus, IconPlus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  EXTRAS, HOUSE_PRESETS, applyHousePreset, renderFloor, scoreBand, setbacks, withSetbacks,
  type ExtraKey, type HouseConfig, type HouseType, type Setbacks, type VastuState, type Variant,
} from '../lib';

const FX_COLOR = { good: 'teal', ok: 'yellow', bad: 'red' } as const;
const SB_MAX: Record<keyof Setbacks, number> = { front: 40, back: 30, left: 25, right: 25 };

type Props = {
  state: VastuState;
  variants: Variant[] | null;
  /** New house wishes; `regen` = make the plan again now. */
  onHouse: (h: HouseConfig, regen: boolean) => void;
  onGenerate: () => void;
  onRegenerateVariants: () => void;
  onPickVariant: (key: string) => void;
};

/** "Design a house for my plot": type, floors, bedrooms, extras, front, setbacks, then 4 layouts to pick from. */
export function BuildPanel({ state: s, variants, onHouse, onGenerate, onRegenerateVariants, onPickVariant }: Props) {
  const { t } = useT();
  const h = s.house, sb = setbacks(h);
  const [sbLive, setSbLive] = useState<Setbacks | null>(null);
  const regen = !!(s.plotPts && s.generated);
  const set = (next: HouseConfig) => onHouse(next, regen);

  // Floor-plan thumbnails of each variant's ground floor.
  const thumbs = useMemo(() => {
    if (!variants || !s.genCtx) return {};
    const ctx = s.genCtx;
    return Object.fromEntries(variants.map(v => [v.key, renderFloor(v.floors[0], h, ctx.W, ctx.D, ctx.theta, s.decl)?.src ?? null]));
  }, [variants, s.genCtx, h, s.decl]);
  const top = variants ? Math.max(...variants.map(v => v.score)) : 0;
  const shown = sbLive ?? sb;

  return (
    <Stack gap="sm">
      <SegmentedControl fullWidth size="xs" value={h.type} onChange={v => set(applyHousePreset(h, v as HouseType))}
        data={(Object.keys(HOUSE_PRESETS) as HouseType[]).map(k => ({ value: k, label: t(`webVastu.ed.type_${k}` as never) }))} />
      <Group justify="space-between">
        <Text size="sm">{t('webVastu.ed.floors')}</Text>
        <SegmentedControl size="xs" value={String(h.floors)} onChange={v => set({ ...h, floors: +v })} data={[{ value: '1', label: 'G' }, { value: '2', label: 'G+1' }, { value: '3', label: 'G+2' }]} />
      </Group>
      <Group justify="space-between">
        <Text size="sm">{t('webVastu.ed.bedrooms')}</Text>
        <Group gap={6}>
          <ActionIcon variant="default" onClick={() => set({ ...h, beds: Math.max(1, h.beds - 1) })} aria-label="-"><IconMinus size={14} /></ActionIcon>
          <Text fw={700} w={20} ta="center">{h.beds}</Text>
          <ActionIcon variant="default" onClick={() => set({ ...h, beds: Math.min(6, h.beds + 1) })} aria-label="+"><IconPlus size={14} /></ActionIcon>
        </Group>
      </Group>
      <Switch size="sm" checked={h.attached} onChange={e => set({ ...h, attached: e.currentTarget.checked })} label={t('webVastu.ed.attachedBath')} />
      <Text size="sm">{t('webVastu.ed.extras')}</Text>
      <Chip.Group multiple value={h.extras} onChange={v => set({ ...h, extras: v as ExtraKey[] })}>
        <Group gap={6}>{EXTRAS.map(([k, label]) => <Chip key={k} value={k} size="xs">{label}</Chip>)}</Group>
      </Chip.Group>

      <Stack gap={4}>
        <Group justify="space-between">
          <Text size="sm">{t('webVastu.ed.setbacks')}</Text>
          {shown.front + shown.back + shown.left + shown.right === 0 && <Badge size="xs" variant="light">{t('webVastu.ed.wholePlot')}</Badge>}
        </Group>
        {(['front', 'back', 'left', 'right'] as const).map(k => (
          <Group key={k} gap={8} wrap="nowrap">
            <Text size="xs" w={70}>{t(`webVastu.ed.sb_${k}` as never)}</Text>
            <Slider flex={1} size="sm" min={0} max={SB_MAX[k]} step={1} value={shown[k]} label={v => `${v} ft`}
              onChange={v => setSbLive({ ...shown, [k]: v })}
              onChangeEnd={v => { setSbLive(null); set(withSetbacks(h, { [k]: v })); }} />
            <Text size="xs" w={30} ta="right" fw={600}>{shown[k]}&apos;</Text>
          </Group>
        ))}
        <Group gap={6}>
          <Button size="compact-xs" variant="default" onClick={() => set(withSetbacks(h, { front: 0, back: 0, left: 0, right: 0 }))}>{t('webVastu.ed.sbZero')}</Button>
          <Button size="compact-xs" variant="default" onClick={() => set(withSetbacks(h, { left: 0, right: 0 }))}>{t('webVastu.ed.sbSidesZero')}</Button>
          <Button size="compact-xs" variant="default" onClick={() => set(withSetbacks(h, HOUSE_PRESETS[h.type].sb))}>{t('webVastu.ed.sbDefault')}</Button>
        </Group>
        <Text size="xs" c="dimmed">{t('webVastu.ed.sbHint')}</Text>
      </Stack>

      <Button onClick={onGenerate} disabled={!s.plotPts}>{s.generated ? t('webVastu.ed.regenerate') : t('webVastu.ed.generate')}</Button>
      {!s.plotPts && <Text size="xs" c="dimmed">{t('webVastu.ed.drawPlotFirst')}</Text>}

      {s.generated && !variants && <Button size="xs" variant="subtle" onClick={onRegenerateVariants}>{t('webVastu.ed.showVariants')}</Button>}
      {variants && (
        <>
          <Text size="xs" c="dimmed" fw={600} tt="uppercase">{t('webVastu.ed.variants', { n: variants.length })}</Text>
          <SimpleGrid cols={2} spacing={8}>
            {variants.map(v => {
              const band = scoreBand(v.score);
              return (
                <UnstyledButton key={v.key} onClick={() => onPickVariant(v.key)} aria-pressed={v.key === s.variantKey}>
                  <Card withBorder padding={6} radius="md" style={{ borderColor: v.key === s.variantKey ? 'var(--mantine-color-orange-6)' : undefined, borderWidth: v.key === s.variantKey ? 2 : 1 }}>
                    {thumbs[v.key] && <Image src={thumbs[v.key]!} alt="" radius="sm" />}
                    <Text size="xs" fw={600} mt={4}>{v.label}</Text>
                    <Group gap={4}>
                      <Badge size="xs" color={FX_COLOR[band]}>{v.score}/100{v.score === top ? ' 🏆' : ''}</Badge>
                      <Text size="10px" c="dimmed">{v.grid}</Text>
                    </Group>
                  </Card>
                </UnstyledButton>
              );
            })}
          </SimpleGrid>
        </>
      )}
      {s.generated && <Text size="xs" c="dimmed">{t('webVastu.ed.editHint')}</Text>}
    </Stack>
  );
}
