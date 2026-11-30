import { Modal, TextInput, Button, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState, useEffect } from 'react';
import { useAuthStore } from '@/store/auth.store';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

export function EditWhatsAppModal({
  opened,
  onClose,
  instance,
}: {
  opened: boolean;
  onClose: () => void;
  instance: any;
}) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const { userProfile } = useAuthStore();
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (instance) {
      setName(instance.name || '');
      setPhoneNumber(instance.phoneNumber || '');
      setApiKey(instance.metadata?.apiKey || '');
    }
  }, [instance, opened]);

  const handleSave = async () => {
    setIsLoading(true);
    try {
      await api.patch(
        `/organizations/${userProfile?.organizationId}/whatsapp-instances/${instance.id}`,
        {
          name,
          phoneNumber,
          ...(instance.provider === 'doubletick' ? { apiKey } : {}),
        }
      );
      notifications.show({ title: t('app.saved'), message: t('webMore.whatsapp.instanceUpdated'), color: 'success' });
      onClose();
    } catch (err: any) {
      console.error(err);
      notifications.show({
        title: t('app.failed'),
        message: err.response?.data?.message || t('webMore.whatsapp.instanceUpdateFailed'),
        color: 'danger',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text fw={600}>{t('webMore.whatsapp.editTitle')}</Text>}
      centered
      radius="md"
      padding="xl"
    >
      <Stack gap="md">
        <TextInput
          label={t('webMore.whatsapp.instanceName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          variant="filled"
        />

        <TextInput
          label={t('webMore.whatsapp.phoneNumber')}
          description={instance?.provider === 'evolution' ? t('webMore.whatsapp.phoneLabelOnly') : undefined}
          placeholder="+91 XXXXX XXXXX"
          value={phoneNumber}
          onChange={(e) => setPhoneNumber(e.target.value)}
          variant="filled"
        />

        {instance?.provider === 'doubletick' && (
          <TextInput
            label={t('webMore.whatsapp.dtKey')}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            required
            type="password"
          />
        )}

        <Button
          onClick={handleSave}
          loading={isLoading}
          disabled={!name.trim() || (instance?.provider === 'doubletick' && !apiKey.trim())}
          color="success.7"
          radius="md"
          fullWidth
          mt="md"
        >
          {t('webMore.categories.saveChanges')}
        </Button>
      </Stack>
    </Modal>
  );
}
