'use client';

import { useState } from 'react';
import { Button, Group, Image, Loader, Modal, SegmentedControl, Stack, Text } from '@mantine/core';
import { IconCamera, IconDownload, IconRefresh } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { VastuService } from '@/services/vastu.service';
import { thumbnailOf, base64Of } from '../editor/plan-file';

type Props = {
  projectId: string;
  /** The 3D canvas (drawn with preserveDrawingBuffer so it can be read). */
  canvas: () => HTMLCanvasElement | null;
  /** What is in the view (rooms, stones, furniture), passed to the image model. */
  notes: () => string;
};

/** "Photo-real": the current 3D view → the image model makes a realistic photo of it, ready to download and send. */
export function RenderPhoto({ projectId, canvas, notes }: Props) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [light, setLight] = useState<'day' | 'evening'>('day');
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState('');

  const make = async (l = light) => {
    const c = canvas();
    if (!c) return;
    setOpen(true); setBusy(true); setError(''); setPhoto(null);
    try {
      const shot = await thumbnailOf(c.toDataURL('image/jpeg', 0.92), 1536);
      const res = await VastuService.makeRender(projectId, base64Of(shot), notes(), l);
      setPhoto(`data:${res.mime};base64,${res.data}`);
    } catch (e) {
      setError((e as Error).message || t('webVastu.ed.aiFailed'));
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    if (!photo) return;
    const a = document.createElement('a');
    a.href = photo; a.download = 'vastu-photo.jpg'; a.click();
  };

  return (
    <>
      <Button size="xs" variant="default" leftSection={<IconCamera size={14} />} onClick={() => void make()}>{t('webVastu.ed.renderBtn')}</Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webVastu.ed.renderTitle')} size="xl" centered>
        <Stack gap="sm">
          <Group justify="space-between">
            <SegmentedControl size="xs" value={light} onChange={v => setLight(v as 'day' | 'evening')}
              data={[{ value: 'day', label: t('webVastu.ed.renderDay') }, { value: 'evening', label: t('webVastu.ed.renderEvening') }]} />
            <Group gap={6}>
              <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} disabled={busy} onClick={() => void make(light)}>{t('webVastu.ed.renderAgain')}</Button>
              <Button size="xs" leftSection={<IconDownload size={14} />} disabled={!photo} onClick={download}>{t('webVastu.ed.renderDownload')}</Button>
            </Group>
          </Group>
          {busy && <Group justify="center" p="xl"><Loader /><Text size="sm" c="dimmed">{t('webVastu.ed.renderBusy')}</Text></Group>}
          {error && <Text size="sm" c="red">{error}</Text>}
          {photo && <Image src={photo} alt="" radius="md" />}
          {photo && <Text size="xs" c="dimmed">{t('webVastu.ed.renderHint')}</Text>}
        </Stack>
      </Modal>
    </>
  );
}
