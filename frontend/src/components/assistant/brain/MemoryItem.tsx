'use client';

import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Badge, Group, Popover, Select, Text, TextInput, Tooltip } from '@mantine/core';
import { IconHelpCircle, IconPin, IconPinnedOff, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import type { MemoryItem as MemoryItemData, MemoryKind } from '@/services/assistant.service';

export const MEMORY_KINDS: MemoryKind[] = ['rule', 'preference', 'customer', 'promise', 'habit', 'other'];

export function kindLabelKey(kind: MemoryKind): AppKey {
  return `webAgent.brain.memory.kind.${kind}` as AppKey;
}

/**
 * One memory row: inline edit on Enter / blur, kind Select, pin toggle (aria-pressed), delete,
 * "Why?" popover (excerpt only for the member themself). Masked rows show the privacy line and Delete only.
 */
export function MemoryItemRow({
  item,
  canEdit,
  showKind = true,
  onSave,
  onDelete,
}: {
  item: MemoryItemData;
  canEdit: boolean;
  showKind?: boolean;
  onSave: (patch: { text?: string; kind?: MemoryKind; pinned?: boolean }) => Promise<void> | void;
  onDelete: () => void;
}) {
  const { t, locale } = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(item.text), [item.text]);
  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const commit = async () => {
    setEditing(false);
    const text = draft.replace(/\s+/g, ' ').trim();
    if (text && text !== item.text) await onSave({ text });
    else setDraft(item.text);
  };
  const editable = canEdit && !item.masked;

  return (
    <li className="vq-brain-item" data-masked={item.masked ? 'true' : undefined}>
      <div className="vq-brain-item-text">
        {editing ? (
          <TextInput
            ref={inputRef}
            size="xs"
            value={draft}
            maxLength={240}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onBlur={() => void commit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commit();
              if (e.key === 'Escape') {
                setDraft(item.text);
                setEditing(false);
              }
            }}
            aria-label={t('webAgent.brain.memory.edit')}
          />
        ) : (
          <Text
            size="sm"
            component={editable ? 'button' : 'span'}
            onClick={editable ? () => setEditing(true) : undefined}
            style={editable ? { background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'text', font: 'inherit', color: 'inherit' } : undefined}
            aria-label={editable ? `${t('webAgent.brain.memory.edit')}: ${item.text}` : undefined}
          >
            {item.text}
          </Text>
        )}
        <Group gap={6} mt={4} wrap="wrap">
          {showKind && !item.masked ? (
            editable ? (
              <Select
                size="xs"
                w={130}
                value={item.kind}
                aria-label={t('webAgent.brain.history.filters.kind')}
                data={MEMORY_KINDS.map((k) => ({ value: k, label: t(kindLabelKey(k)) }))}
                onChange={(v) => v && v !== item.kind && onSave({ kind: v as MemoryKind })}
              />
            ) : (
              <Badge size="xs" variant="light">
                {t(kindLabelKey(item.kind))}
              </Badge>
            )
          ) : item.masked ? (
            <Badge size="xs" variant="light">
              {t(kindLabelKey(item.kind))}
            </Badge>
          ) : null}
          {item.usedCount > 0 ? (
            <Text size="xs" c="dimmed">
              {t('webAgent.brain.memory.mentioned', { n: item.usedCount })}
            </Text>
          ) : null}
          <Text size="xs" c="dimmed">
            {new Date(item.updatedAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}
          </Text>
        </Group>
      </div>
      <Group gap={2} wrap="nowrap">
        {!item.masked && item.why ? (
          <Popover withArrow shadow="md" width={280} position="bottom-end">
            <Popover.Target>
              <ActionIcon variant="subtle" size="sm" aria-label={t('webAgent.brain.memory.why')}>
                <IconHelpCircle size={16} />
              </ActionIcon>
            </Popover.Target>
            <Popover.Dropdown>
              <Text size="xs" fw={600} mb={4}>
                {t('webAgent.brain.memory.whyTitle')}
              </Text>
              <Text size="sm">{item.why}</Text>
            </Popover.Dropdown>
          </Popover>
        ) : null}
        {editable && item.kind !== 'rule' ? (
          <Tooltip label={item.pinned ? t('webAgent.brain.memory.unpin') : t('webAgent.brain.memory.pin')} withArrow>
            <ActionIcon
              variant={item.pinned ? 'light' : 'subtle'}
              size="sm"
              aria-pressed={item.pinned}
              aria-label={item.pinned ? t('webAgent.brain.memory.unpin') : t('webAgent.brain.memory.pin')}
              onClick={() => onSave({ pinned: !item.pinned })}
            >
              {item.pinned ? <IconPinnedOff size={16} /> : <IconPin size={16} />}
            </ActionIcon>
          </Tooltip>
        ) : null}
        {canEdit ? (
          <Tooltip label={t('webAgent.brain.memory.delete')} withArrow>
            <ActionIcon variant="subtle" size="sm" color="danger" aria-label={t('webAgent.brain.memory.delete')} onClick={onDelete}>
              <IconTrash size={16} />
            </ActionIcon>
          </Tooltip>
        ) : null}
      </Group>
    </li>
  );
}
