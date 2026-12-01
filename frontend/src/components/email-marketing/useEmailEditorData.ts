'use client';

import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import type { Overview } from './types';

/** Overview (merge fields, senders, permissions) + products for the products block. */
export function useEmailEditorData() {
  const overview = useQuery<Overview>({ queryKey: ['email-overview'], queryFn: () => api.get('/v1/email-marketing/overview') });
  const products = useQuery<{ items?: Array<{ id: string; name: string }> }>({
    queryKey: ['email-products'],
    queryFn: () => api.get('/products', { limit: 100, isActive: true }),
    staleTime: 5 * 60_000,
  });
  return {
    overview,
    mergeFields: overview.data?.mergeFields || ['first_name', 'name', 'email', 'company', 'business_name'],
    productOptions: (products.data?.items || []).map((p) => ({ value: p.id, label: p.name })),
  };
}
