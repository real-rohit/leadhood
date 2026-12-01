'use client';

import React from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { Group, Text, ThemeIcon } from '@mantine/core';
import { IconShoppingBag } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/** G10.3: a product card in the editor; the site fills in the live price and photo. */
export function ProductCardView({ node, selected }: ReactNodeViewProps) {
  const { t } = useT();
  return (
    <NodeViewWrapper data-drag-handle="" contentEditable={false}>
      <Group
        gap="sm"
        wrap="nowrap"
        p="sm"
        my="sm"
        style={{
          border: `1px solid ${selected ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
          borderRadius: 8,
          background: 'var(--mantine-color-default-hover)',
        }}
      >
        <ThemeIcon variant="light" size="lg">
          <IconShoppingBag size={18} />
        </ThemeIcon>
        <div>
          <Text size="sm" fw={600}>
            {String(node.attrs.name || t('webBlogEditor.productCard'))}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webBlogEditor.productLive')}
          </Text>
        </div>
      </Group>
    </NodeViewWrapper>
  );
}
