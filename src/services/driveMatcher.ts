import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from './googleAuth';
import type { DriveFileMetadata } from '../types/picklist';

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

const DRIVE_FOLDER_INDEX_STORAGE_KEY = 'picklist_drive_folder_index_v1';
const CLOUD_FOLDER_CHUNK_SIZE = 200;
const CLOUD_FOLDER_MAX_CHUNKS = 50;
const CLOUD_FOLDER_MAX_FILES = CLOUD_FOLDER_CHUNK_SIZE * CLOUD_FOLDER_MAX_CHUNKS;

interface PersistedDriveFileRecord {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  w?: number;
  h?: number;
}

interface PersistedDriveFolderPayload {
  folderId: string;
  indexedAt: number;
  files: PersistedDriveFileRecord[];
}

// In-memory folder index cache keyed by folderId
const folderIndexCache = new Map<string, DriveFolderIndex>();

function sanitizeFolderId(folderId: string): string {
  return folderId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

function buildFolderIndex(
  folderId: string,
  files: DriveFileMetadata[],
  indexedAt: number,
): DriveFolderIndex {
  const byNormalizedKey = new Map<string, DriveFileMetadata>();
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
  return {
    folderId,
    totalImageCount: files.length,
    byNormalizedKey,
    indexedAt,
  };
}

function toCompactRecords(files: DriveFileMetadata[]): PersistedDriveFileRecord[] {
  return files.slice(0, CLOUD_FOLDER_MAX_FILES).map((file) => ({
    id: file.id.slice(0, 128),
    name: file.name.slice(0, 256),
    mimeType: (file.mimeType || 'image/jpeg').slice(0, 80),
    ...(file.size ? { size: String(file.size).slice(0, 32) } : {}),
    ...(file.imageMediaMetadata?.width ? { w: Math.round(file.imageMediaMetadata.width) } : {}),
    ...(file.imageMediaMetadata?.height ? { h: Math.round(file.imageMediaMetadata.height) } : {}),
  }));
}

function fromCompactRecords(records: PersistedDriveFileRecord[]): DriveFileMetadata[] {
  return records
    .filter((item) => Boolean(item?.id && item?.name))
    .map((item) => ({
      id: String(item.id),
      name: String(item.name),
      mimeType: String(item.mimeType || 'image/jpeg'),
      size: item.size ? String(item.size) : undefined,
      imageMediaMetadata:
        item.w && item.h ? { width: Number(item.w), height: Number(item.h) } : undefined,
    }));
}

function savePersistedDriveFolderIndex(
  folderId: string,
  files: DriveFileMetadata[],
  indexedAt: number,
): void {
  try {
    const payload: PersistedDriveFolderPayload = {
      folderId,
      indexedAt,
      files: toCompactRecords(files),
    };
    window.localStorage.setItem(DRIVE_FOLDER_INDEX_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota or private-mode errors
  }
}

function loadPersistedDriveFolderIndex(folderId: string): DriveFolderIndex | null {
  try {
    const raw = window.localStorage.getItem(DRIVE_FOLDER_INDEX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedDriveFolderPayload;
    if (!parsed || parsed.folderId !== folderId || !Array.isArray(parsed.files)) {
      return null;
    }
    const files = fromCompactRecords(parsed.files);
    const index = buildFolderIndex(folderId, files, parsed.indexedAt || Date.now());
    folderIndexCache.set(folderId, index);
    return index;
  } catch {
    return null;
  }
}

function buildOwnerFolderDocId(ownerId: string, folderId: string): string {
  const safeOwner = sanitizeFolderId(ownerId);
  const safeFolder = sanitizeFolderId(folderId);
  if (!safeOwner || !safeFolder) return '';
  return `${safeOwner}_${safeFolder}`.slice(0, 128);
}

/**
 * Loads the signed-in owner's private cloud-synced Drive SKU folder index from Firestore.
 * Strictly isolated per Firebase Auth UID — never reads another user's folder catalog.
 */
export async function loadCloudDriveFolderIndex(
  ownerId: string | null | undefined,
  folderId: string,
): Promise<DriveFolderIndex | null> {
  if (!ownerId) return null;
  const safeId = sanitizeFolderId(folderId);
  const docId = buildOwnerFolderDocId(ownerId, folderId);
  if (!safeId || !docId) return null;

  try {
    const parentSnap = await getDoc(doc(db, 'driveFolders', docId));
    if (!parentSnap.exists()) return null;

    const data = parentSnap.data();
    if (data.ownerId !== ownerId || data.folderId !== safeId) return null;

    const chunkCount = Math.max(
      0,
      Math.min(CLOUD_FOLDER_MAX_CHUNKS, Number(data.chunkCount || 0)),
    );

    const allRecords: PersistedDriveFileRecord[] = [];
    if (chunkCount > 0) {
      const chunkSnaps = await Promise.all(
        Array.from({ length: chunkCount }, (_, index) =>
          getDoc(doc(db, 'driveFolders', docId, 'chunks', `chunk_${index}`)),
        ),
      );
      for (const snap of chunkSnaps) {
        if (!snap.exists()) continue;
        const chunkData = snap.data();
        if (Array.isArray(chunkData.files)) {
          allRecords.push(...(chunkData.files as PersistedDriveFileRecord[]));
        }
      }
    }

    const files = fromCompactRecords(allRecords);
    const updatedAtMs =
      data.updatedAt && typeof data.updatedAt.toMillis === 'function'
        ? data.updatedAt.toMillis()
        : Date.now();
    const index = buildFolderIndex(safeId, files, updatedAtMs);
    folderIndexCache.set(safeId, index);
    savePersistedDriveFolderIndex(safeId, files, updatedAtMs);
    return index;
  } catch {
    return null;
  }
}

/**
 * Saves the Drive SKU filename catalog to Firestore strictly under the signed-in owner's
 * isolated document (`<ownerId>_<folderId>`) so no other user can ever access it.
 */
export async function saveCloudDriveFolderIndex(
  ownerId: string,
  folderId: string,
  files: DriveFileMetadata[],
): Promise<void> {
  const safeId = sanitizeFolderId(folderId);
  const docId = buildOwnerFolderDocId(ownerId, folderId);
  if (!safeId || !docId || !ownerId) return;

  const compact = toCompactRecords(files);
  const chunkCount =
    compact.length === 0
      ? 0
      : Math.min(CLOUD_FOLDER_MAX_CHUNKS, Math.ceil(compact.length / CLOUD_FOLDER_CHUNK_SIZE));
  const parentRef = doc(db, 'driveFolders', docId);

  const existingSnap = await getDoc(parentRef);
  let previousChunkCount = 0;

  if (existingSnap.exists()) {
    const existingData = existingSnap.data();
    if (existingData.ownerId !== ownerId) {
      return;
    }
    previousChunkCount = Math.max(
      0,
      Math.min(CLOUD_FOLDER_MAX_CHUNKS, Number(existingData.chunkCount || 0)),
    );
    await updateDoc(parentRef, {
      totalImageCount: compact.length,
      chunkCount,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(parentRef, {
      ownerId,
      folderId: safeId,
      totalImageCount: compact.length,
      chunkCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const batch = writeBatch(db);
  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
    const slice = compact.slice(
      chunkIndex * CLOUD_FOLDER_CHUNK_SIZE,
      (chunkIndex + 1) * CLOUD_FOLDER_CHUNK_SIZE,
    );
    const chunkRef = doc(db, 'driveFolders', docId, 'chunks', `chunk_${chunkIndex}`);
    if (chunkIndex < previousChunkCount) {
      batch.update(chunkRef, {
        files: slice,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(chunkRef, {
        ownerId,
        folderId: safeId,
        chunkIndex,
        files: slice,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  for (let staleIndex = chunkCount; staleIndex < previousChunkCount; staleIndex++) {
    batch.delete(doc(db, 'driveFolders', docId, 'chunks', `chunk_${staleIndex}`));
  }

  await batch.commit();
}

export function getCachedDriveFolderCount(folderId: string | null): number | null {
  if (!folderId) return null;
  const inMemory = folderIndexCache.get(folderId);
  if (inMemory) return inMemory.totalImageCount;
  const persisted = loadPersistedDriveFolderIndex(folderId);
  return persisted ? persisted.totalImageCount : null;
}

export function clearDriveFolderCache(folderId?: string): void {
  if (folderId) {
    folderIndexCache.delete(folderId);
  } else {
    folderIndexCache.clear();
  }
  try {
    if (!folderId) {
      window.localStorage.removeItem(DRIVE_FOLDER_INDEX_STORAGE_KEY);
      return;
    }
    const raw = window.localStorage.getItem(DRIVE_FOLDER_INDEX_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PersistedDriveFolderPayload;
    if (parsed?.folderId === folderId) {
      window.localStorage.removeItem(DRIVE_FOLDER_INDEX_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Indexes all image files in the target Google Drive folder, cached in memory,
 * localStorage, and Firestore (non-sensitive filename catalog only — zero auth tokens)
 * so matching works across refreshes, devices, and accounts without repeated OAuth popups.
 */
export async function getDriveFolderIndex(
  folderId: string,
  accessToken: string | null,
  forceRefresh = false,
  ownerId?: string | null,
): Promise<DriveFolderIndex> {
  if (!forceRefresh) {
    const cached = folderIndexCache.get(folderId);
    if (cached) {
      return cached;
    }
    const persisted = loadPersistedDriveFolderIndex(folderId);
    if (persisted) {
      return persisted;
    }
    if (ownerId) {
      const cloud = await loadCloudDriveFolderIndex(ownerId, folderId);
      if (cloud) {
        return cloud;
      }
    }
  }

  if (!accessToken) {
    throw new DriveAuthError(
      'Sign in with Google to scan your configured Google Drive image folder.',
    );
  }

  const escapedFolderId = escapeDriveQueryString(folderId);
  const query = `'${escapedFolderId}' in parents and trashed = false and mimeType contains 'image/'`;

  const allFiles: DriveFileMetadata[] = [];
  let pageToken: string | undefined;
  let pagesScanned = 0;
  const maxPages = 20; // Up to 20,000 image files

  do {
    const pageRes = await listDriveFiles(query, accessToken, 1000, pageToken);
    const files = pageRes.files ?? [];
    allFiles.push(...files);

    pageToken = pageRes.nextPageToken;
    pagesScanned += 1;
  } while (pageToken && pagesScanned < maxPages);

  const indexedAt = Date.now();
  const index = buildFolderIndex(folderId, allFiles, indexedAt);
  folderIndexCache.set(folderId, index);
  savePersistedDriveFolderIndex(folderId, allFiles, indexedAt);

  if (ownerId) {
    void saveCloudDriveFolderIndex(ownerId, folderId, allFiles).catch((err) => {
      console.error('Could not sync Drive folder catalog to cloud:', err);
    });
  }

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

