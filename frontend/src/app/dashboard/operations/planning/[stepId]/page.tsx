'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import { Box } from '@mantine/core';
import { PlanList } from '@/components/task-engine/planning/PlanList';

/** One "To plan" list: pick items, then plan them onto a day. */
export default function PlanningListPage() {
  const { stepId } = useParams<{ stepId: string }>();
  return (
    <Box maw={900} mx="auto">
      <PlanList stepId={stepId} />
    </Box>
  );
}
