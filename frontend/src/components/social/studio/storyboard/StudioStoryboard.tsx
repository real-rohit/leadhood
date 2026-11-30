'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AspectRatio, Badge, Box, Button, Card, Group, Paper, SimpleGrid, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconMovie, IconPencil, IconPhoto, IconSparkles, IconUser, IconVideo } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { SitesService } from '@/services/sites.service';
import {
  videoStudioService,
  type StudioAsset,
  type StudioConfig,
  type StudioProjectDetail,
} from '@/services/video-studio.service';
import { cssVar } from '@/theme/tokens.generated';
import { studioToolCost } from '../process/GenerateWithPicker';
import { useCreditsPerUsd } from '@/utils/ai-credits-rate';
import { ProductBadge } from '../start/ProductMentionInput';
import { SceneEditDrawer, type SceneEdit } from './SceneEditDrawer';
import { applySceneEdit, sceneTool, sceneTypeKey, sceneTypeOf, type SceneType } from './sceneUtil';

const TYPE_ICON: Partial<Record<SceneType, typeof IconPhoto>> = {
  clip: IconUser,
  ai_video: IconSparkles,
  ai_image: IconSparkles,
  room: IconSparkles,
  before_after: IconSparkles,
  product_video: IconVideo,
  showroom: IconVideo,
};

/** The scene's picture: its made clip / picture when there is one, else the product photo, else an icon. */
function SceneThumb({ asset, productPhoto, type, aspect }: { asset?: StudioAsset; productPhoto?: string | null; type: SceneType; aspect: number }) {
  const Icon = TYPE_ICON[type] ?? IconPhoto;
  const src = asset?.previewUrl ?? productPhoto ?? null;
  const video = !!asset?.previewUrl && /\.(mp4|webm|mov)(\?|$)/i.test(asset.previewUrl);
  return (
    <AspectRatio ratio={aspect} style={{ borderRadius: 8, overflow: 'hidden', background: cssVar.bg.subtle }}>
      {src ? (
        video ? (
          <video src={src} muted playsInline preload="metadata" style={{ objectFit: 'cover' }} />
        ) : (
          <img src={src} alt="" style={{ objectFit: 'cover' }} loading="lazy" />
        )
      ) : (
        <Box style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: cssVar.text.muted }}>
          <Icon size={26} stroke={1.5} />
        </Box>
      )}
    </AspectRatio>
  );
}

/**
 * The plan as a storyboard: one card per scene with its picture, the line, what the scene shows
 * (incl. @product scenes), the tool and its cost. Tap a card to change it; saved through the
 * project's script save (`PATCH projects/:id`, the `studio_update_script` shape). One main button:
 * approve the plan, with the cost of the AI scenes on it.
 */
