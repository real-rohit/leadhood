'use client';

import { Stack } from '@mantine/core';
import { IconDeviceMobile } from '@tabler/icons-react';
import MobileAppPolicyCard from '../MobileAppPolicyCard';
import MobileAppReleaseCard from '../MobileAppReleaseCard';
import { PageHeader } from '../components/ui';

export default function MobileAppPage() {
  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconDeviceMobile size={22} />}
        title="Mobile app"
        description="One app binary serves every organization: control which builds may open and publish new releases."
      />
      <MobileAppPolicyCard />
      <MobileAppReleaseCard />
    </Stack>
  );
}
