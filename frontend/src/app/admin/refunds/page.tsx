'use client';

import { Alert, Stack } from '@mantine/core';
import { IconInfoCircle, IconReceiptRefund } from '@tabler/icons-react';
import { PageHeader } from '../components/ui';
import { RazorpayWalletCard } from './RazorpayWalletCard';

/**
 * Plans are not refundable (every country), so there are no refund requests to decide. This page
 * keeps the Razorpay balance that pays the automatic corrections.
 */
export default function RazorpayWalletPage() {
  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconReceiptRefund size={22} />}
        title="Razorpay wallet"
        description="The balance Razorpay pays automatic corrections from, and where to top it up."
      />
      <Alert variant="light" color="info" icon={<IconInfoCircle size={18} />}>
        Plans and AI credit packs are not refundable: a customer can cancel, and the plan runs to the end of the paid
        period. Money only goes back by itself for a double charge, a renewal charged after a cancel, and the unused
        days of the old plan on an upgrade.
      </Alert>
      <RazorpayWalletCard />
    </Stack>
  );
}
