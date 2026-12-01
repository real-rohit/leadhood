'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  Box,
  CloseButton,
  Group,
  Loader,
  Paper,
  Popover,
  Stack,
  Text,
  Textarea,
  UnstyledButton,
  type TextareaProps,
} from '@mantine/core';
import { IconPackage } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { SitesService } from '@/services/sites.service';
import { mentionsInText, type StudioMention } from '@/services/video-studio-library.service';
import { cssVar } from '@/theme/tokens.generated';

export interface MentionValue {
  /** What the box shows: "@Alaska Granite" for a picked product. */
  text: string;
  mentions: StudioMention[];
}
export const EMPTY_MENTION_VALUE: MentionValue = { text: '', mentions: [] };

/** "@abc" right before the cursor: the catalog search the person is typing. */
const QUERY_AT_CURSOR = /(^|\s)@([^@\n]{0,40})$/;

/** Product thumbnails and names searched as the person types after `@`. */
function useProductSearch(q: string | null) {
  return useQuery({
    queryKey: ['video-products', q ?? ''],
    queryFn: () => SitesService.products(q ?? ''),
    enabled: q !== null,
    retry: false,
    staleTime: 30_000,
  });
}

/**
 * A text box with @product: typing `@` opens a catalog search with photo thumbnails; picking one
 * inserts "@Name" (saved as the `@[Name](product:<uuid>)` token through `toTokens`). Picked
 * products show as chips under the box.
 */
export function ProductMentionInput({
  value,
  onChange,
  maxLength = 2000,
  insertRef,
  ...props
}: Omit<TextareaProps, 'value' | 'onChange'> & {
  value: MentionValue;
  onChange: (next: MentionValue) => void;
  /** Gets a function that types "@" at the cursor and opens the search (the @product chip). */
  insertRef?: (insert: () => void) => void;
}) {
  const { t } = useT();
  const area = useRef<HTMLTextAreaElement | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const { data = [], isFetching } = useProductSearch(query);
  const options = data.slice(0, 6);

  const readQuery = (text: string, cursor: number) => {
    const m = QUERY_AT_CURSOR.exec(text.slice(0, cursor));
    setQuery(m ? m[2] : null);
    setActive(0);
  };

  const pick = (p: { id: string; name: string }) => {
    const el = area.current;
    const cursor = el?.selectionStart ?? value.text.length;
    const before = value.text.slice(0, cursor).replace(/@([^@\n]{0,40})$/, `@${p.name} `);
    const text = before + value.text.slice(cursor);
    const mentions = value.mentions.some((m) => m.id === p.id) ? value.mentions : [...value.mentions, { id: p.id, name: p.name }];
    onChange({ text, mentions });
    setQuery(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  };

  const insertAt = () => {
    const el = area.current;
    const cursor = el?.selectionStart ?? value.text.length;
    const lead = cursor > 0 && !/\s$/.test(value.text.slice(0, cursor)) ? ' @' : '@';
    const text = value.text.slice(0, cursor) + lead + value.text.slice(cursor);
    onChange({ ...value, text });
    setQuery('');
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(cursor + lead.length, cursor + lead.length);
    });
  };
  // Hands the parent the latest "type @ here" action (its @product chip calls it).
  useEffect(() => {
    insertRef?.(insertAt);
  });

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (query === null || !options.length) {
      if (e.key === 'Escape') setQuery(null);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % options.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + options.length) % options.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setQuery(null);
    }
  };

  const shown = mentionsInText(value.text, value.mentions);

  return (
    <Stack gap={8}>
      <Popover opened={query !== null} position="bottom-start" width="target" shadow="md" trapFocus={false} returnFocus={false}>
        <Popover.Target>
          <Box>
            <Textarea
              {...props}
              ref={area}
              value={value.text}
              maxLength={maxLength}
              onChange={(e) => {
                const text = e.currentTarget.value;
                onChange({ text, mentions: value.mentions });
                readQuery(text, e.currentTarget.selectionStart ?? text.length);
              }}
              onKeyDown={onKeyDown}
              onBlur={() => setTimeout(() => setQuery(null), 150)}
              aria-autocomplete="list"
              aria-expanded={query !== null}
            />
          </Box>
        </Popover.Target>
        <Popover.Dropdown p={4}>
          <Text size="xs" c="dimmed" px={8} py={4}>{t('webStudioSkills.mention.title')}</Text>
          {isFetching && !options.length ? (
            <Group justify="center" p="sm"><Loader size="xs" /></Group>
          ) : !options.length ? (
            <Text size="sm" c="dimmed" px={8} py={6}>{t('webStudioSkills.mention.none')}</Text>
          ) : (
            <Stack gap={2} role="listbox" aria-label={t('webStudioSkills.mention.title')}>
              {options.map((p, i) => (
                <UnstyledButton
                  key={p.id}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(p)}
                  onMouseEnter={() => setActive(i)}
                  px={8}
                  py={6}
                  style={{
                    borderRadius: 6,
                    background: i === active ? cssVar.bg.hover : undefined,
                  }}
                >
                  <Group gap="sm" wrap="nowrap">
                    <Avatar src={p.imageUrl} radius="sm" size={36} alt="">
                      <IconPackage size={18} />
                    </Avatar>
                    <Text size="sm" lineClamp={1}>{p.name}</Text>
                  </Group>
                </UnstyledButton>
              ))}
            </Stack>
          )}
        </Popover.Dropdown>
      </Popover>
      {shown.length > 0 && (
        <Group gap={6} aria-label={t('webStudioSkills.mention.picked')}>
          {shown.map((m) => (
            <MentionChip
              key={m.id}
              mention={m}
              onRemove={() =>
                onChange({
                  text: value.text.split(`@${m.name}`).join(m.name),
                  mentions: value.mentions.filter((x) => x.id !== m.id),
                })
              }
            />
          ))}
        </Group>
      )}
    </Stack>
  );
}

/** One picked product as a chip (photo + name), with a remove button. */
export function MentionChip({ mention, onRemove }: { mention: StudioMention; onRemove?: () => void }) {
  const { t } = useT();
  const { data = [] } = useProductSearch(mention.name);
  const photo = data.find((p) => p.id === mention.id)?.imageUrl ?? null;
  return (
    <Paper withBorder radius="xl" px={4} py={2} bg={cssVar.bg.subtle}>
      <Group gap={6} wrap="nowrap">
        <Avatar src={photo} size={22} radius="xl" alt="">
          <IconPackage size={12} />
        </Avatar>
        <Text size="sm" fw={500} lineClamp={1} maw={200}>{mention.name}</Text>
        {onRemove && (
          <CloseButton size="sm" aria-label={t('webStudioSkills.mention.remove', { name: mention.name })} onClick={onRemove} />
        )}
      </Group>
    </Paper>
  );
}

/** A product badge with no actions (storyboard cards). */
export function ProductBadge({ name }: { name: string }) {
  return (
    <Badge variant="light" color="accent" size="xs" tt="none" leftSection={<IconPackage size={12} />} maw="100%">
      {name}
    </Badge>
  );
}
