import type { DriveFileMetadata } from '../types/picklist';

export const DEFAULT_DRIVE_FOLDER_URL =
  'https://drive.google.com/drive/folders/13PncTdkXMnXw0Kuw9DY4K-AdrmtGYi8F?usp=sharing';

const KNOWN_IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'bmp',
  'tif',
  'tiff',
  'heic',
  'heif',
  'avif',
  'jfif',
  'svg',
  'ico',
  'raw',
  'psd',
]);

/**
 * Extracts the Google Drive folder ID from a full sharing link or raw ID.
 */
export function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch?.[1]) {
    return folderMatch[1];
  }

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch?.[1]) {
    return idParamMatch[1];
  }

  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Normalizes a SKU string for exact matching: trims surrounding whitespace and lowercases.
 */
export function normalizeSkuKey(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Strips the image file extension (only if it is a recognized image extension)
 * and trims surrounding whitespace. Preserves dots inside SKU codes such as "5.5".
 */
export function stripImageExtension(filename: string): string {
  const trimmed = filename.trim();
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot > 0) {
    const ext = trimmed.slice(lastDot + 1).trim().toLowerCase();
    if (KNOWN_IMAGE_EXTENSIONS.has(ext)) {
      return trimmed.slice(0, lastDot).trim();
    }
  }
  return trimmed;
}

/**
 * Strictly matches a Google Drive filename against a target SKU:
 * - Exact SKU match only (never returns another SKU's image)
 * - Ignores image file extension
 * - Ignores uppercase/lowercase differences
 * - Ignores extra spaces around the SKU or filename
 */
export function isExactSkuFilenameMatch(driveFileName: string, targetSku: string): boolean {
  const normalizedTarget = normalizeSkuKey(targetSku);
  if (!normalizedTarget) return false;

  const baseName = stripImageExtension(driveFileName);
  if (normalizeSkuKey(baseName) === normalizedTarget) {
    return true;
  }

  if (normalizeSkuKey(driveFileName) === normalizedTarget) {
    return true;
  }

  return false;
}

function escapeDriveQueryString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export class DriveAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveAuthError';
  }
}

interface DriveListResponse {
  files?: DriveFileMetadata[];
  nextPageToken?: string;
  error?: {
    code?: number;
    message?: string;
  };
}

async function listDriveFiles(
  query: string,
  accessToken: string,
  pageSize = 1000,
  pageToken?: string,
): Promise<DriveListResponse> {
  const params = new URLSearchParams({
    q: query,
    pageSize: String(pageSize),
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,thumbnailLink,imageMediaMetadata(width,height))',
  });

  if (pageToken) {
    params.set('pageToken', pageToken);
  }

  const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (response.status === 401) {
    throw new DriveAuthError('Your Google session expired. Please sign in again to access Drive.');
  }

  const payload = (await response.json()) as DriveListResponse;

  if (!response.ok) {
    throw new Error(
      payload.error?.message || `Google Drive request failed (HTTP ${response.status}).`,
    );
  }

  return payload;
}

export interface DriveFolderIndex {
  folderId: string;
  totalImageCount: number;
  byNormalizedKey: Map<string, DriveFileMetadata>;
  indexedAt: number;
}

// In-memory folder index cache keyed by folderId
const folderIndexCache = new Map<string, DriveFolderIndex>();

export function clearDriveFolderCache(folderId?: string): void {
  if (folderId) {
    folderIndexCache.delete(folderId);
  } else {
    folderIndexCache.clear();
  }
}

/**
 * Indexes all image files in the target Google Drive folder once in memory,
 * keyed strictly by normalized exact SKU filename (ignoring extension, case, and outer spaces).
 */
