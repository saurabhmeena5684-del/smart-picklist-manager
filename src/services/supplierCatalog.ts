import { normalizeSkuKey } from './driveMatcher';
import type {
  PicklistRow,
  ResolvedSkuMeta,
  SupplierCatalog,
  SupplierCatalogEntry,
} from '../types/picklist';

const SUPPLIER_LOCAL_STORAGE_KEY = 'picklist_supplier_catalog_v1';
const SUPPLIER_IDB_NAME = 'picklist_supplier_catalog_db';
const SUPPLIER_IDB_STORE = 'catalog';
const SUPPLIER_IDB_KEY = 'active_supplier_csv';
const MAX_LOCALSTORAGE_BYTES = 2_800_000;

interface StoredSupplierPayload {
  fileName: string;
  uploadedAtMs: number;
  entries: SupplierCatalogEntry[];
}

/**
 * RFC-4180 compliant CSV parser that strictly reads ONLY Columns A to D (indices 0..3):
 * - Column A (0): Sku Code
 * - Column B (1): Category
 * - Column C (2): supplier
 * - Column D (3): Brand
 *
 * Extra columns beyond Column D are ignored by design.
 */
export function parseSupplierCsvText(csvText: string, fileName = 'supplier.csv'): SupplierCatalog {
  const cleanedText = csvText.replace(/^\uFEFF/, '');
  const rawRows: string[][] = [];

  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleanedText.length; i++) {
    const ch = cleanedText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanedText[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (cleanedText[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField);
      rawRows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rawRows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rawRows.push(currentRow);
  }

  const entries: SupplierCatalogEntry[] = [];
  const bySkuKey: Record<string, SupplierCatalogEntry> = {};

  for (let rowIndex = 0; rowIndex < rawRows.length; rowIndex++) {
    // Strictly read only Columns A..D (first 4 columns)
    const cols = rawRows[rowIndex].slice(0, 4);
    const sku = (cols[0] ?? '').trim();
    const category = (cols[1] ?? '').trim();
    const supplier = (cols[2] ?? '').trim();
    const brand = (cols[3] ?? '').trim();

    if (!sku) continue;

    // Skip header row (e.g. "Sku Code,Category,supplier,Brand")
    if (
      rowIndex === 0 &&
      /^sku(\s*code)?$/i.test(sku) &&
      (!category || /^category$/i.test(category))
    ) {
      continue;
    }

    const entry: SupplierCatalogEntry = {
      sku,
      category,
      supplier,
      brand,
    };

    const key = normalizeSkuKey(sku);
    if (!key) continue;

    if (!bySkuKey[key]) {
      entries.push(entry);
    } else {
      // If duplicate SKU appears later in CSV, update existing record
      const existingIdx = entries.findIndex((item) => normalizeSkuKey(item.sku) === key);
      if (existingIdx >= 0) {
        entries[existingIdx] = entry;
      }
    }
    bySkuKey[key] = entry;
  }

  return {
    fileName,
    uploadedAtMs: Date.now(),
    totalRows: entries.length,
    entries,
    bySkuKey,
  };
}

function hydrateCatalog(payload: StoredSupplierPayload): SupplierCatalog {
  const bySkuKey: Record<string, SupplierCatalogEntry> = {};
  const entries: SupplierCatalogEntry[] = [];

  for (const item of payload.entries) {
    const sku = String(item?.sku ?? '').trim();
    if (!sku) continue;
    const entry: SupplierCatalogEntry = {
      sku,
      category: String(item.category ?? '').trim(),
      supplier: String(item.supplier ?? '').trim(),
      brand: String(item.brand ?? '').trim(),
    };
    const key = normalizeSkuKey(sku);
    if (!key) continue;
    entries.push(entry);
    bySkuKey[key] = entry;
  }

  return {
    fileName: payload.fileName || 'supplier.csv',
    uploadedAtMs: payload.uploadedAtMs || Date.now(),
    totalRows: entries.length,
    entries,
    bySkuKey,
  };
}

function openSupplierDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(SUPPLIER_IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SUPPLIER_IDB_STORE)) {
        db.createObjectStore(SUPPLIER_IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
  });
}

