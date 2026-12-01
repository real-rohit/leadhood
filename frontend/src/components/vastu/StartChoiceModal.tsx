'use client';

import { useState } from 'react';
import { Button, Modal, Stack, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconArrowRight, IconFileUpload, IconHomePlus } from '@tabler/icons-react';
import dayjs from 'dayjs';
import type { VastuFlow } from '@/services/vastu.service';
import { useT } from '@/i18n/app';
import './vastu-screens.css';

type Props = {
  opened: boolean;
  onClose: () => void;
  onStart: (name: string, flow: VastuFlow) => void;
  loading?: boolean;
  /** Flow picked before the dialog opened (the empty state's two buttons). */
  initialFlow?: VastuFlow;
};

/** One "how do you want to start" option; also used by the project list's empty state. */
export function StartOption({ flow, pressed, onClick }: { flow: VastuFlow; pressed?: boolean; onClick: () => void }) {
  const { t } = useT();
  return (
    <button type="button" className="vs-choice" aria-pressed={pressed} onClick={onClick}>
      <span className="vs-choice-icon">{flow === 'have' ? <IconFileUpload size={22} /> : <IconHomePlus size={22} />}</span>
      <span>
        <span className="vs-choice-title" style={{ display: 'block' }}>{flow === 'have' ? t('webVastu.start.have') : t('webVastu.start.build')}</span>
        <span className="vs-choice-hint" style={{ display: 'block' }}>{flow === 'have' ? t('webVastu.start.haveHint') : t('webVastu.start.buildHint')}</span>
      </span>
    </button>
  );
}

/**
 * "I have a plan" vs "Design one for my plot", plus the project name. The name comes filled in (the date), so a
 * new project is two taps: pick how to start, Start.
 */
export function StartChoiceModal({ opened, onClose, onStart, loading, initialFlow = 'have' }: Props) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 640px)');
  const [name, setName] = useState(() => t('webVastu.start.defaultName', { date: dayjs().format('D MMM, h:mm A') }));
  const [flow, setFlow] = useState<VastuFlow>(initialFlow);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (!name.trim()) {
      setError(t('webVastu.start.nameRequired'));
      return;
    }
    onStart(name.trim(), flow);
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webVastu.start.title')} centered size="lg" fullScreen={!!phone}
      styles={{ title: { fontWeight: 700, fontSize: 18 } }}>
      <Stack gap="md">
        <div className="vs-start-choices" role="group" aria-label={t('webVastu.start.title')}>
          <StartOption flow="have" pressed={flow === 'have'} onClick={() => setFlow('have')} />
          <StartOption flow="build" pressed={flow === 'build'} onClick={() => setFlow('build')} />
        </div>
        <TextInput
          label={t('webVastu.start.name')}
          description={t('webVastu.start.nameHint')}
          placeholder={t('webVastu.start.namePlaceholder')}
          value={name}
          onChange={(e) => {
            setName(e.currentTarget.value);
            setError(null);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          error={error}
          maxLength={160}
          data-autofocus
        />
        <Button onClick={submit} loading={loading} size="md" fullWidth={!!phone} rightSection={<IconArrowRight size={18} />} style={{ alignSelf: 'flex-end' }}>
          {t('webVastu.start.create')}
        </Button>
      </Stack>
    </Modal>
  );
}
