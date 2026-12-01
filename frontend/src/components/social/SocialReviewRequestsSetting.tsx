'use client';

import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NumberInput, Select, Stack, Switch, Text, Textarea } from '@mantine/core';
import { useT } from '@/i18n/app';
import api from '@/utils/api';
import type { ReviewRequestSettings } from '@/services/social.service';
import { useAuthStore } from '@/store/auth.store';

type TemplateRow = { id: string; name: string; language: string };

/** Settings: ask customers for a photo and a review a few days after a won deal (G2.4). */
export function SocialReviewRequestsSetting({
  value,
  saving,
  onChange,
}: {
  value: ReviewRequestSettings;
  saving: boolean;
  onChange: (next: Partial<ReviewRequestSettings>) => void;
}) {
  const { t } = useT();
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const [message, setMessage] = useState(value.message);
  useEffect(() => setMessage(value.message), [value.message]);
  const { data: templates } = useQuery<{ templates: TemplateRow[] }>({
    queryKey: ['whatsapp-templates-approved', orgId],
    queryFn: () => api.get(`/organizations/${orgId}/whatsapp-templates?status=APPROVED`),
    enabled: !!orgId && value.enabled,
  });

  return (
    <div>
      <Switch
        mt="lg"
        checked={value.enabled}
        disabled={saving}
        onChange={(e) => onChange({ enabled: e.currentTarget.checked })}
        label={t('webMore.social.reviewsSetting')}
        description={t('webMore.social.reviewsSettingHelp')}
      />
      {value.enabled && (
        <Stack gap="sm" mt="sm" ml={54} maw={480}>
          <NumberInput
            maw={200}
            min={1}
            max={30}
            label={t('webMore.social.reviewsDelay')}
            value={value.delayDays}
            onChange={(v) => {
              const days = Number(v);
              if (days >= 1 && days <= 30 && days !== value.delayDays) onChange({ delayDays: days });
            }}
          />
          <Textarea
            autosize
            minRows={3}
            maxLength={1000}
            label={t('webMore.social.reviewsMessage')}
            description={t('webMore.social.reviewsMessageHelp', {
              first_name: '{first_name}',
              business: '{business}',
              product: '{product}',
            })}
            value={message}
            onChange={(e) => setMessage(e.currentTarget.value)}
            onBlur={() => {
              if (message.trim() !== value.message) onChange({ message: message.trim() });
            }}
          />
          <Select
            clearable
            label={t('webMore.social.reviewsTemplate')}
            description={t('webMore.social.reviewsTemplateHelp')}
            placeholder={t('webMore.social.reviewsTemplateNone')}
            data={(templates?.templates ?? []).map((tpl) => ({
              value: tpl.id,
              label: `${tpl.name} (${tpl.language})`,
            }))}
            value={value.templateId}
            onChange={(id) => onChange({ templateId: id })}
          />
          <Text size="xs" c="dimmed">
            {t('webMore.social.reviewsHow')}
          </Text>
        </Stack>
      )}
    </div>
  );
}
