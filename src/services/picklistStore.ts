import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './googleAuth';
import { getPublicDriveThumbnailUrl } from './driveMatcher';
import type {
  LoadedPicklistSnapshot,
  ParsedPicklist,
  PicklistRow,
  SavedPicklistSummary,
  SkuMatchResult,
  StoredPicklistItem,
} from '../types/picklist';

export const PICKLIST_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours
const CHUNK_SIZE = 50;
const MAX_CHUNKS = 40;
const MAX_ROWS = CHUNK_SIZE * MAX_CHUNKS; // 2000 rows max per blueprint
const LOCAL_WORKSPACE_STORAGE_KEY = 'picklist_last_workspace_v1';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function generateShareId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function sanitizeId(value: string, fallback: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.slice(0, 128) || fallback;
}

function buildStoredItems(
  rows: PicklistRow[],
  matchResults: Record<string, SkuMatchResult>,
): { items: StoredPicklistItem[]; matchedCount: number; notFoundCount: number } {
  const cappedRows = rows.slice(0, MAX_ROWS);
  let matchedCount = 0;
  let notFoundCount = 0;

  const items: StoredPicklistItem[] = cappedRows.map((row, idx) => {
    const match = matchResults[row.rowId];
    let matchStatus: 'idle' | 'matched' | 'not_found' = 'idle';
    let driveFileId = '';
    let driveFileName = '';
    let mimeType = '';
    let fileSize = 0;
    let imageWidth = 0;
    let imageHeight = 0;

    if (match?.status === 'matched' && match.file) {
      matchStatus = 'matched';
      matchedCount += 1;
      driveFileId = sanitizeId(match.file.id, '');
      driveFileName = (match.file.name || '').slice(0, 256);
      mimeType = (match.file.mimeType || 'image/jpeg').slice(0, 80);
      const parsedSize =
        match.originalByteSize ??
        (match.file.size ? parseInt(match.file.size, 10) : 0);
      fileSize = Number.isFinite(parsedSize) && parsedSize > 0 ? Math.min(parsedSize, 500000000) : 0;
      const w = match.naturalWidth ?? match.file.imageMediaMetadata?.width ?? 0;
      const h = match.naturalHeight ?? match.file.imageMediaMetadata?.height ?? 0;
      imageWidth = Number.isFinite(w) && w > 0 ? Math.min(Math.round(w), 50000) : 0;
      imageHeight = Number.isFinite(h) && h > 0 ? Math.min(Math.round(h), 50000) : 0;
    } else if (match?.status === 'not_found') {
      matchStatus = 'not_found';
      notFoundCount += 1;
    }

    return {
      rowId: row.rowId.slice(0, 80),
      serialNo: Math.max(1, Math.min(100000, Math.round(row.serialNo || idx + 1))),
      sku: row.sku.slice(0, 200) || `SKU-${idx + 1}`,
      itemName: (row.itemName || row.sku).slice(0, 300) || `SKU-${idx + 1}`,
      brand: (row.brand || '').slice(0, 120),
      qty: (row.qty || '').slice(0, 40),
      pageNumber: Math.max(1, Math.min(500, Math.round(row.pageNumber || 1))),
      matchStatus,
      driveFileId,
      driveFileName,
      mimeType,
      fileSize,
      imageWidth,
      imageHeight,
    };
  });

  return { items, matchedCount, notFoundCount };
}

