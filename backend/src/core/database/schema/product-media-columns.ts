import { customType } from 'drizzle-orm/pg-core';
import {
  productMediaListToKeys,
  productMediaListToUrls,
  productMediaToKey,
  productMediaToUrl,
} from '../../../infrastructure/storage/product-media-key.util.js';

/**
 * Product media columns: saved as storage keys, read as public links (see product-media-key.util).
 * Drizzle selects, inserts, updates and eq() go through these; raw SQL does not — map those rows
 * with productMediaToUrl / productMediaListToUrls.
 */

/** jsonb string[] of photo/video links (products.images / products.videos). */
export const productMediaList = customType<{
  data: string[];
  driverData: string;
}>({
  dataType: () => 'jsonb',
  toDriver: (value) => JSON.stringify(productMediaListToKeys(value)),
  fromDriver: (value) => {
    let parsed: unknown = value;
    if (typeof value === 'string') {
      try {
        parsed = JSON.parse(value);
      } catch {
        return value as unknown as string[];
      }
    }
    return productMediaListToUrls(parsed) as string[];
  },
});

/** text column holding one product photo/video link. */
export const productMediaLink = customType<{
  data: string;
  driverData: string;
}>({
  dataType: () => 'text',
  toDriver: (value) => productMediaToKey(value),
  fromDriver: (value) => productMediaToUrl(value),
});
