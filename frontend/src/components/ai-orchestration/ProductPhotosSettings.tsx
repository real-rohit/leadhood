'use client';

import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Button,
  Card,
  Group,
  NumberInput,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OrganizationsService } from '@/services/organizations.service';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import {
  DEFAULT_WATERMARK,
  PRODUCT_MEDIA_SETTINGS_KEY,
  type AiGeneratedDisclosure,
  type ProductMediaKind,
  type WatermarkSettings,
} from '@/utils/product-media';
import { WatermarkEditor } from '@/components/products/WatermarkEditor';
import { useProductMediaSettings } from '@/components/products/ProductTypedPhotos';
import { MissingPhotosPanel } from '@/components/products/MissingPhotosPanel';
import { GenerationRunsPanel } from '@/components/products/AiPhotoStudio';
import { useT, type AppT } from '@/i18n/app';
import { creditsForUsd, useCreditsPerUsd } from '@/utils/ai-credits-rate';

const disclosureOptions = (t: AppT): Array<{ value: AiGeneratedDisclosure; label: string }> => [
  { value: 'caption_and_message', label: t('webAi.photos.discloseBoth') },
  { value: 'caption', label: t('webAi.photos.discloseCaption') },
  { value: 'off', label: t('webAi.photos.discloseOff') },
];

type DraftKind = ProductMediaKind & { isNew?: boolean };

/**
 * AI Orchestration → Product photos: the org's photo types (application, on model…) and how the
 * AI sends them, plus the work list of products still missing such photos. Saved in
 * organizations.settings.productMedia (backend product-media-settings.util.ts).
 */
/** What one AI product photo costs (USD); shown to people as credits. */
const AI_PHOTO_USD = 0.04;