function hydrateFromStoredItems(items: StoredPicklistItem[]): {
  rows: PicklistRow[];
  matchResults: Record<string, SkuMatchResult>;
} {
  const rows: PicklistRow[] = [];
  const matchResults: Record<string, SkuMatchResult> = {};

  for (const item of items) {
    rows.push({
      rowId: item.rowId,
      serialNo: item.serialNo,
      sku: item.sku,
      itemName: item.itemName,
      brand: item.brand,
      qty: item.qty,
      pageNumber: item.pageNumber,
    });

    if (item.matchStatus === 'matched' && item.driveFileId) {
      matchResults[item.rowId] = {
        rowId: item.rowId,
        sku: item.sku,
        status: 'matched',
        file: {
          id: item.driveFileId,
          name: item.driveFileName,
          mimeType: item.mimeType || 'image/jpeg',
          size: item.fileSize > 0 ? String(item.fileSize) : undefined,
          imageMediaMetadata:
            item.imageWidth > 0 && item.imageHeight > 0
              ? { width: item.imageWidth, height: item.imageHeight }
              : undefined,
        },
        thumbnailUrl: getPublicDriveThumbnailUrl(item.driveFileId),
        originalByteSize: item.fileSize > 0 ? item.fileSize : undefined,
        naturalWidth: item.imageWidth > 0 ? item.imageWidth : undefined,
        naturalHeight: item.imageHeight > 0 ? item.imageHeight : undefined,
      };
    } else if (item.matchStatus === 'not_found') {
      matchResults[item.rowId] = {
        rowId: item.rowId,
        sku: item.sku,
        status: 'not_found',
      };
    }
  }

  return { rows, matchResults };
}

