'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Button, Drawer, Group, Select, SimpleGrid, Stack, Text, Textarea, UnstyledButton, Paper } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconPackage } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { SitesService } from '@/services/sites.service';
import { STUDIO_TOOL_IMPORT, type StudioBrollSlot, type StudioGenerateTool, type StudioScriptLine } from '@/services/video-studio.service';
import { cssVar } from '@/theme/tokens.generated';
import { StudioDefaultToolSelect } from '../process/StudioDefaultToolSelect';
import {
  PLAIN_SCENE_TYPES,
  PRODUCT_SCENE_TYPES,
  sceneNeedsProduct,
  sceneTypeHelpKey,
  sceneTypeKey,
  sceneTypeOf,
  type SceneType,
} from './sceneUtil';

export interface SceneEdit {
  text: string;
  type: SceneType;
  productId: string | null;
  description: string;
  tool: string | null;
}

/** A tappable choice tile (scene type). */
function TypeTile({ type, active, onPick }: { type: SceneType; active: boolean; onPick: () => void }) {
  const { t } = useT();
  return (
    <UnstyledButton onClick={onPick} aria-pressed={active} style={{ height: '100%' }}>
      <Paper
        withBorder
        radius="md"
        p="xs"
        h="100%"
        style={{
          borderColor: active ? cssVar.action.primary : undefined,
          background: active ? cssVar.action.primaryFaint : undefined,
        }}
      >
        <Text size="sm" fw={active ? 600 : 500}>{t(sceneTypeKey(type))}</Text>
        <Text size="xs" c="dimmed" lineClamp={2}>{t(sceneTypeHelpKey(type))}</Text>
      </Paper>
    </UnstyledButton>
  );
}

/**
 * Edit one scene of the storyboard (bottom sheet on a phone, side panel on desktop): the line,
 * what the scene shows (your clip, a product, an AI picture / clip, or a product scene: in a room,
 * texture close-up, before / after, showroom), which product, and which tool makes it.
 */
