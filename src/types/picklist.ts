export interface PicklistRow {
  rowId: string;
  serialNo: number;
  sku: string;
  itemName: string;
  brand: string;
  qty: string;
  pageNumber: number;
}

export interface ParsedPicklist {
  fileName: string;
  pageCount: number;
  rows: PicklistRow[];
  /** Exact creation date & time extracted from the PDF document metadata */
  pdfCreatedAt?: string;
}

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
  imageMediaMetadata?: {
    width?: number;
    height?: number;
  };
}

export type SkuMatchStatus = 'idle' | 'searching' | 'matched' | 'not_found' | 'error';

export type SelectionMode = 'manual' | 'all';

export interface SkuMatchResult {
  rowId: string;
  sku: string;
  status: SkuMatchStatus;
  file?: DriveFileMetadata;
  /** Lightweight thumbnail preview URL for the picklist Image column */
  thumbnailUrl?: string;
  /** Object URL or full-resolution public URL pointing to the unmodified original image */
  originalImageUrl?: string;
  /** Loading state while downloading the original full-resolution binary on click */
  isLoadingOriginal?: boolean;
  /** Error while loading the original full-resolution binary */
  originalLoadError?: string;
  /** Byte size of the original image */
  originalByteSize?: number;
  /** Verified natural dimensions populated once the browser decodes the original image */
  naturalWidth?: number;
  naturalHeight?: number;
  errorMessage?: string;
  requiresReauth?: boolean;
}

export interface StoredPicklistItem {
  rowId: string;
  serialNo: number;
  sku: string;
  itemName: string;
  brand: string;
  qty: string;
  pageNumber: number;
  matchStatus: 'idle' | 'matched' | 'not_found';
  driveFileId: string;
  driveFileName: string;
  mimeType: string;
  fileSize: number;
  imageWidth: number;
  imageHeight: number;
}

export interface SavedPicklistSummary {
  id: string;
  ownerId: string;
  fileName: string;
  pdfCreatedAt?: string;
  pageCount: number;
  totalRows: number;
  chunkCount: number;
  matchedCount: number;
  notFoundCount: number;
  folderId: string;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface LoadedPicklistSnapshot {
  summary: SavedPicklistSummary;
  rows: PicklistRow[];
  matchResults: Record<string, SkuMatchResult>;
}

export interface SupplierCatalogEntry {
  sku: string;
  category: string;
  supplier: string;
  brand: string;
}

export interface SupplierCatalog {
  fileName: string;
  uploadedAtMs: number;
  totalRows: number;
  entries: SupplierCatalogEntry[];
  /** Lookup map keyed by normalized lowercase trimmed SKU */
  bySkuKey: Record<string, SupplierCatalogEntry>;
}

export interface ResolvedSkuMeta {
  category: string;
  supplier: string;
  brand: string;
  source: 'csv' | 'pattern' | 'fallback';
}