function toMillis(value: unknown, fallback: number): number {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

/**
 * Saves a new 48-hour shareable picklist to Firestore (parent doc + bounded 50-item chunks).
 */
export async function createSharedPicklist(params: {
  ownerId: string;
  picklist: ParsedPicklist;
  matchResults: Record<string, SkuMatchResult>;
  folderId: string;
}): Promise<SavedPicklistSummary> {
  const picklistId = generateShareId();
  const { items, matchedCount, notFoundCount } = buildStoredItems(
    params.picklist.rows,
    params.matchResults,
  );
  const chunkCount = Math.max(1, Math.ceil(items.length / CHUNK_SIZE));
  const nowMs = Date.now();
  const expiresAtMs = nowMs + PICKLIST_TTL_MS;
  const expiresAtTs = Timestamp.fromMillis(expiresAtMs);

  const safeFolderId = sanitizeId(params.folderId, 'default_folder');
  const safeFileName = (params.picklist.fileName.trim() || 'sku-sheet.pdf').slice(0, 200);
  const safePdfCreatedAt = params.picklist.pdfCreatedAt?.trim().slice(0, 80) || '';
  const safePageCount = Math.max(1, Math.min(500, Math.round(params.picklist.pageCount || 1)));

  const parentPath = `picklists/${picklistId}`;
  const parentRef = doc(db, 'picklists', picklistId);

  const parentPayload: Record<string, unknown> = {
    ownerId: params.ownerId,
    fileName: safeFileName,
    pageCount: safePageCount,
    totalRows: items.length,
    chunkCount,
    matchedCount,
    notFoundCount,
    folderId: safeFolderId,
    createdAt: serverTimestamp(),
    expiresAt: expiresAtTs,
  };
  if (safePdfCreatedAt) {
    parentPayload.pdfCreatedAt = safePdfCreatedAt;
  }

  try {
    await setDoc(parentRef, parentPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, parentPath);
  }

  // Write bounded chunks (max 50 items per chunk) in a batch
  try {
    const batch = writeBatch(db);
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
      const slice = items.slice(chunkIndex * CHUNK_SIZE, (chunkIndex + 1) * CHUNK_SIZE);
      const chunkRef = doc(db, 'picklists', picklistId, 'chunks', `chunk_${chunkIndex}`);
      batch.set(chunkRef, {
        ownerId: params.ownerId,
        picklistId,
        chunkIndex,
        items: slice,
        createdAt: serverTimestamp(),
        expiresAt: expiresAtTs,
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${parentPath}/chunks`);
  }

  return {
    id: picklistId,
    ownerId: params.ownerId,
    fileName: safeFileName,
    pdfCreatedAt: safePdfCreatedAt || undefined,
    pageCount: safePageCount,
    totalRows: items.length,
    chunkCount,
    matchedCount,
    notFoundCount,
    folderId: safeFolderId,
    createdAtMs: nowMs,
    expiresAtMs,
  };
}

/**
 * Updates an existing saved picklist's matched rows & counts while preserving its share URL and 48h expiry.
 */
export async function updateSharedPicklistMatches(params: {
  summary: SavedPicklistSummary;
  rows: PicklistRow[];
  matchResults: Record<string, SkuMatchResult>;
}): Promise<SavedPicklistSummary> {
  const { summary } = params;
  const { items, matchedCount, notFoundCount } = buildStoredItems(params.rows, params.matchResults);
  const chunkCount = Math.min(summary.chunkCount, Math.ceil(items.length / CHUNK_SIZE));
  const parentPath = `picklists/${summary.id}`;

  try {
    const batch = writeBatch(db);
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
      const slice = items.slice(chunkIndex * CHUNK_SIZE, (chunkIndex + 1) * CHUNK_SIZE);
      const chunkRef = doc(db, 'picklists', summary.id, 'chunks', `chunk_${chunkIndex}`);
      batch.update(chunkRef, { items: slice });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${parentPath}/chunks`);
  }

  try {
    const parentRef = doc(db, 'picklists', summary.id);
    await updateDoc(parentRef, {
      matchedCount,
      notFoundCount,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, parentPath);
  }

  return {
    ...summary,
    matchedCount,
    notFoundCount,
  };
}

/**
 * Lists all active (non-expired within 48h) picklists created by the signed-in owner.
 * Automatically cleans up expired entries owned by the user in the background.
 */
export async function listOwnerActivePicklists(ownerId: string): Promise<SavedPicklistSummary[]> {
  const path = 'picklists';
  try {
    const q = query(collection(db, 'picklists'), where('ownerId', '==', ownerId));
    const snapshot = await getDocs(q);
    const now = Date.now();

    const active: SavedPicklistSummary[] = [];
    const expired: SavedPicklistSummary[] = [];

    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const createdAtMs = toMillis(data.createdAt, now);
      const expiresAtMs = toMillis(data.expiresAt, createdAtMs + PICKLIST_TTL_MS);
      const pdfCreatedAt =
        typeof data.pdfCreatedAt === 'string' && data.pdfCreatedAt.trim()
          ? data.pdfCreatedAt.trim()
          : undefined;
      const entry: SavedPicklistSummary = {
        id: docSnap.id,
        ownerId: String(data.ownerId || ownerId),
        fileName: String(data.fileName || 'sku-sheet.pdf'),
        pdfCreatedAt,
        pageCount: Number(data.pageCount || 1),
        totalRows: Number(data.totalRows || 0),
        chunkCount: Number(data.chunkCount || 1),
        matchedCount: Number(data.matchedCount || 0),
        notFoundCount: Number(data.notFoundCount || 0),
        folderId: String(data.folderId || ''),
        createdAtMs,
        expiresAtMs,
      };

      if (expiresAtMs > now) {
        active.push(entry);
      } else {
        expired.push(entry);
      }
    });

    // Silently delete expired picklists owned by this user so history stays clean
    if (expired.length > 0 && auth.currentUser?.emailVerified) {
      for (const old of expired) {
        void deleteSharedPicklist(old.id, old.chunkCount).catch(() => {});
      }
    }

    active.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return active;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Loads a picklist and all its chunks by ID. Works on any phone without sign-in while within 48 hours.
 */
export async function loadSharedPicklistById(
  picklistId: string,
): Promise<LoadedPicklistSnapshot | null> {
  const safeId = sanitizeId(picklistId, '');
  if (!safeId) return null;

  const parentPath = `picklists/${safeId}`;
  let parentSnap;
  try {
    parentSnap = await getDoc(doc(db, 'picklists', safeId));
  } catch (error) {
    // Permission denied on an unauthenticated phone usually means the 48h link expired or does not exist
    if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, parentPath);
  }

  if (!parentSnap.exists()) {
    return null;
  }

  const data = parentSnap.data();
  const now = Date.now();
  const createdAtMs = toMillis(data.createdAt, now);
  const expiresAtMs = toMillis(data.expiresAt, createdAtMs + PICKLIST_TTL_MS);

  if (expiresAtMs <= now) {
    return null;
  }

  const chunkCount = Math.max(1, Math.min(MAX_CHUNKS, Number(data.chunkCount || 1)));
  const pdfCreatedAt =
    typeof data.pdfCreatedAt === 'string' && data.pdfCreatedAt.trim()
      ? data.pdfCreatedAt.trim()
      : undefined;
  const summary: SavedPicklistSummary = {
    id: parentSnap.id,
    ownerId: String(data.ownerId || ''),
    fileName: String(data.fileName || 'sku-sheet.pdf'),
    pdfCreatedAt,
    pageCount: Number(data.pageCount || 1),
    totalRows: Number(data.totalRows || 0),
    chunkCount,
    matchedCount: Number(data.matchedCount || 0),
    notFoundCount: Number(data.notFoundCount || 0),
    folderId: String(data.folderId || ''),
    createdAtMs,
    expiresAtMs,
  };

  const allStoredItems: StoredPicklistItem[] = [];
  try {
    const chunkPromises = Array.from({ length: chunkCount }, (_, index) =>
      getDoc(doc(db, 'picklists', safeId, 'chunks', `chunk_${index}`)),
    );
    const chunkSnaps = await Promise.all(chunkPromises);
    for (const snap of chunkSnaps) {
      if (!snap.exists()) continue;
      const chunkData = snap.data();
      if (Array.isArray(chunkData.items)) {
        allStoredItems.push(...(chunkData.items as StoredPicklistItem[]));
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, `${parentPath}/chunks`);
  }

  allStoredItems.sort((a, b) => a.serialNo - b.serialNo);
  const { rows, matchResults } = hydrateFromStoredItems(allStoredItems);

  return {
    summary,
    rows,
    matchResults,
  };
}

/**
 * Manually deletes a saved picklist and all its chunks immediately (revokes its shared link as well).
 */
export async function deleteSharedPicklist(picklistId: string, chunkCount: number): Promise<void> {
  const safeId = sanitizeId(picklistId, '');
  if (!safeId) return;

  const safeChunks = Math.max(1, Math.min(MAX_CHUNKS, Math.round(chunkCount || 1)));
  const parentPath = `picklists/${safeId}`;

  // Delete chunks first while parent exists (satisfies Master Gate)
  try {
    const batch = writeBatch(db);
    for (let i = 0; i < safeChunks; i++) {
      batch.delete(doc(db, 'picklists', safeId, 'chunks', `chunk_${i}`));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${parentPath}/chunks`);
  }

  try {
    await deleteDoc(doc(db, 'picklists', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, parentPath);
  }
}

// --- Local 48h Refresh-Resilient Workspace Cache (non-sensitive picklist metadata only) ---

interface LocalWorkspaceCache {
  savedPicklist: SavedPicklistSummary | null;
  fileName: string;
  pdfCreatedAt?: string;
  pageCount: number;
  items: StoredPicklistItem[];
  savedAtMs: number;
  expiresAtMs: number;
}

export function saveLocalWorkspaceSnapshot(params: {
  savedPicklist: SavedPicklistSummary | null;
  picklist: ParsedPicklist;
  matchResults: Record<string, SkuMatchResult>;
}): void {
  try {
    // Only persist picklists that belong to a saved 48-hour history entry so deleted or
    // temporary unmatched PDFs never leave stale SKUs behind across refreshes.
    if (!params.savedPicklist) {
      return;
    }
    const { items } = buildStoredItems(params.picklist.rows, params.matchResults);
    const now = Date.now();
    const expiresAtMs = params.savedPicklist.expiresAtMs ?? now + PICKLIST_TTL_MS;
    const payload: LocalWorkspaceCache = {
      savedPicklist: params.savedPicklist,
      fileName: params.picklist.fileName,
      pdfCreatedAt: params.picklist.pdfCreatedAt ?? params.savedPicklist.pdfCreatedAt,
      pageCount: params.picklist.pageCount,
      items,
      savedAtMs: now,
      expiresAtMs,
    };
    window.localStorage.setItem(LOCAL_WORKSPACE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota or private-mode errors
  }
}

export function loadLocalWorkspaceSnapshot(): {
  savedPicklist: SavedPicklistSummary;
  picklist: ParsedPicklist;
  matchResults: Record<string, SkuMatchResult>;
} | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalWorkspaceCache;
    if (
      !parsed ||
      !parsed.savedPicklist ||
      !parsed.savedPicklist.id ||
      !Array.isArray(parsed.items) ||
      parsed.items.length === 0
    ) {
      window.localStorage.removeItem(LOCAL_WORKSPACE_STORAGE_KEY);
      return null;
    }
    if (!parsed.expiresAtMs || parsed.expiresAtMs <= Date.now()) {
      window.localStorage.removeItem(LOCAL_WORKSPACE_STORAGE_KEY);
      return null;
    }
    const { rows, matchResults } = hydrateFromStoredItems(parsed.items);
    const pdfCreatedAt = parsed.pdfCreatedAt ?? parsed.savedPicklist.pdfCreatedAt;
    return {
      savedPicklist: parsed.savedPicklist,
      picklist: {
        fileName: parsed.fileName,
        pdfCreatedAt,
        pageCount: parsed.pageCount,
        rows,
      },
      matchResults,
    };
  } catch {
    return null;
  }
}

export function clearLocalWorkspaceSnapshot(onlyIfPicklistId?: string): void {
  try {
    if (onlyIfPicklistId) {
      const raw = window.localStorage.getItem(LOCAL_WORKSPACE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as LocalWorkspaceCache;
      if (parsed?.savedPicklist?.id !== onlyIfPicklistId) {
        return;
      }
    }
    window.localStorage.removeItem(LOCAL_WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

const PUBLIC_SHARE_BASE_STORAGE_KEY = 'picklist_public_share_base_url';
export const DEFAULT_PUBLIC_APP_URL = 'https://smart-picklist-manager.vercel.app';

export function isPrivateDevHost(hostname = window.location.hostname): boolean {
  return (
    /^ais-(dev|pre)-/i.test(hostname) ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1'
  );
}

export function getSavedPublicAppUrl(): string {
  try {
    return window.localStorage.getItem(PUBLIC_SHARE_BASE_STORAGE_KEY)?.trim() || '';
  } catch {
    return '';
  }
}

export function savePublicAppUrl(url: string): void {
  try {
    const trimmed = url.trim().replace(/\/+$/, '');
    if (trimmed) {
      window.localStorage.setItem(PUBLIC_SHARE_BASE_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(PUBLIC_SHARE_BASE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getEffectiveShareBaseUrl(): string {
  const customUrl = getSavedPublicAppUrl();
  if (customUrl) {
    try {
      const parsed = new URL(customUrl);
      if (!isPrivateDevHost(parsed.hostname)) {
        return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      }
    } catch {
      // Fall through if invalid custom URL
    }
  }

  const current = new URL(window.location.href);
  // AI Studio preview hosts (ais-dev-* returns 403 on other phones, ais-pre-* returns 404 unless published)
  // and localhost cannot be opened on external phones. Automatically use the live public deployment URL.
  if (isPrivateDevHost(current.hostname)) {
    return DEFAULT_PUBLIC_APP_URL;
  }
  return current.origin;
}

export function buildShareUrl(picklistId: string): string {
  const base = getEffectiveShareBaseUrl();
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('share', picklistId);
  return url.toString();
}

export function formatTimeRemaining(expiresAtMs: number, nowMs = Date.now()): string {
  const diff = expiresAtMs - nowMs;
  if (diff <= 0) return 'Expired';
  const totalMinutes = Math.floor(diff / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m left`;
  }
  return `${Math.max(1, minutes)}m left`;
}

export function formatExactDateTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const dd = String(date.getDate()).padStart(2, '0');
  const mmm = months[date.getMonth()] ?? 'Jan';
  const yyyy = date.getFullYear();
  const h24 = date.getHours();
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const hh = String(h12).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${dd} ${mmm} ${yyyy}, ${hh}:${mm}:${ss} ${ampm}`;
}
