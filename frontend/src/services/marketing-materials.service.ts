import api from '@/utils/api';

export type MarketingMaterial = {
  id: string;
  name: string;
  description: string;
  mediaType: 'image' | 'video';
  url: string;
  storageKey: string | null;
  fileName: string | null;
  mimeType: string | null;
  fileSize: number | null;
  tags: string[];
  isActive: boolean;
  sendCount: number;
  lastSentAt: string | null;
  createdAt: string;
};

export type MarketingMaterialInput = {
  name: string;
  description?: string;
  tags?: string[];
  isActive?: boolean;
};

export const MarketingMaterialsService = {
  list: () => api.get<MarketingMaterial[]>('/marketing-materials'),
  create: (
    data: MarketingMaterialInput & { fileName: string; mimeType: string; fileData: string },
    onProgress?: (percent: number) => void,
  ) =>
    api.post<MarketingMaterial>('/marketing-materials', data, {
      onUploadProgress: (e: { loaded: number; total?: number }) =>
        onProgress?.(e.total ? Math.round((e.loaded / e.total) * 100) : 0),
    }),
  update: (id: string, data: Partial<MarketingMaterialInput>) =>
    api.patch<MarketingMaterial>(`/marketing-materials/${id}`, data),
  remove: (id: string) => api.delete<{ success: boolean }>(`/marketing-materials/${id}`),
  /** Inbox: send into a chat (agents only in chats they can access). */
  send: (
    id: string,
    data: { conversationId: string; message?: string; providerInstanceId?: string | null },
  ) =>
    api.post(`/marketing-materials/${id}/send`, {
      conversationId: data.conversationId,
      ...(data.message?.trim() ? { message: data.message.trim() } : {}),
      ...(data.providerInstanceId ? { providerInstanceId: data.providerInstanceId } : {}),
    }),
};