export function StudioStoryboard({
  detail,
  config,
  onChanged,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
}) {
  const { t } = useT();
  const creditRate = useCreditsPerUsd();
  const { project, takes, assets } = detail;
  const script = project.script;
  const [editing, setEditing] = useState<number | null>(null);
  const locked = takes.length > 0 || !['draft', 'ready_to_record', 'failed'].includes(project.status);
  const approved = project.status !== 'draft' && !!script;
  const aspect = project.aspect === '16:9' ? 16 / 9 : project.aspect === '1:1' ? 1 : 9 / 16;
  const thumbAspect = Math.max(aspect, 4 / 5);

  const { data: toolList } = useQuery({
    queryKey: ['video-studio', 'generate-tools', project.id, 'script'],
    queryFn: () => videoStudioService.generateTools({ projectId: project.id }),
    staleTime: 60_000,
    retry: false,
  });
  // The products the scenes use (not just the newest 20), so every card shows its photo.
  const usedProductIds = useMemo(
    () => [...new Set((script?.brollSlots ?? []).map((s) => s.productId).filter((x): x is string => !!x))].sort(),
    [script?.brollSlots],
  );
  const { data: products = [] } = useQuery({
    queryKey: ['video-products', '', usedProductIds.join(',')],
    queryFn: () => SitesService.products('', usedProductIds),
    retry: false,
    staleTime: 60_000,
  });
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const sourceProductIds = useMemo(() => project.source?.productIds ?? [], [project.source?.productIds]);

  const save = useMutation({
    mutationFn: (v: { lineId: string; edit: SceneEdit }) =>
      videoStudioService.updateProject(project.id, { script: applySceneEdit(script!, v.lineId, v.edit) }),
    onSuccess: () => {
      setEditing(null);
      onChanged();
      notifications.show({ color: 'success', message: t('webStudioSkills.scene.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const approve = useMutation({
    mutationFn: () => videoStudioService.approveScript(project.id),
    onSuccess: () => {
      onChanged();
      notifications.show({ color: 'success', message: t('webStudio.script.approved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  if (!script) return null;
  const slots = script.brollSlots;
  const slotOf = (lineId: string) => slots.find((s) => s.lineId === lineId);
  const credits = slots.reduce((sum, s) => sum + (sceneTool(s, toolList)?.credits ?? 0), 0);
  const seconds = Math.round(script.lines.reduce((sum, l) => sum + (l.estSeconds || 0), 0));
  const editLine = editing !== null ? script.lines[editing] ?? null : null;

  return (
    <Stack gap="md">
      <Card withBorder radius="md" p="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Box style={{ minWidth: 0, flex: 1 }} miw={220}>
            <Title order={4} lineClamp={2}>{script.title || t('webStudioSkills.board.title')}</Title>
            <Text size="sm" c="dimmed">{t('webStudioSkills.board.subtitle')}</Text>
            <Group gap={6} mt={6}>
              <Badge variant="light" color="neutral" tt="none">{t('webStudioSkills.board.scenes', { n: script.lines.length })}</Badge>
              <Badge variant="light" color="neutral" tt="none">{t('webStudio.list.seconds', { n: seconds })}</Badge>
              {approved && <Badge variant="light" color="success">{t('webStudio.script.approvedBadge')}</Badge>}
            </Group>
          </Box>
          {!approved && (
            <Button
              size="md"
              w={{ base: '100%', sm: 'auto' }}
              h="auto"
              py={10}
              styles={{ label: { whiteSpace: 'normal', textAlign: 'center' } }}
              leftSection={<IconCheck size={18} />}
              loading={approve.isPending}
              disabled={locked}
              onClick={() => approve.mutate()}
            >
              {credits > 0 ? t('webStudioSkills.board.approveCost', { n: credits }) : t('webStudioSkills.board.approveFree')}
            </Button>
          )}
        </Group>
        {config.dryRun && <Text size="xs" c="dimmed" mt="xs">{t('webStudio.dryRun.note')}</Text>}
      </Card>

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 4 }} spacing="sm">
        {script.lines.map((line, i) => {
          const slot = slotOf(line.id);
          const type = sceneTypeOf(slot);
          const tool = sceneTool(slot, toolList);
          const asset = slot ? assets.find((a) => a.slotId === slot.id && a.status === 'ready') : undefined;
          const product = slot?.productId ? productById.get(slot.productId) : undefined;
          return (
            <UnstyledButton
              key={line.id}
              onClick={() => setEditing(i)}
              aria-label={t('webStudioSkills.scene.editTitle', { n: i + 1 })}
              style={{ height: '100%' }}
            >
              <Paper withBorder radius="md" p={8} h="100%">
                <Stack gap={6} h="100%">
                  <Box pos="relative">
                    <SceneThumb asset={asset} productPhoto={product?.imageUrl} type={type} aspect={thumbAspect} />
                    <Badge
                      pos="absolute"
                      top={6}
                      left={6}
                      size="sm"
                      variant="filled"
                      color="ink"
                      radius="sm"
                    >
                      {i + 1}
                    </Badge>
                    {line.role && line.role !== 'body' && (
                      <Badge pos="absolute" top={6} right={6} size="xs" variant="filled" color={line.role === 'hook' ? 'primary' : 'accent'}>
                        {t(`webStudioSkills.board.role.${line.role}`)}
                      </Badge>
                    )}
                  </Box>
                  <Text size="sm" lineClamp={3} style={{ flexGrow: 1 }}>{line.text || t('webStudioSkills.board.emptyLine')}</Text>
                  <Group gap={4} wrap="wrap">
                    <Badge size="xs" variant="light" tt="none" color={type === 'clip' ? 'neutral' : 'primary'}>{t(sceneTypeKey(type))}</Badge>
                    {product && <ProductBadge name={product.name} />}
                  </Group>
                  {type !== 'clip' && (
                    <Box>
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {tool?.label ?? t('webStudioSkills.board.toolAuto')}
                      </Text>
                      {tool && (
                        <Text size="xs" fw={600} c={tool.costKind === 'credits' && (tool.credits ?? 0) > 0 ? undefined : 'success'}>
                          {studioToolCost(t, tool, creditRate)}
                        </Text>
                      )}
                    </Box>
                  )}
                  <Group gap={4} c="dimmed">
                    <IconPencil size={12} />
                    <Text size="xs" c="dimmed">{t('webStudioSkills.board.tapToEdit')}</Text>
                  </Group>
                </Stack>
              </Paper>
            </UnstyledButton>
          );
        })}
      </SimpleGrid>

      {!slots.length && (
        <Group gap="xs" c="dimmed">
          <IconMovie size={16} />
          <Text size="sm" c="dimmed">{t('webStudioSkills.board.noScenes')}</Text>
        </Group>
      )}

      <SceneEditDrawer
        opened={editLine !== null}
        index={editing ?? 0}
        line={editLine}
        slot={editLine ? slotOf(editLine.id) : undefined}
        tools={toolList?.tools ?? []}
        productIds={sourceProductIds}
        locked={locked}
        saving={save.isPending}
        onClose={() => setEditing(null)}
        onSave={(edit) => editLine && save.mutate({ lineId: editLine.id, edit })}
      />
    </Stack>
  );
}
