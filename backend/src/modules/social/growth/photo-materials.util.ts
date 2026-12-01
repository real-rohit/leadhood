import type { Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import type { StorageService } from '../../../infrastructure/storage/storage.service.js';
import type { MarketingMaterialsService } from '../../marketing-materials/marketing-materials.service.js';

export interface PhotoRef {
  storageKey: string;
  mimeType?: string | null;
  fileName?: string | null;
}

/**
 * Copy stored photos into the marketing library (public, JPEG) so Meta can fetch them.
 * They are inactive, so the sales AI never sends them to customers on its own.
 * Photos that can't be read are skipped; returns the new material ids.
 */
export async function photosToMaterials(
  deps: {
    storage: StorageService;
    materials: MarketingMaterialsService;
    logger: Logger;
  },
  organizationId: string,
  photos: PhotoRef[],
  info: { name: string; description: string; tag: string },
): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, ref] of photos.entries()) {
    try {
      const obj = await deps.storage.readObject(ref.storageKey);
      const buffer =
        obj?.buffer ?? (obj?.path ? await readFile(obj.path) : null);
      if (!buffer?.length) continue;
      const material = await deps.materials.create(organizationId, null, {
        name: `${info.name}${i ? ` (${i + 1})` : ''}`.slice(0, 200),
        description: info.description.slice(0, 500),
        tags: [info.tag],
        isActive: false,
        fileName: ref.fileName || `photo-${i + 1}.jpg`,
        mimeType: ref.mimeType || obj?.mimeType || 'image/jpeg',
        fileData: buffer.toString('base64'),
      });
      ids.push(material.id);
    } catch (err) {
      deps.logger.warn(
        `Photo skipped (${ref.storageKey}): ${(err as Error).message}`,
      );
    }
  }
  return ids;
}