export function SceneEditDrawer({
  opened,
  index,
  line,
  slot,
  tools,
  productIds,
  locked,
  saving,
  onClose,
  onSave,
}: {
  opened: boolean;
  index: number;
  line: StudioScriptLine | null;
  slot: StudioBrollSlot | undefined;
  tools: StudioGenerateTool[];
  /** The video's products (listed first). */
  productIds: string[];
  locked: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (edit: SceneEdit) => void;
}) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 48em)');
  const [edit, setEdit] = useState<SceneEdit | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!line) return;
    setEdit({
      text: line.text,
      type: sceneTypeOf(slot),
      productId: slot?.productId ?? productIds[0] ?? null,
      description: slot?.description ?? '',
      tool: slot?.tool ?? null,
    });
    setQ('');
  }, [line, slot, productIds]);

  const { data: products = [] } = useQuery({
    queryKey: ['video-products', q],
    queryFn: () => SitesService.products(q),
    enabled: opened,
    retry: false,
    staleTime: 30_000,
  });
  // The video's own products by id (they may not be among the newest 20), so they show by name.
  const ownIds = [...new Set([...productIds, ...(edit?.productId ? [edit.productId] : [])])].sort();
  const { data: allProducts = [] } = useQuery({
    queryKey: ['video-products', '', ownIds.join(',')],
    queryFn: () => SitesService.products('', ownIds),
    enabled: opened,
    retry: false,
    staleTime: 60_000,
  });
  const known = new Map([...allProducts, ...products].map((p) => [p.id, p]));
  const productData = [
    ...productIds.filter((id) => known.has(id) || id === edit?.productId).map((id) => ({ value: id, label: known.get(id)?.name ?? t('webStudio.new.productPicked') })),
    ...products.filter((p) => !productIds.includes(p.id)).map((p) => ({ value: p.id, label: p.name })),
  ];
  if (edit?.productId && !productData.some((p) => p.value === edit.productId)) {
    productData.unshift({ value: edit.productId, label: known.get(edit.productId)?.name ?? t('webStudio.new.productPicked') });
  }

  if (!edit || !line) return null;
  const set = (patch: Partial<SceneEdit>) => setEdit((e) => (e ? { ...e, ...patch } : e));
  const needsProduct = sceneNeedsProduct(edit.type);
  const canSave = edit.text.trim() && (!needsProduct || edit.productId);

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position={phone ? 'bottom' : 'right'}
      size={phone ? '92%' : 520}
      title={<Text fw={700}>{t('webStudioSkills.scene.editTitle', { n: index + 1 })}</Text>}
      styles={{ content: phone ? { borderTopLeftRadius: 16, borderTopRightRadius: 16 } : undefined }}
    >
      <Stack gap="md">
        <Textarea
          label={t('webStudioSkills.scene.line')}
          description={t('webStudioSkills.scene.lineHelp')}
          autosize
          minRows={2}
          maxRows={5}
          maxLength={300}
          value={edit.text}
          disabled={locked}
          onChange={(e) => set({ text: e.currentTarget.value })}
        />

        <Stack gap={6}>
          <Text size="sm" fw={600}>{t('webStudioSkills.scene.shows')}</Text>
          <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
            {PLAIN_SCENE_TYPES.map((type) => (
              <TypeTile key={type} type={type} active={edit.type === type} onPick={() => !locked && set({ type })} />
            ))}
          </SimpleGrid>
          <Text size="sm" fw={600} mt="xs">{t('webStudioSkills.scene.productScenes')}</Text>
          <SimpleGrid cols={2} spacing="xs">
            {PRODUCT_SCENE_TYPES.map((type) => (
              <TypeTile key={type} type={type} active={edit.type === type} onPick={() => !locked && set({ type })} />
            ))}
          </SimpleGrid>
        </Stack>

        {needsProduct && (
          <Select
            label={t('webStudioSkills.scene.product')}
            placeholder={t('webStudio.new.productsSearch')}
            searchable
            searchValue={q}
            onSearchChange={setQ}
            filter={({ options }) => options}
            nothingFoundMessage={t('webStudioSkills.mention.none')}
            value={edit.productId}
            disabled={locked}
            onChange={(v) => set({ productId: v })}
            data={productData}
            error={!edit.productId ? t('webStudioSkills.scene.productNeeded') : undefined}
            renderOption={({ option }) => (
              <Group gap="sm" wrap="nowrap">
                <Avatar src={known.get(option.value)?.imageUrl ?? null} size={28} radius="sm" alt="">
                  <IconPackage size={14} />
                </Avatar>
                <Text size="sm">{option.label}</Text>
              </Group>
            )}
          />
        )}

        {edit.type !== 'clip' && (
          <>
            <Textarea
              label={t('webStudioSkills.scene.describe')}
              description={t('webStudioSkills.scene.describeHelp')}
              autosize
              minRows={2}
              maxRows={5}
              maxLength={600}
              value={edit.description}
              disabled={locked}
              onChange={(e) => set({ description: e.currentTarget.value })}
            />
            <StudioDefaultToolSelect
              label={t('webStudioSkills.scene.tool')}
              description={t('webStudioSkills.scene.toolHelp')}
              tools={tools.filter((tool) => tool.id !== STUDIO_TOOL_IMPORT)}
              value={edit.tool}
              disabled={locked}
              onChange={(tool) => set({ tool })}
            />
          </>
        )}

        <Group justify="flex-end" gap="sm" mt="sm">
          <Button variant="default" onClick={onClose} disabled={saving}>{t('webStudio.action.cancel')}</Button>
          <Button onClick={() => onSave(edit)} loading={saving} disabled={locked || !canSave}>
            {t('webStudioSkills.scene.save')}
          </Button>
        </Group>
      </Stack>
    </Drawer>
  );
}
