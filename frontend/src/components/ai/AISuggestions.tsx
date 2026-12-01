'use client';

import { Group, ActionIcon, Tooltip, Stack, Paper, Text, Button, Transition } from '@mantine/core';
import { IconSparkles, IconSend } from '@tabler/icons-react';
import { useState } from 'react';
import { useT } from '@/i18n/app';

interface AISuggestionsProps {
  conversationId: string;
  onSelectSuggestion: (text: string) => void;
}

export function AISuggestions({ conversationId, onSelectSuggestion }: AISuggestionsProps) {
  const { t } = useT();
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [show, setShow] = useState(false);

  const fetchSuggestions = () => {
    setLoading(true);
    setShow(true);
    // Mock API call
    setTimeout(() => {
      setSuggestions([
        "Yes, we deliver to Mumbai.",
        "The estimated cost is ₹5000.",
        "Could you please share the exact pincode?"
      ]);
      setLoading(false);
    }, 1200);
  };

  return (
    <Stack gap="xs" style={{ position: 'relative' }}>
      <Transition mounted={show} transition="slide-up" duration={200}>
        {(styles) => (
          <Paper withBorder shadow="sm" p="xs" radius="md" style={styles}>
            {loading ? (
              <Group justify="center" p="sm">
                <IconSparkles size={20} className="mantine-rotate" color="var(--mantine-color-primary-6)" />
                <Text size="sm" c="dimmed">{t('webAi.suggest.generating')}</Text>
              </Group>
            ) : (
              <Stack gap="xs">
                {suggestions.map((suggestion, idx) => (
                  <Button
                    key={idx}
                    variant="light"
                    color="primary"
                    size="xs"
                    justify="space-between"
                    rightSection={<IconSend size={14} />}
                    onClick={() => {
                      onSelectSuggestion(suggestion);
                      setShow(false);
                    }}
                  >
                    {suggestion}
                  </Button>
                ))}
              </Stack>
            )}
          </Paper>
        )}
      </Transition>

      <Group justify="flex-start">
        <Tooltip label={t('webAi.suggest.tooltip')} bg="var(--color-bg-tooltip)" c="var(--color-text-primary)" withArrow>
          <ActionIcon 
            variant="light" 
            color="primary" 
            radius="xl" 
            onClick={fetchSuggestions}
            loading={loading}
          >
            <IconSparkles size={18} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </Stack>
  );
}
