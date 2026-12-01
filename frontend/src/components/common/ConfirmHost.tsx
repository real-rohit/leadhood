'use client';

import { useSyncExternalStore } from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { Z } from '@/theme/layers';

/**
 * In-app confirm dialog, in place of `window.confirm()` (unstyled, and blocked or auto-dismissed in
 * embedded web views such as the desktop app and in-app browsers, so a Delete did nothing there).
 *
 *   if (await askConfirm(t('…deleteConfirm'), { danger: true })) remove.mutate(id);
 *
 * One dialog at a time; <ConfirmHost /> is mounted once in the app providers.
 */
export interface ConfirmOptions {
  /** Red confirm button (delete, remove). */
  danger?: boolean;
  /** Confirm button text; default "OK". */
  confirmLabel?: string;
  title?: string;
}

interface Pending extends ConfirmOptions {
  message: string;
  resolve: (ok: boolean) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function askConfirm(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  pending?.resolve(false);
  return new Promise<boolean>((resolve) => {
    pending = { ...options, message, resolve };
    emit();
  });
}

function settle(ok: boolean) {
  const p = pending;
  pending = null;
  emit();
  p?.resolve(ok);
}

export function ConfirmHost() {
  const { t } = useT();
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
    () => null,
  );
  return (
    <Modal
      opened={!!current}
      onClose={() => settle(false)}
      title={current?.title}
      centered
      size="sm"
      zIndex={Z.modal + 10}
      withCloseButton={!!current?.title}
    >
      <Stack gap="md">
        <Text size="sm" style={{ whiteSpace: 'pre-line' }}>
          {current?.message}
        </Text>
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={() => settle(false)}>
            {t('app.cancel')}
          </Button>
          <Button color={current?.danger ? 'danger' : undefined} onClick={() => settle(true)} data-autofocus>
            {current?.confirmLabel || t('app.ok')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