export function ProductPhotosSettings() {
  const { t } = useT();
  const creditRate = useCreditsPerUsd();
  const queryClient = useQueryClient();
  // Same rule as the server (PATCH /organizations/settings): owner and admin.
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission(Permission.MANAGE_SETTINGS);
  const { data: saved } = useProductMediaSettings();

  const [kinds, setKinds] = useState<DraftKind[]>([]);
  const [disclosure, setDisclosure] = useState<AiGeneratedDisclosure>('caption_and_message');
  const [label, setLabel] = useState('Sample visualisation');
  const [maxPerReply, setMaxPerReply] = useState<number>(2);
  const [style, setStyle] = useState('');
  const [watermark, setWatermark] = useState<WatermarkSettings>(DEFAULT_WATERMARK);

  useEffect(() => {
    if (!saved) return;
    setKinds(saved.kinds);
    setDisclosure(saved.aiGeneratedDisclosure);
    setLabel(saved.aiGeneratedLabel);
    setMaxPerReply(saved.maxPhotosPerReply);
    setStyle(saved.generationStyle || '');
    if (saved.watermark) setWatermark(saved.watermark);
  }, [saved]);

  const save = useMutation({
    mutationFn: () =>
      OrganizationsService.updateSettings({
        productMedia: {
          kinds: kinds
            .filter((k) => k.label.trim())
            .map(({ isNew, ...k }) => (isNew ? { ...k, key: '' } : k)),
          aiGeneratedDisclosure: disclosure,
          aiGeneratedLabel: label,
          maxPhotosPerReply: maxPerReply,
          generationStyle: style,
          watermark,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PRODUCT_MEDIA_SETTINGS_KEY });
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      notifications.show({ title: t('webAi.photos.saved'), message: t('webAi.photos.savedMsg'), color: 'green' });
    },
    onError: (err: Error) => notifications.show({ title: t('app.notSaved'), message: err.message, color: 'red' }),
  });

  // On/off saves at once (it decides whether AI photos can be made anywhere, MCP included).
  const toggleGeneration = useMutation({
    mutationFn: (on: boolean) => OrganizationsService.updateSettings({ productMedia: { aiGenerationEnabled: on } }),
    onSuccess: (_r, on) => {
      queryClient.invalidateQueries({ queryKey: PRODUCT_MEDIA_SETTINGS_KEY });
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      notifications.show({
        title: on ? t('webAi.photos.genOn') : t('webAi.photos.genOff'),
        message: on
          ? t('webAi.photos.genOnMsg')
          : t('webAi.photos.genOffMsg'),
        color: on ? 'green' : 'gray',
      });
    },
    onError: (err: Error) => notifications.show({ title: t('app.notSaved'), message: err.message, color: 'red' }),
  });

  const patchKind = (i: number, patch: Partial<DraftKind>) =>
    setKinds((all) => all.map((k, j) => (j === i ? { ...k, ...patch } : k)));

  if (!saved) return null;

  return (
    <Stack gap="md">
      <Card withBorder radius="md" p="lg">
        <Group justify="space-between" align="flex-start" mb="xs">
          <div>
            <Text fw={600}>{t('webAi.photos.typesTitle')}</Text>
            <Text size="sm" c="dimmed">
              {t('webAi.photos.typesIntro')}
            </Text>
          </div>
        </Group>

        <Stack gap="sm" mt="sm">
          {kinds.length === 0 && <Text size="sm" c="dimmed">{t('webAi.photos.typesEmpty')}</Text>}
          {kinds.map((k, i) => (
            <Card key={k.isNew ? `new-${i}` : k.key} withBorder radius="md" p="md">
              <Group align="flex-start" gap="sm" wrap="nowrap">
                <Stack gap="xs" style={{ flex: 1 }}>
                  <Group gap="sm" grow>
                    <TextInput label={t('app.name')} value={k.label} onChange={(e) => patchKind(i, { label: e.currentTarget.value })} disabled={!canEdit} maxLength={60} />
                    <TagsInput
                      label={t('webAi.photos.scenes')}
                      placeholder={t('webAi.photos.scenesPh')}
                      value={k.scenes}
                      onChange={(scenes) => patchKind(i, { scenes })}
                      disabled={!canEdit}
                      clearable={canEdit}
                    />
                  </Group>
                  <Textarea
                    label={t('webAi.photos.shows')}
                    description={t('webAi.photos.showsHint')}
                    value={k.description}
                    onChange={(e) => patchKind(i, { description: e.currentTarget.value })}
                    disabled={!canEdit}
                    autosize
                    minRows={1}
                    maxLength={300}
                  />
                  <Switch
                    label={t('webAi.photos.aiCanSend')}
                    checked={k.aiCanSend}
                    onChange={(e) => patchKind(i, { aiCanSend: e.currentTarget.checked })}
                    disabled={!canEdit}
                  />
                </Stack>
                {canEdit && (
                  <ActionIcon variant="subtle" color="red" mt={24} aria-label={t('webAi.photos.removeType')} onClick={() => setKinds((all) => all.filter((_, j) => j !== i))}>
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Group>
            </Card>
          ))}
          {canEdit && (
            <Group>
              <Button
                variant="light"
                leftSection={<IconPlus size={14} />}
                onClick={() => setKinds((all) => [...all, { key: '', label: '', description: '', scenes: [], aiCanSend: true, isNew: true }])}
                disabled={kinds.length >= 10}
              >
                {t('webAi.photos.addType')}
              </Button>
            </Group>
          )}
          <Text size="xs" c="dimmed">{t('webAi.photos.removeNote')}</Text>
        </Stack>
      </Card>

      <Card withBorder radius="md" p="lg">
        <Group justify="space-between" align="flex-start" mb="xs">
          <div>
            <Text fw={600}>{t('webAi.photos.genTitle')}</Text>
            <Text size="sm" c="dimmed">
              {t('webAi.photos.genIntro', { credits: creditsForUsd(AI_PHOTO_USD, creditRate) ?? '…' })}
            </Text>
          </div>
          <Switch
            size="md"
            checked={!!saved.aiGenerationEnabled}
            onChange={(e) => toggleGeneration.mutate(e.currentTarget.checked)}
            disabled={!canEdit || toggleGeneration.isPending}
            onLabel={t('webAi.photos.on')}
            offLabel={t('webAi.photos.off')}
          />
        </Group>
        {saved.aiGenerationEnabled && (
          <Textarea
            label={t('webAi.photos.style')}
            description={t('webAi.photos.styleHint')}
            placeholder={t('webAi.photos.stylePh')}
            value={style}
            onChange={(e) => setStyle(e.currentTarget.value)}
            disabled={!canEdit}
            autosize
            minRows={1}
            maxLength={400}
          />
        )}
      </Card>

      <Card withBorder radius="md" p="lg">
        <Text fw={600}>{t('webAi.photos.wmTitle')}</Text>
        <Text size="sm" c="dimmed" mb="sm">
          {t('webAi.photos.wmIntro')}
        </Text>
        <Stack gap="xs" mb="md">
          <Switch
            label={t('webAi.photos.wmSent')}
            description={t('webAi.photos.wmSentHint')}
            checked={watermark.onSentPhotos}
            onChange={(e) => setWatermark((w) => ({ ...w, onSentPhotos: e.currentTarget.checked }))}
            disabled={!canEdit || !saved.companyLogoUrl}
          />
          {saved.aiGenerationEnabled && !watermark.onSentPhotos && (
            <Switch
              label={t('webAi.photos.wmDefault')}
              checked={watermark.enabled}
              onChange={(e) => setWatermark((w) => ({ ...w, enabled: e.currentTarget.checked }))}
              disabled={!canEdit || !saved.companyLogoUrl}
            />
          )}
        </Stack>
        <WatermarkEditor value={watermark} onChange={setWatermark} logoUrl={saved.companyLogoUrl} disabled={!canEdit} />
      </Card>

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb={4}>{t('webAi.photos.sendTitle')}</Text>
        <Text size="sm" c="dimmed" mb="md">
          {t('webAi.photos.sendIntro')}
        </Text>
        <Stack gap="sm">
          <Select
            label={t('webAi.photos.discloseLabel')}
            data={disclosureOptions(t)}
            value={disclosure}
            onChange={(v) => v && setDisclosure(v as AiGeneratedDisclosure)}
            allowDeselect={false}
            disabled={!canEdit}
            comboboxProps={{ withinPortal: true }}
          />
          {disclosure !== 'off' && (
            <TextInput
              label={t('webAi.photos.label')}
              description={t('webAi.photos.labelHint')}
              value={label}
              onChange={(e) => setLabel(e.currentTarget.value)}
              disabled={!canEdit}
              maxLength={60}
            />
          )}
          <NumberInput
            label={t('webAi.photos.maxPerReply')}
            min={1}
            max={4}
            value={maxPerReply}
            onChange={(v) => setMaxPerReply(Math.min(4, Math.max(1, Number(v) || 1)))}
            disabled={!canEdit}
            w={240}
          />
        </Stack>
      </Card>

      {canEdit && (
        <Group justify="flex-end">
          <Button onClick={() => save.mutate()} loading={save.isPending}>{t('app.save')}</Button>
        </Group>
      )}

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb={4}>{t('webAi.photos.missingTitle')}</Text>
        <Text size="sm" c="dimmed" mb="md">
          {t('webAi.photos.missingIntro')}
        </Text>
        <MissingPhotosPanel />
      </Card>

      <GenerationRunsPanel limit={20} />
    </Stack>
  );
}
