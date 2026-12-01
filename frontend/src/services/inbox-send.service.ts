import api from '@/utils/api';
import { toOutboundImageRef } from '@/utils/media-storage-key';
import { isProductVideoUrl } from '@/utils/product-media';

export type InboxRecipient = {
  id: string;
  customerPhone?: string | null;
  customerName?: string | null;
  leadName?: string | null;
  status?: string;
  lastMessageAt?: string | null;
  lastMessage?: { content?: string | null; senderType?: string | null } | null;
  assignedUserName?: string | null;
};

export type ProductSendItem = {
  id: string;
  name: string;
  description?: string | null;
  basePrice?: string | number | null;
  currency?: string | null;
  images?: string[] | null;
  videos?: string[] | null;
  imageUrl?: string | null;
};

function productPhotoUrls(product: ProductSendItem): string[] {
  const raw = [
    ...(product.images || []),
    ...(product.videos || []),
    ...(product.imageUrl ? [product.imageUrl] : []),
  ].filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
  const photos = raw.filter((u) => !isProductVideoUrl(u));
  const videos = raw.filter((u) => isProductVideoUrl(u));
  return [...new Set([...photos, ...videos])];
}

export function formatProductPrice(product: ProductSendItem): string {
  const price = Number(product.basePrice ?? 0);
  if (!Number.isFinite(price) || price <= 0) return 'Price on Request';
  const currency = product.currency || 'INR';
  const isWhole = Math.floor(price) === price;
  return `${currency} ${isWhole ? price.toLocaleString() : price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

/** Mobile products listing caption: name + price + description. */
export function buildProductCaption(
  product: ProductSendItem,
  includeDetails = true,
  includeName = true,
): string {
  const lines: string[] = [];
  if (includeName) lines.push(product.name);
  if (includeDetails) {
    lines.push(formatProductPrice(product));
    const desc = (product.description || '').trim();
    if (desc) lines.push(desc);
  }
  return lines.join('\n').trim();
}

/**
 * Image selection parity with mobile:
 * - Multiple products → first photo only each
 * - Single product → chosen photos (or all if none chosen)
 */
export function resolveProductImageRefs(
  product: ProductSendItem,
  selectedIds: string[],
  chosenImagesByProductId?: Record<string, string[]>,
): string[] {
  const all = productPhotoUrls(product);
  if (all.length === 0) return [];

  if (selectedIds.length > 1) {
    return all.slice(0, 1);
  }

  const chosen = chosenImagesByProductId?.[product.id];
  if (chosen && chosen.length > 0) {
    return chosen.filter((u) => all.includes(u));
  }
  return all;
}

export const InboxSendService = {
  listOpenConversations: (limit = 40, search?: string) =>
    api.get<{ items?: InboxRecipient[] } | InboxRecipient[]>(
      '/inbox/conversations',
      {
        status: 'open',
        limit,
        offset: 0,
        ...(search?.trim() ? { search: search.trim() } : {}),
      },
    ),

  sendTextMessage: async (
    conversationId: string,
    content: string,
    providerInstanceId?: string,
  ) => {
    return api.post(`/inbox/conversations/${conversationId}/messages`, {
      content,
      ...(providerInstanceId ? { providerInstanceId } : {}),
    });
  },

  sendProductMessage: async (
    conversationId: string,
    opts: {
      caption: string;
      imageRefs: string[];
      providerInstanceId?: string;
      /** Saved on the message: the inbox shows the team the vendor of a vendor product. */
      productId?: string;
    },
  ) => {
    const images = opts.imageRefs.map(toOutboundImageRef);
    const content = JSON.stringify({
      message: opts.caption,
      images,
      documents: [],
    });
    return api.post(`/inbox/conversations/${conversationId}/messages`, {
      content,
      ...(opts.providerInstanceId
        ? { providerInstanceId: opts.providerInstanceId }
        : {}),
      ...(opts.productId ? { productIds: [opts.productId] } : {}),
    });
  },
};

export function normalizeConversationList(
  data: { items?: InboxRecipient[] } | InboxRecipient[] | null | undefined,
): InboxRecipient[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.items)) return data.items;
  return [];
}

export { productPhotoUrls };
