'use client';

import Link from 'next/link';
import { Button, Divider, Drawer, NumberInput, Select, Slider, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconClipboard, IconDownload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import type { VastuConfig } from '@/services/vastu.service';
import { compassSvg, computeResults, reportText, type Chakra, type VastuState } from '../lib';

type Props = {
  opened: boolean;
  onClose: () => void;
  state: VastuState;
  patch: (p: Partial<VastuState>) => void;
  config: Extract<VastuConfig, { enabled: true }>;
  planSrc?: string | null;
};

const download = (href: string, name: string) => { const a = document.createElement('a'); a.href = href; a.download = name; a.click(); };

/** Map display, declination, export, and (owner / admin) the AI model used to read plans. */
export function SettingsDrawer({ opened, onClose, state: s, patch, config, planSrc }: Props) {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const isAdmin = hasPermission(Permission.MANAGE_SETTINGS);
  const r = computeResults(s);

  return (
    <Drawer opened={opened} onClose={onClose} position="right" title={t('webVastu.settings.title')} size="sm">
      <Stack gap="md">
        <Select label={t('webVastu.ed.compassType')} value={s.chakra} allowDeselect={false} onChange={v => v && patch({ chakra: v as Chakra })}
          data={[{ value: 'compass', label: t('webVastu.ed.chakraCompass') }, { value: '16', label: '16 zones' }, { value: '32', label: '32 padas' }, { value: '8', label: '8 directions' }, { value: 'off', label: t('webVastu.ed.chakraOff') }]} />
        <NumberInput label={t('webVastu.ed.declination')} description={t('webVastu.ed.declinationHint')} value={s.decl} step={0.1} decimalScale={1} onChange={v => patch({ decl: +v || 0 })} />
        <div>
          <Text size="sm">{t('webVastu.ed.planOpacity')}</Text>
          <Slider min={0.1} max={1} step={0.05} value={s.opacity} onChange={v => patch({ opacity: v })} />
        </div>
        <Switch checked={s.showLabels} onChange={e => patch({ showLabels: e.currentTarget.checked })} label={t('webVastu.ed.toolLabels')} />
        <Switch checked={s.showDoorGuide !== false} onChange={e => patch({ showDoorGuide: e.currentTarget.checked })} label={t('webVastu.ed.doorGuide')} />

        <Divider label={t('webVastu.ed.export')} />
        <Button variant="default" leftSection={<IconDownload size={16} />} disabled={!planSrc} onClick={() => planSrc && download(planSrc, 'vastu-plan.jpg')}>{t('webVastu.ed.downloadPlan')}</Button>
        <Button variant="default" leftSection={<IconDownload size={16} />}
          onClick={() => {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 700" width="700" height="700">${compassSvg(350, 350, 150, { face: r?.face, door: r?.door?.b, decl: s.decl, solid: true })}</svg>`;
            const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
            download(url, 'vastu-compass.svg');
            setTimeout(() => URL.revokeObjectURL(url), 2000);
          }}>{t('webVastu.ed.downloadCompass')}</Button>
        <Button variant="default" leftSection={<IconClipboard size={16} />}
          onClick={() => navigator.clipboard.writeText(reportText(s)).then(() => notifications.show({ message: t('webVastu.ed.reportCopied') }))}>{t('webVastu.ed.copyReport')}</Button>

        {isAdmin && (
          <>
            <Divider label={t('webVastu.settings.aiModel')} />
            <Text size="sm">{config.aiModel || config.defaultModel}</Text>
            <Button component={Link} href="/dashboard/settings/organization/ai" variant="light" size="xs">{t('webVastu.settings.aiModelWhere')}</Button>
          </>
        )}
      </Stack>
    </Drawer>
  );
}
