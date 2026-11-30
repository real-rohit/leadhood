export type StorageProvider = 's3' | 'local';

export interface StorageUploadResult {
  key: string;
  publicUrl: string;
  provider: StorageProvider;
  mimeType?: string;
  sizeBytes: number;
}

export interface StorageObjectRef {
  key: string;
  publicUrl: string;
  provider: StorageProvider;
}

export interface StoredObjectInfo {
  key: string;
  sizeBytes: number;
  lastModified: Date;
}

/** One uploaded part of a multipart upload (part numbers start at 1). */
export interface StorageMultipartPart {
  partNumber: number;
  etag: string;
}
