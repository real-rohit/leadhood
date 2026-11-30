'use client';

import { useEffect, useState } from 'react';
import { useForm } from '@mantine/form';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { BusinessRulesService } from '@/services/business-rules.service';
import { OrganizationsService } from '@/services/organizations.service';
import { useAuthStore } from '@/store/auth.store';
import { notifications } from '@mantine/notifications';
import { Skeleton, Stack, Card, TextInput, Textarea, Button, Title, Text, Group, NumberInput, FileButton, Image, Avatar, Divider, SegmentedControl, Input } from '@mantine/core';
import { IconDeviceFloppy, IconUpload } from '@tabler/icons-react';
import { AiMagicBox } from './AiMagicBox';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { useT } from '@/i18n/app';

export default function BusinessProfilePage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [logoUploading, setLogoUploading] = useState(false);

  const { data: profile, isLoading } = useQuery({
    queryKey: ['business-profile'],
    queryFn: BusinessRulesService.getBusinessProfile,
  });

  const form = useForm({
    initialValues: {
      companyName: '',
      industry: '',
      description: '',
      targetAudience: '',
      agentIdentityName: '',
      agentPersona: '',
      toneOfVoice: '',
      advancedPrompt: '',
      aiPurpose: 'sales' as 'sales' | 'support',
    },
  });

  const { data: settings, isLoading: isSettingsLoading } = useQuery({
    queryKey: ['org-settings'],
    queryFn: OrganizationsService.getSettings,
  });

  const commerceForm = useForm({
    initialValues: {
      taxRate: 0,
      defaultCountryCode: '91',
    },
  });

  useEffect(() => {
    if (profile) {
      form.setValues({
        companyName: profile.companyName || '',
        industry: profile.industry || '',
        description: profile.description || '',
        targetAudience: profile.targetAudience || '',
        agentIdentityName: profile.agentIdentityName || '',
        agentPersona: profile.agentPersona || '',
        toneOfVoice: profile.toneOfVoice || '',
        advancedPrompt: profile.advancedPrompt || '',
        aiPurpose: profile.aiPurpose === 'support' ? 'support' : 'sales',
      });
    }
  }, [profile]);

  useEffect(() => {
    if (settings) {
      commerceForm.setValues({
        taxRate:
          settings.taxRate !== undefined ? Number(settings.taxRate) : 0,
        defaultCountryCode: String(settings.defaultCountryCode || '91').replace(
          /\D/g,
          '',
        ) || '91',
      });
    }
  }, [settings]);

  const updateMutation = useMutation({
    mutationFn: (values: typeof form.values) => BusinessRulesService.upsertBusinessProfile(values),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['business-profile'] }),
        queryClient.invalidateQueries({ queryKey: ['org-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['adminStats'] }),
        useAuthStore.getState().refreshProfile(),
      ]);
      notifications.show({ title: t('app.saved'), message: t('webAi.identity.savedMsg'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error?.message || t('webAi.identity.saveFailed'), color: 'danger' });
    }
  });

  const commerceUpdateMutation = useMutation({
    mutationFn: (newSettings: Record<string, any>) => OrganizationsService.updateSettings(newSettings),
    onSuccess: () => {
      notifications.show({ title: t('app.saved'), message: t('webAi.identity.commerceSaved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error?.message || t('webAi.identity.commerceSaveFailed'), color: 'danger' });
    }
  });

  // Stored as /api/media/file/... — load it from the backend, not this site.
  const logoUrl = resolvePublicMediaUrl(settings?.businessProfile?.logoUrl as string | undefined);

  const handleLogoUpload = async (file: File | null) => {
    if (!file) return;
    setLogoUploading(true);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      bytes.forEach((b) => {
        binary += String.fromCharCode(b);
      });
      await OrganizationsService.uploadLogo({
        fileName: file.name,
        mimeType: file.type || 'image/png',
        base64Data: btoa(binary),
      });
      await queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      notifications.show({
        title: t('webAi.identity.logoUpdated'),
        message: t('webAi.identity.logoUpdatedMsg'),
        color: 'success',
      });
    } catch (error: any) {
      notifications.show({
        title: t('webAi.identity.uploadFailed'),
        message: error?.message || t('webAi.identity.uploadFailedMsg'),
        color: 'danger',
      });
    } finally {
      setLogoUploading(false);
    }
  };

  if (isLoading || isSettingsLoading) {
    return (
      <Stack gap="md">
        <Skeleton height={40} width={200} />
        <Skeleton height={400} />
      </Stack>
    );
  }

  return (
    <div>
      <Title order={2} mb="xs">{t('webAi.identity.title')}</Title>
      <Text c="dimmed" size="sm" mb="xl">
        {t('webAi.identity.intro')}
      </Text>

      <AiMagicBox 
        type="profile"
        title={t('webAi.identity.magicTitle')}
        placeholder={t('webAi.identity.magicPlaceholder')}
        onGenerated={(data: any) => {
          form.setValues({
            companyName: data.companyName || form.values.companyName,
            industry: data.industry || form.values.industry,
            description: data.guidelines || form.values.description,
            targetAudience: data.targetAudience || form.values.targetAudience,
          });
        }}
        existingContent={form.values.description ? form.values : undefined}
      />

      <Card withBorder radius="md" padding="xl" shadow="sm">
        <form onSubmit={form.onSubmit((values) => updateMutation.mutate(values))}>
          <Stack gap="md">
            <Group align="flex-start">
              {logoUrl ? (
                <Image src={logoUrl} alt={t('webAi.identity.companyLogo')} w={72} h={72} fit="contain" radius="md" />
              ) : (
                <Avatar size={72} radius="md" color="primary">
                  {(form.values.companyName || 'C').charAt(0)}
                </Avatar>
              )}
              <Stack gap={6} style={{ flex: 1 }}>
                <Text fw={600} size="sm">{t('webAi.identity.companyLogo')}</Text>
                <Text size="xs" c="dimmed">
                  {t('webAi.identity.logoHint')}
                </Text>
                <FileButton onChange={handleLogoUpload} accept="image/png,image/jpeg,image/webp">
                  {(props) => (
                    <Button {...props} loading={logoUploading} leftSection={<IconUpload size={16} />} variant="light" w="fit-content">
                      {t('webAi.identity.uploadLogo')}
                    </Button>
                  )}
                </FileButton>
              </Stack>
            </Group>

            <TextInput
              label={t('webAi.identity.companyName')}
              description={t('webAi.identity.companyNameHint')}
              placeholder={t('webAi.identity.companyNamePh')}
              {...form.getInputProps('companyName')}
              required
            />

            <TextInput
              label={t('webAi.identity.industry')}
              description={t('webAi.identity.industryHint')}
              placeholder={t('webAi.identity.industryPh')}
              {...form.getInputProps('industry')}
              required
            />

            <Textarea
              label={t('webAi.identity.description')}
              description={t('webAi.identity.descriptionHint')}
              placeholder={t('webAi.identity.descriptionPh')}
              minRows={4}
              autosize
              {...form.getInputProps('description')}
            />

            <Textarea
              label={t('webAi.identity.audience')}
              description={t('webAi.identity.audienceHint')}
              placeholder={t('webAi.identity.audiencePh')}
              minRows={2}
              autosize
              {...form.getInputProps('targetAudience')}
            />

            <Divider label={t('webAi.identity.aiIdentity')} labelPosition="left" mt="md" />
            <Text size="xs" c="dimmed" mt={-8}>
              {t('webAi.identity.aiIdentityHint')}
            </Text>

            <Input.Wrapper
              label={t('webAi.identity.aiPurpose')}
              description={
                form.values.aiPurpose === 'support'
                  ? t('webAi.identity.aiPurposeSupportHint')
                  : t('webAi.identity.aiPurposeSalesHint')
              }
            >
              <SegmentedControl
                mt={6}
                data={[
                  { value: 'sales', label: t('webAi.identity.aiPurposeSales') },
                  { value: 'support', label: t('webAi.identity.aiPurposeSupport') },
                ]}
                {...form.getInputProps('aiPurpose')}
              />
            </Input.Wrapper>

            <TextInput
              label={t('webAi.identity.aiName')}
              description={t('webAi.identity.aiNameHint')}
              placeholder={t('webAi.identity.aiNamePh')}
              {...form.getInputProps('agentIdentityName')}
            />

            <TextInput
              label={t('webAi.identity.tone')}
              description={t('webAi.identity.toneHint')}
              placeholder={t('webAi.identity.tonePh')}
              {...form.getInputProps('toneOfVoice')}
            />

            <Textarea
              label={t('webAi.identity.persona')}
              description={t('webAi.identity.personaHint')}
              placeholder={t('webAi.identity.personaPh')}
              minRows={3}
              autosize
              {...form.getInputProps('agentPersona')}
            />

            <Textarea
              label={t('webAi.identity.advanced')}
              description={t('webAi.identity.advancedHint')}
              placeholder={t('webAi.identity.advancedPh')}
              minRows={3}
              autosize
              {...form.getInputProps('advancedPrompt')}
            />

            <Group justify="flex-end" mt="md">
              <Button
                type="submit"
                loading={updateMutation.isPending}
                leftSection={<IconDeviceFloppy size={16} />}
              >
                {t('webAi.identity.saveProfile')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Card>

      <Card withBorder radius="md" padding="xl" shadow="sm" mt="xl">
        <form
          onSubmit={commerceForm.onSubmit((values) =>
            commerceUpdateMutation.mutate({
              taxRate: values.taxRate,
              defaultCountryCode: values.defaultCountryCode,
            }),
          )}
        >
          <Stack gap="md">
            <Title order={4}>{t('webAi.identity.commerceTitle')}</Title>
            <Text size="sm" c="dimmed">{t('webAi.identity.commerceIntro')}</Text>
            
            <NumberInput
              label={t('webAi.identity.taxRate')}
              placeholder="18"
              min={0}
              max={100}
              suffix="%"
              {...commerceForm.getInputProps('taxRate')}
            />
            <TextInput
              label={t('webAi.identity.countryCode')}
              description={t('webAi.identity.countryCodeHint')}
              placeholder="91"
              maxLength={4}
              {...commerceForm.getInputProps('defaultCountryCode')}
            />
            <Group justify="flex-end" mt="md">
              <Button 
                color="info" 
                type="submit" 
                loading={commerceUpdateMutation.isPending}
                leftSection={<IconDeviceFloppy size={16} />}
              >
                {t('webAi.identity.saveCommerce')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Card>
    </div>
  );
}