export async function getDriveFolderIndex(
  folderId: string,
  accessToken: string,
  forceRefresh = false,
): Promise<DriveFolderIndex> {
  if (!forceRefresh) {
    const cached = folderIndexCache.get(folderId);
    if (cached) {
      return cached;
    }
  }

  const escapedFolderId = escapeDriveQueryString(folderId);
  const query = `'${escapedFolderId}' in parents and trashed = false and mimeType contains 'image/'`;

  const byNormalizedKey = new Map<string, DriveFileMetadata>();
  let totalImageCount = 0;
  let pageToken: string | undefined;
  let pagesScanned = 0;
  const maxPages = 20; // Up to 20,000 image files

  do {
    const pageRes = await listDriveFiles(query, accessToken, 1000, pageToken);
    const files = pageRes.files ?? [];
    totalImageCount += files.length;

    for (const file of files) {
      const baseKey = normalizeSkuKey(stripImageExtension(file.name));
      if (baseKey && !byNormalizedKey.has(baseKey)) {
        byNormalizedKey.set(baseKey, file);
      }
      const rawKey = normalizeSkuKey(file.name);
      if (rawKey && !byNormalizedKey.has(rawKey)) {
        byNormalizedKey.set(rawKey, file);
      }
    }

    pageToken = pageRes.nextPageToken;
    pagesScanned += 1;
  } while (pageToken && pagesScanned < maxPages);

  const index: DriveFolderIndex = {
    folderId,
    totalImageCount,
    byNormalizedKey,
    indexedAt: Date.now(),
  };

  folderIndexCache.set(folderId, index);
  return index;
}

/**
 * Strictly resolves a SKU against an indexed Drive folder.
 * Returns null if no exact filename match exists (never returns another SKU's image).
 */
export function lookupExactSkuInIndex(
  sku: string,
  index: DriveFolderIndex,
): DriveFileMetadata | null {
  const key = normalizeSkuKey(sku);
  if (!key) return null;

  const candidate = index.byNormalizedKey.get(key);
  if (!candidate) return null;

  // Double-verify with strict filename predicate
  return isExactSkuFilenameMatch(candidate.name, sku) ? candidate : null;
}

/**
 * Downloads the exact unmodified original full-resolution image binary via Google Drive API `alt=media`.
 */
export async function downloadOriginalImageBlob(
  fileId: string,
  accessToken: string,
): Promise<{ blobUrl: string; byteSize: number; mimeType: string }> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId,
  )}?alt=media&supportsAllDrives=true`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (response.status === 401) {
    throw new DriveAuthError('Your Google session expired. Please sign in again to load the image.');
  }

  if (!response.ok) {
    throw new Error(
      `Failed to download original image from Google Drive (HTTP ${response.status}).`,
    );
  }

  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);

  return {
    blobUrl,
    byteSize: blob.size,
    mimeType: blob.type || 'image/jpeg',
  };
}

export function formatByteSize(bytes?: number | string): string {
  const numeric = typeof bytes === 'string' ? parseInt(bytes, 10) : bytes;
  if (!numeric || Number.isNaN(numeric) || numeric <= 0) return '—';
  if (numeric < 1024) return `${numeric} B`;
  if (numeric < 1024 * 1024) return `${(numeric / 1024).toFixed(1)} KB`;
  return `${(numeric / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Public thumbnail URL for shared Google Drive files (used on phones and restored sessions).
 */
export function getPublicDriveThumbnailUrl(fileId: string): string {
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w320`;
}

/**
 * Alternate public thumbnail URL using Googleusercontent CDN.
 */
export function getPublicDriveThumbnailFallbackUrl(fileId: string): string {
  return `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w320`;
}

/**
 * Full original-resolution public URL (`=s0` returns original dimensions without downscaling).
 */
export function getPublicDriveFullResUrl(fileId: string): string {
  return `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=s0`;
}

/**
 * High-resolution fallback URL if `=s0` is blocked on a specific mobile browser.
 */
export function getPublicDriveFullResFallbackUrl(fileId: string): string {
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w4000`;
}

export function getDriveFileViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

