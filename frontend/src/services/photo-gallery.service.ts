import api from '@/utils/api';

export interface GalleryPhoto {
  messageId: string;
  conversationId: string;
  storageKey: string | null;
  mediaUrl: string | null;
  mimeType: string | null;
  createdAt: string;
  customerPhone: string;
  leadId: string | null;
  leadName: string | null;
  leadPhone: string | null;
  leadCompany: string | null;
  stageId: string | null;
  stageName: string | null;
}

export interface GalleryListResponse {
  items: GalleryPhoto[];
  total: number;
  limit: number;
  offset: number;
}

export interface GalleryListQuery {
  search?: string;
  limit?: number;
  offset?: number;
  startDate?: string;
  endDate?: string;
  stageId?: string;
  assignedUserId?: string;
  priority?: string;
  tag?: string;
  instanceId?: string;
  segmentId?: string;
  engagementStatusId?: string;
  intentId?: string;
  nurtureDeliveryState?: string;
  filters?: string;
}

export const PhotoGalleryService = {
  list: (query: GalleryListQuery = {}) =>
    api.get<GalleryListResponse>(
      '/inbox/photo-gallery',
      query as Record<string, unknown>,
    ),
};

export default PhotoGalleryService;