async function writeSupplierIdb(payload: StoredSupplierPayload): Promise<void> {
  try {
    const db = await openSupplierDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SUPPLIER_IDB_STORE, 'readwrite');
      tx.objectStore(SUPPLIER_IDB_STORE).put(payload, SUPPLIER_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors in restricted contexts
  }
}

async function readSupplierIdb(): Promise<StoredSupplierPayload | null> {
  try {
    const db = await openSupplierDb();
    const result = await new Promise<StoredSupplierPayload | null>((resolve, reject) => {
      const tx = db.transaction(SUPPLIER_IDB_STORE, 'readonly');
      const req = tx.objectStore(SUPPLIER_IDB_STORE).get(SUPPLIER_IDB_KEY);
      req.onsuccess = () => resolve((req.result as StoredSupplierPayload) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

async function clearSupplierIdb(): Promise<void> {
  try {
    const db = await openSupplierDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SUPPLIER_IDB_STORE, 'readwrite');
      tx.objectStore(SUPPLIER_IDB_STORE).delete(SUPPLIER_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors
  }
}

export async function saveSupplierCatalog(catalog: SupplierCatalog): Promise<void> {
  const payload: StoredSupplierPayload = {
    fileName: catalog.fileName,
    uploadedAtMs: catalog.uploadedAtMs,
    entries: catalog.entries,
  };

  // Always persist in IndexedDB (handles very large CSVs up to 50k+ rows reliably)
  await writeSupplierIdb(payload);

  // Also mirror to localStorage when under quota for instant synchronous hydration on refresh
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length <= MAX_LOCALSTORAGE_BYTES) {
      window.localStorage.setItem(SUPPLIER_LOCAL_STORAGE_KEY, serialized);
    } else {
      window.localStorage.removeItem(SUPPLIER_LOCAL_STORAGE_KEY);
    }
  } catch {
    // IndexedDB copy already succeeded
  }
}

export function loadSupplierCatalogSync(): SupplierCatalog | null {
  try {
    const raw = window.localStorage.getItem(SUPPLIER_LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSupplierPayload;
    if (!parsed || !Array.isArray(parsed.entries) || parsed.entries.length === 0) {
      return null;
    }
    return hydrateCatalog(parsed);
  } catch {
    return null;
  }
}

export async function loadSupplierCatalogAsync(): Promise<SupplierCatalog | null> {
  const fromIdb = await readSupplierIdb();
  if (fromIdb && Array.isArray(fromIdb.entries) && fromIdb.entries.length > 0) {
    return hydrateCatalog(fromIdb);
  }
  return loadSupplierCatalogSync();
}

export async function clearSupplierCatalog(): Promise<void> {
  try {
    window.localStorage.removeItem(SUPPLIER_LOCAL_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  await clearSupplierIdb();
}

/**
 * Resolves Category, Supplier, and Brand for a picklist SKU:
 * 1. Exact lookup in uploaded `supplier.csv` (Columns A..D) — always takes highest priority.
 * 2. Built-in bedsheet SKU pattern rules when not present in CSV:
 *    - `01-31-...` / `01-30-...` -> Category: BEDSHEET, Supplier: SGJP
 *    - `02-31-...` / `02-30-...` -> Category: BEDSHEET, Supplier: Supplier 2
 *    - `31-...` (Double) / `30-...` (Single) -> Category: BEDSHEET
 */
export function resolveSkuClassification(
  row: PicklistRow,
  catalog: SupplierCatalog | null,
): ResolvedSkuMeta {
  const key = normalizeSkuKey(row.sku);

  if (catalog && key && catalog.bySkuKey[key]) {
    const entry = catalog.bySkuKey[key];
    return {
      category: entry.category || inferCategoryFromSkuPattern(row.sku) || 'Uncategorized',
      supplier: entry.supplier || inferSupplierFromSkuPattern(row.sku) || 'Unassigned',
      brand: entry.brand || row.brand || 'Unknown',
      source: 'csv',
    };
  }

  const patternCategory = inferCategoryFromSkuPattern(row.sku);
  const patternSupplier = inferSupplierFromSkuPattern(row.sku);

  if (patternCategory || patternSupplier) {
    return {
      category: patternCategory || 'Uncategorized',
      supplier: patternSupplier || 'Unassigned',
      brand: row.brand || 'LR',
      source: 'pattern',
    };
  }

  return {
    category: 'Uncategorized',
    supplier: 'Unassigned',
    brand: row.brand || 'Unknown',
    source: 'fallback',
  };
}

function inferCategoryFromSkuPattern(sku: string): string | null {
  const upper = sku.trim().toUpperCase();
  // Bedsheet SKUs: 31-xxx (double), 30-xxx (single), 01-31-xxx / 01-30-xxx / 02-30-xxx
  if (/^(\d{2}-)?3[01]-/.test(upper)) {
    return 'BEDSHEET';
  }
  return null;
}

function inferSupplierFromSkuPattern(sku: string): string | null {
  const upper = sku.trim().toUpperCase();
  // 01-31-... or 01-30-... => Supplier 1 = Sanganeri Cart (SGJP)
  if (/^01-3[01]-/.test(upper)) {
    return 'SGJP';
  }
  // 02-31-... or 02-30-... => Supplier 2, etc.
  const supplierPrefixMatch = upper.match(/^(\d{2})-3[01]-/);
  if (supplierPrefixMatch) {
    const num = parseInt(supplierPrefixMatch[1], 10);
    if (Number.isFinite(num) && num >= 2) {
      return `Supplier ${num}`;
    }
  }
  return null;
}

export function isBedsheetCategory(value: string): boolean {
  return value.trim().toUpperCase().includes('BEDSHEET');
}

export function isSgjpSupplier(value: string): boolean {
  const upper = value.trim().toUpperCase();
  return upper === 'SGJP' || upper.includes('SGJP') || upper.includes('SANGANERI');
}

export function isLrBrand(value: string): boolean {
  return value.trim().toUpperCase() === 'LR';
}

export function sortCategoriesWithBedsheetFirst(categories: string[]): string[] {
  return [...categories].sort((a, b) => {
    const aIsExact = a.trim().toUpperCase() === 'BEDSHEET';
    const bIsExact = b.trim().toUpperCase() === 'BEDSHEET';
    if (aIsExact !== bIsExact) return aIsExact ? -1 : 1;

    const aIsBed = isBedsheetCategory(a);
    const bIsBed = isBedsheetCategory(b);
    if (aIsBed !== bIsBed) return aIsBed ? -1 : 1;

    if (a === 'Uncategorized') return 1;
    if (b === 'Uncategorized') return -1;
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  });
}

export function sortSuppliersWithSgjpFirst(suppliers: string[]): string[] {
  return [...suppliers].sort((a, b) => {
    const aIsExact = a.trim().toUpperCase() === 'SGJP';
    const bIsExact = b.trim().toUpperCase() === 'SGJP';
    if (aIsExact !== bIsExact) return aIsExact ? -1 : 1;

    const aIsSgjp = isSgjpSupplier(a);
    const bIsSgjp = isSgjpSupplier(b);
    if (aIsSgjp !== bIsSgjp) return aIsSgjp ? -1 : 1;

    if (a === 'Unassigned') return 1;
    if (b === 'Unassigned') return -1;
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  });
}

export function sortBrandsWithLrFirst(brands: string[]): string[] {
  return [...brands].sort((a, b) => {
    const aIsLr = isLrBrand(a);
    const bIsLr = isLrBrand(b);
    if (aIsLr !== bIsLr) return aIsLr ? -1 : 1;

    if (a === 'Unknown') return 1;
    if (b === 'Unknown') return -1;
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  });
}

export function getSupplierCatalogStats(catalog: SupplierCatalog | null): {
  categoriesCount: number;
  suppliersCount: number;
  brandsCount: number;
} {
  if (!catalog) {
    return { categoriesCount: 0, suppliersCount: 0, brandsCount: 0 };
  }
  const categories = new Set<string>();
  const suppliers = new Set<string>();
  const brands = new Set<string>();

  for (const entry of catalog.entries) {
    if (entry.category) categories.add(entry.category.toUpperCase());
    if (entry.supplier) suppliers.add(entry.supplier.toUpperCase());
    if (entry.brand) brands.add(entry.brand.toUpperCase());
  }

  return {
    categoriesCount: categories.size,
    suppliersCount: suppliers.size,
    brandsCount: brands.size,
  };
}
