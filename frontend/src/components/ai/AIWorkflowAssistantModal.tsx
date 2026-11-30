'use client';

import { useState } from 'react';
import {
  Modal,
  Textarea,
  Button,
  Stack,
  Text,
  Group,
  Loader,
  Paper,
  Alert,
  Stepper,
  Divider,
} from '@mantine/core';
import { IconSparkles, IconRobotFace, IconUser } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

interface AIWorkflowAssistantModalProps {
  opened: boolean;
  onClose: () => void;
  onApplyDraft: (draft: any) => void;
}

export function AIWorkflowAssistantModal({ opened, onClose, onApplyDraft }: AIWorkflowAssistantModalProps) {
  const { t } = useT();
  const [prompt, setPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [result, setResult] = useState<any | null>(null);

  const handleGenerate = () => {
    setIsGenerating(true);
    // Mock API call to AI service
    setTimeout(() => {
      setResult({
        draft: {
          name: 'Transport Inquiry Auto-Quote',
          triggerType: 'keyword_match',
          steps: [
            { type: 'send_message', config: { text: 'Welcome! Which city do you want to transport to?' } },
            { type: 'wait_for_input' },
            { type: 'send_message', config: { text: 'And what is the approximate weight?' } }
          ]
        },
        explanation: 'This workflow will trigger when a customer asks about transport. It will automatically ask for the destination city and then the weight of the goods.',
        simulation: [
          { role: 'customer', message: 'I need to transport some goods.' },
          { role: 'bot', message: 'Welcome! Which city do you want to transport to?' },
          { role: 'customer', message: 'To Mumbai.' },
          { role: 'bot', message: 'And what is the approximate weight?' }
        ]
      });
      setIsGenerating(false);
    }, 2000);
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconSparkles size={20} color="var(--mantine-color-primary-6)" />
          <Text fw={600}>{t('webAi.workflow.title')}</Text>
        </Group>
      }
      size="xl"
    >
      {!result ? (
        <Stack>
          <Text size="sm" c="dimmed">
            {t('webAi.workflow.intro')}
          </Text>
          <Textarea
            placeholder={t('webAi.workflow.placeholder')}
            minRows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button
              variant="light"
              color="neutral"
              onClick={onClose}
            >
              {t('app.cancel')}
            </Button>
            <Button
              color="primary"
              leftSection={<IconSparkles size={16} />}
              onClick={handleGenerate}
              loading={isGenerating}
              disabled={!prompt.trim()}
            >
              {t('webAi.workflow.generate')}
            </Button>
          </Group>
        </Stack>
      ) : (
        <Stack>
          <Alert color="success" title={t('webAi.workflow.generated')}>
            {result.explanation}
          </Alert>

          <Paper withBorder p="md" radius="md">
            <Text fw={500} mb="sm">{t('webAi.workflow.preview')}</Text>
            <Stack gap="sm">
              {result.simulation.map((msg: any, idx: number) => (
                <Group key={idx} justify={msg.role === 'customer' ? 'flex-start' : 'flex-end'} align="flex-start" wrap="nowrap">
                  {msg.role === 'customer' && <IconUser size={24} color="var(--mantine-color-info-6)" />}
                  <Paper
                    p="xs"
                    radius="md"
                    bg={msg.role === 'customer' ? 'neutral.1' : 'primary.1'}
                    style={{ maxWidth: '80%' }}
                  >
                    <Text size="sm">{msg.message}</Text>
                  </Paper>
                  {msg.role === 'bot' && <IconRobotFace size={24} color="var(--mantine-color-primary-6)" />}
                </Group>
              ))}
            </Stack>
          </Paper>

          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={() => setResult(null)}>
              {t('webAi.workflow.startOver')}
            </Button>
            <Button color="primary" onClick={() => {
              onApplyDraft(result.draft);
              onClose();
            }}>
              {t('webAi.workflow.apply')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
