import React, { useState } from 'react';
import { Paper, Textarea, Button, Group, Text, Loader, Box, LoadingOverlay } from '@mantine/core';
import { IconWand, IconSparkles } from '@tabler/icons-react';
import api from '@/utils/api';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';

interface AiMagicBoxProps {
  type: 'profile' | 'qualification' | 'pricing' | 'escalation' | 'review' | 'project' | 'faq' | 'playbook' | 'behavioral' | 'intent' | 'followup';
  onGenerated: (data: any) => void;
  existingContent?: any;
  title?: string;
  placeholder?: string;
}

export function AiMagicBox({ type, onGenerated, existingContent, title, placeholder }: AiMagicBoxProps) {
  const { t } = useT();
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [opened, setOpened] = useState(true);

  const handleGenerate = async () => {
    if (!prompt.trim()) {
      notifications.show({ title: t('webAi.magic.wait'), message: t('webAi.magic.enterDescFirst'), color: 'warning' });
      return;
    }

    setLoading(true);
    try {
      const response = await api.post<any>('v1/business-rules/generate', {
        type,
        prompt,
        existingContent
      });

      // response is already the data because of our axios interceptor
      onGenerated(response);
      
      notifications.show({
        title: t('webAi.magic.applied'),
        message: t('webAi.magic.generatedOk'),
        color: 'primary',
        icon: <IconSparkles size={16} />
      });
      setPrompt('');
      if (!existingContent) {
        setOpened(false); // Collapse after generation for new items
      }
    } catch (error: any) {
      notifications.show({
        title: t('webAi.magic.genFailed'),
        message: error.message || error.response?.data?.message || t('webAi.magic.genFailedMsg'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Paper withBorder radius="md" p="md" shadow="sm" mb="lg" style={{ background: 'var(--mantine-color-primary-light)', position: 'relative' }}>
      <LoadingOverlay visible={loading} zIndex={1000} overlayProps={{ radius: 'sm', blur: 2 }} loaderProps={{ color: 'primary', type: 'bars' }} />
      <Group justify="space-between" mb={opened ? 'sm' : 0}>
        <Group gap="xs">
          <IconWand size={20} color="var(--mantine-color-primary-6)" />
          <Text fw={600} c="primary.7">
            {title || t('webAi.magic.title')}
          </Text>
        </Group>
        <Button variant="subtle" size="xs" onClick={() => setOpened((o) => !o)}>
          {opened ? t('webAi.magic.hide') : t('webAi.magic.show')}
        </Button>
      </Group>

      {opened && (
        <Box mt="xs">
        <Textarea
          placeholder={placeholder || t('webAi.magic.placeholder')}
          value={prompt}
          onChange={(e) => setPrompt(e.currentTarget.value)}
          minRows={2}
          disabled={loading}
          styles={{
            input: {
              border: '1px solid var(--mantine-color-primary-3)',
              '&:focus': { borderColor: 'var(--mantine-color-primary-5)' }
            }
          }}
        />
        <Group justify="flex-end" mt="md">
          <Button
            leftSection={loading ? <Loader size="xs" color="white" /> : <IconSparkles size={16} />}
            color="primary"
            onClick={handleGenerate}
            disabled={loading || !prompt.trim()}
          >
            {existingContent ? t('webAi.magic.enhance') : t('webAi.magic.generate')}
          </Button>
        </Group>
        </Box>
      )}
    </Paper>
  );
}
