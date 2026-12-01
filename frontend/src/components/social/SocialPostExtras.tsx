'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Badge,
  CloseButton,
  Group,
  Loader,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Textarea,
  UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconSearch, IconShoppingBag } from '@tabler/icons-react';
import { SocialPlacement, SocialProductTag, SocialService } from '@/services/social.service';
import { useT } from '@/i18n/app';

export const PRODUCT_TAGS_MAX = 5;
export const FIRST_COMMENT_MAX = 2200;

export type PostExtras = {
  placement: SocialPlacement;
  firstComment: string;
  productTags: SocialProductTag[];
};

export const EMPTY_POST_EXTRAS: PostExtras = { placement: 'feed', firstComment: '', productTags: [] };

/** Product tags from the Instagram shop; explains itself when the account has no shop. */
function ProductTagPicker({
  instanceId,
  value,
  onChange,
}: {
  instanceId: string;
  value: SocialProductTag[];
  onChange: (tags: SocialProductTag[]) => void;
}) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [debounced] = useDebouncedValue(query.trim(), 350);
  const { data: status, isLoading } = useQuery({
    queryKey: ['social-shopping-status', instanceId],
    queryFn: () => SocialService.shopping.status(instanceId),
    staleTime: 10 * 60_000,
  });
  const shop = status?.accounts[0];
  const eligible = Boolean(shop?.eligible);
  const { data: found, isFetching, error } = useQuery({
    queryKey: ['social-shopping-products', instanceId, debounced],
    queryFn: () => SocialService.shopping.products({ q: debounced || undefined, instanceId }),
    enabled: eligible && debounced.length >= 2,
    staleTime: 60_000,
  });

  if (isLoading) {
    return (
      <Group gap="xs">
        <Loader size="xs" />
        <Text size="xs" c="dimmed">
          {t('webSocialSuite.tags.checking')}
        </Text>
      </Group>
    );
  }
  if (!eligible) {
    return (
      <Alert color="gray" variant="light" icon={<IconShoppingBag size={16} />} title={t('webSocialSuite.tags.noShopTitle')}>
        <Text size="xs">{shop?.reason || t('webSocialSuite.tags.noShopText')}</Text>
      </Alert>
    );
  }
  const full = value.length >= PRODUCT_TAGS_MAX;
  const picked = new Set(value.map((v) => v.productId));
  return (
    <Stack gap="xs">
      {value.length > 0 && (
        <Group gap={6}>
          {value.map((tag) => (
            <Badge
              key={tag.productId}
              variant="light"
              size="lg"
              style={{ textTransform: 'none' }}
              rightSection={
                <CloseButton
                  size="xs"
                  aria-label={t('webSocialSuite.tags.remove')}
                  onClick={() => onChange(value.filter((v) => v.productId !== tag.productId))}
                />
              }
            >
              {tag.name || tag.productId}
            </Badge>
          ))}
        </Group>
      )}
      <TextInput
        size="sm"
        leftSection={<IconSearch size={14} />}
        rightSection={isFetching ? <Loader size="xs" /> : null}
        placeholder={full ? t('webSocialSuite.tags.full', { n: PRODUCT_TAGS_MAX }) : t('webSocialSuite.tags.search')}
        disabled={full}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      {error && (
        <Text size="xs" c="red">
          {(error as Error).message}
        </Text>
      )}
      {!full && debounced.length >= 2 && found && (
        <Paper withBorder radius="md" p={4}>
          {found.products.length === 0 ? (
            <Text size="xs" c="dimmed" p="xs">
              {t('webSocialSuite.tags.none')}
            </Text>
          ) : (
            <Stack gap={0}>
              {found.products.slice(0, 8).map((p) => {
                const disabled = !p.taggable || picked.has(p.productId);
                return (
                  <UnstyledButton
                    key={p.productId}
                    disabled={disabled}
                    p={6}
                    style={{ opacity: disabled ? 0.5 : 1, borderRadius: 6 }}
                    onClick={() => {
                      onChange([...value, { productId: p.productId, name: p.name }]);
                      setQuery('');
                    }}
                  >
                    <Group gap="xs" wrap="nowrap">
                      <Avatar src={p.imageUrl} size="sm" radius="sm" />
                      <Text size="sm" lineClamp={1} style={{ flex: 1 }}>
                        {p.name}
                      </Text>
                      {!p.taggable && (
                        <Badge size="xs" color="orange" variant="light">
                          {t('webSocialSuite.tags.notApproved')}
                        </Badge>
                      )}
                      {p.crmProductId && (
                        <Badge size="xs" color="teal" variant="light">
                          {t('webSocialSuite.tags.inCatalog')}
                        </Badge>
                      )}
                    </Group>
                  </UnstyledButton>
                );
              })}
            </Stack>
          )}
        </Paper>
      )}
      <Text size="xs" c="dimmed">
        {t('webSocialSuite.tags.help')}
      </Text>
    </Stack>
  );
}

/**
 * Extra post options for Facebook and Instagram: where it goes (feed / story / reel), a first
 * comment, and Instagram shop product tags.
 */
export function SocialPostExtras({
  value,
  onChange,
  hasMeta,
  instagramInstanceId,
}: {
  value: PostExtras;
  onChange: (next: PostExtras) => void;
  /** A Facebook Page or Instagram account is picked. */
  hasMeta: boolean;
  /** The first picked Instagram account, when one is picked. */
  instagramInstanceId: string | null;
}) {
  const { t } = useT();
  if (!hasMeta) return null;
  const story = value.placement === 'story';
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="sm">
        <div>
          <Text size="sm" fw={500} mb={4}>
            {t('webSocialSuite.extras.placement')}
          </Text>
          <SegmentedControl
            size="xs"
            value={value.placement}
            onChange={(v) => onChange({ ...value, placement: v as SocialPlacement })}
            data={[
              { value: 'feed', label: t('webSocialSuite.extras.feed') },
              { value: 'reel', label: t('webSocialSuite.extras.reel') },
              { value: 'story', label: t('webSocialSuite.extras.story') },
            ]}
          />
          <Text size="xs" c="dimmed" mt={4}>
            {value.placement === 'feed'
              ? t('webSocialSuite.extras.feedHelp')
              : value.placement === 'reel'
                ? t('webSocialSuite.extras.reelHelp')
                : t('webSocialSuite.extras.storyHelp')}
          </Text>
        </div>

        {!story && (
          <Textarea
            label={t('webSocialSuite.extras.firstComment')}
            description={t('webSocialSuite.extras.firstCommentHelp')}
            placeholder={t('webSocialSuite.extras.firstCommentPlaceholder')}
            autosize
            minRows={1}
            maxRows={5}
            maxLength={FIRST_COMMENT_MAX}
            value={value.firstComment}
            onChange={(e) => onChange({ ...value, firstComment: e.currentTarget.value })}
          />
        )}

        {!story && instagramInstanceId && (
          <div>
            <Text size="sm" fw={500} mb={4}>
              {t('webSocialSuite.tags.title')}
            </Text>
            <ProductTagPicker
              instanceId={instagramInstanceId}
              value={value.productTags}
              onChange={(productTags) => onChange({ ...value, productTags })}
            />
          </div>
        )}
      </Stack>
    </Paper>
  );
}
