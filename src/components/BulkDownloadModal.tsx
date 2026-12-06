import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderArchive,
  ImageOff,
  Loader2,
  Settings,
  X,
} from 'lucide-react';
import {
  getPublicDriveThumbnailFallbackUrl,
  getPublicDriveThumbnailUrl,
} from '../services/driveMatcher';
import {
  downloadStampedImagesAsZip,
  downloadStampedImagesIndividually,
  type BulkDownloadProgress,
  type StampableDownloadItem,
} from '../services/imageQtyStamper';
import {
  isBedsheetCategory,
  isSgjpSupplier,
  resolveSkuClassification,
  sortBrandsWithLrFirst,
  sortCategoriesWithBedsheetFirst,
  sortSuppliersWithSgjpFirst,
} from '../services/supplierCatalog';
import type {
  PicklistRow,
  ResolvedSkuMeta,
  SkuMatchResult,
  SupplierCatalog,
} from '../types/picklist';

interface BulkDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  picklistFileName: string;
  pdfCreatedAt?: string;
  rows: PicklistRow[];
  matchResults: Record<string, SkuMatchResult>;
  supplierCatalog: SupplierCatalog | null;
  accessToken: string | null;
  onOpenSetup: () => void;
}

interface EnrichedDownloadRow {
  row: PicklistRow;
  match: SkuMatchResult | undefined;
  meta: ResolvedSkuMeta;
  hasImage: boolean;
}

const ALL_VALUE = '__ALL__';

export function BulkDownloadModal({
  isOpen,
  onClose,
  picklistFileName,
  pdfCreatedAt,
  rows,
  matchResults,
  supplierCatalog,
  accessToken,
  onOpenSetup,
}: BulkDownloadModalProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_VALUE);
  const [selectedSupplier, setSelectedSupplier] = useState<string>(ALL_VALUE);
  const [selectedBrand, setSelectedBrand] = useState<string>(ALL_VALUE);
  const [excludedRowIds, setExcludedRowIds] = useState<Set<string>>(new Set());
  const [fallbackThumbIds, setFallbackThumbIds] = useState<Set<string>>(new Set());

  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadMode, setDownloadMode] = useState<'zip' | 'individual' | null>(null);
  const [progress, setProgress] = useState<BulkDownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState<string | null>(null);

  // Enrich every picklist row with resolved Category, Supplier, Brand (CSV first, pattern fallback)
  const enrichedRows = useMemo<EnrichedDownloadRow[]>(() => {
    return rows.map((row) => {
      const match = matchResults[row.rowId];
      const meta = resolveSkuClassification(row, supplierCatalog);
      const hasImage = Boolean(match?.status === 'matched' && match.file?.id);
      return { row, match, meta, hasImage };
    });
  }, [rows, matchResults, supplierCatalog]);

  // 1. Category options: BEDSHEET pinned at top
  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of enrichedRows) {
      if (!item.hasImage) continue;
      counts.set(item.meta.category, (counts.get(item.meta.category) ?? 0) + 1);
    }
    const sorted = sortCategoriesWithBedsheetFirst(Array.from(counts.keys()));
    return sorted.map((value) => ({ value, count: counts.get(value) ?? 0 }));
  }, [enrichedRows]);

  // 2. Supplier options (scoped to selected Category): SGJP pinned at top
  const supplierOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of enrichedRows) {
      if (!item.hasImage) continue;
      if (selectedCategory !== ALL_VALUE && item.meta.category !== selectedCategory) continue;
      counts.set(item.meta.supplier, (counts.get(item.meta.supplier) ?? 0) + 1);
    }
    const sorted = sortSuppliersWithSgjpFirst(Array.from(counts.keys()));
    return sorted.map((value) => ({ value, count: counts.get(value) ?? 0 }));
  }, [enrichedRows, selectedCategory]);

  // 3. Brand options (scoped to selected Category + Supplier): LR pinned at top
  const brandOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of enrichedRows) {
      if (!item.hasImage) continue;
      if (selectedCategory !== ALL_VALUE && item.meta.category !== selectedCategory) continue;
      if (selectedSupplier !== ALL_VALUE && item.meta.supplier !== selectedSupplier) continue;
      counts.set(item.meta.brand, (counts.get(item.meta.brand) ?? 0) + 1);
    }
    const sorted = sortBrandsWithLrFirst(Array.from(counts.keys()));
    return sorted.map((value) => ({ value, count: counts.get(value) ?? 0 }));
  }, [enrichedRows, selectedCategory, selectedSupplier]);

  // Initialize default selections on modal open: auto-pick BEDSHEET & SGJP when present
  useEffect(() => {
    if (!isOpen) return;

    const defaultCategory =
      categoryOptions.find((opt) => isBedsheetCategory(opt.value))?.value ?? ALL_VALUE;

    const suppliersInDefaultCategory = new Set<string>();
    for (const item of enrichedRows) {
      if (!item.hasImage) continue;
      if (defaultCategory !== ALL_VALUE && item.meta.category !== defaultCategory) continue;
      suppliersInDefaultCategory.add(item.meta.supplier);
    }
    const sortedSuppliers = sortSuppliersWithSgjpFirst(Array.from(suppliersInDefaultCategory));
    const defaultSupplier =
      sortedSuppliers.find((sup) => isSgjpSupplier(sup)) ?? ALL_VALUE;

    setSelectedCategory(defaultCategory);
    setSelectedSupplier(defaultSupplier);
    setSelectedBrand(ALL_VALUE);
    setExcludedRowIds(new Set());
    setDownloadError(null);
    setDownloadSuccess(null);
    setProgress(null);
  }, [isOpen, supplierCatalog]);

  // Keep supplier valid when category changes
  useEffect(() => {
    if (selectedSupplier === ALL_VALUE) return;
    if (!supplierOptions.some((opt) => opt.value === selectedSupplier)) {
      const sgjpOpt = supplierOptions.find((opt) => isSgjpSupplier(opt.value));
      setSelectedSupplier(sgjpOpt ? sgjpOpt.value : ALL_VALUE);
    }
  }, [supplierOptions, selectedSupplier]);

  // Keep brand valid when category or supplier changes
  useEffect(() => {
    if (selectedBrand === ALL_VALUE) return;
    if (!brandOptions.some((opt) => opt.value === selectedBrand)) {
      setSelectedBrand(ALL_VALUE);
    }
  }, [brandOptions, selectedBrand]);

  // Close on Escape when not actively downloading
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isDownloading) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDownloading, onClose]);

  const filteredAll = useMemo(() => {
    return enrichedRows.filter((item) => {
      if (selectedCategory !== ALL_VALUE && item.meta.category !== selectedCategory) return false;
      if (selectedSupplier !== ALL_VALUE && item.meta.supplier !== selectedSupplier) return false;
      if (selectedBrand !== ALL_VALUE && item.meta.brand !== selectedBrand) return false;
      return true;
    });
  }, [enrichedRows, selectedCategory, selectedSupplier, selectedBrand]);

  const downloadableItems = useMemo(
    () => filteredAll.filter((item) => item.hasImage),
    [filteredAll],
  );

  const missingImageCount = filteredAll.length - downloadableItems.length;

  const selectedDownloadItems = useMemo(
    () => downloadableItems.filter((item) => !excludedRowIds.has(item.row.rowId)),
    [downloadableItems, excludedRowIds],
  );

  const totalSelectedQty = useMemo(() => {
    let sum = 0;
    for (const item of selectedDownloadItems) {
      const parsed = parseInt(item.row.qty, 10);
      if (Number.isFinite(parsed) && parsed > 0) sum += parsed;
    }
    return sum;
  }, [selectedDownloadItems]);

  const totalMatchedInPicklist = useMemo(
    () => enrichedRows.filter((item) => item.hasImage).length,
    [enrichedRows],
  );

  if (!isOpen) return null;

  const toggleItemIncluded = (rowId: string) => {
    setExcludedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) {
        next.delete(rowId);
      } else {
        next.add(rowId);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setExcludedRowIds((prev) => {
      const next = new Set(prev);
      for (const item of downloadableItems) {
        next.delete(item.row.rowId);
      }
      return next;
    });
  };

  const handleDeselectAllFiltered = () => {
    setExcludedRowIds((prev) => {
      const next = new Set(prev);
      for (const item of downloadableItems) {
        next.add(item.row.rowId);
      }
      return next;
    });
  };

  const buildStampQueue = (): StampableDownloadItem[] =>
    selectedDownloadItems.map((entry) => ({
      rowId: entry.row.rowId,
      serialNo: entry.row.serialNo,
      sku: entry.row.sku,
      qty: entry.row.qty || '1',
      fileId: entry.match!.file!.id,
      fileName: entry.match!.file!.name,
      cachedOriginalBlobUrl: entry.match!.originalImageUrl,
    }));

  const buildZipFileName = (): string => {
    const parts: string[] = [];
    if (selectedSupplier !== ALL_VALUE) parts.push(selectedSupplier);
    if (selectedCategory !== ALL_VALUE) parts.push(selectedCategory);
    if (selectedBrand !== ALL_VALUE) parts.push(selectedBrand);
    if (parts.length === 0) {
      parts.push(picklistFileName.replace(/\.pdf$/i, ''));
    }
    if (pdfCreatedAt) {
      const dateOnly = pdfCreatedAt.split(',')[0]?.trim();
      if (dateOnly) parts.push(dateOnly);
    }
    return `${parts.join('_')}_Stamped_Qty.zip`;
  };

  const handleBulkDownload = async (mode: 'zip' | 'individual') => {
    if (selectedDownloadItems.length === 0 || isDownloading) return;

    setIsDownloading(true);
    setDownloadMode(mode);
    setDownloadError(null);
    setDownloadSuccess(null);
    setProgress({
      completed: 0,
      total: selectedDownloadItems.length,
      currentSku: selectedDownloadItems[0].row.sku,
      failedSkus: [],
    });

    try {
      const queue = buildStampQueue();
      const result =
        mode === 'zip'
          ? await downloadStampedImagesAsZip({
              items: queue,
              zipFileName: buildZipFileName(),
              accessToken,
              onProgress: (p) => setProgress(p),
            })
          : await downloadStampedImagesIndividually({
              items: queue,
              accessToken,
              onProgress: (p) => setProgress(p),
            });

      if (result.failedSkus.length > 0) {
        setDownloadSuccess(
          `Downloaded ${result.downloadedCount} stamped ${
            result.downloadedCount === 1 ? 'image' : 'images'
          }. Skipped ${result.failedSkus.length} failed: ${result.failedSkus.slice(0, 3).join(', ')}`,
        );
      } else {
        setDownloadSuccess(
          mode === 'zip'
            ? `ZIP ready with ${result.downloadedCount} stamped ${
                result.downloadedCount === 1 ? 'image' : 'images'
              } (yellow Qty badge added on every image).`
            : `Downloaded ${result.downloadedCount} stamped ${
                result.downloadedCount === 1 ? 'image' : 'images'
              } with yellow Qty badge.`,
        );
      }
    } catch (err: unknown) {
      setDownloadError(
        err instanceof Error ? err.message : 'Unable to download stamped images. Please try again.',
      );
    } finally {
      setIsDownloading(false);
      setDownloadMode(null);
    }
  };

  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bulk Download Stamped SKU Images"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5 backdrop-blur-[1px]"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isDownloading) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/80 px-5 py-4">
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-base font-semibold text-slate-900">
              Bulk Download Supplier Images (With Qty Stamp)
            </h2>
            <p className="text-xs text-slate-600">
              Filter by Category, Supplier, and Brand — every downloaded image automatically gets
              the top-left yellow <span className="font-semibold text-slate-900">Qty - X</span>{' '}
              corner circle ready for WhatsApp.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isDownloading}
            aria-label="Close download modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Supplier CSV Status Strip */}
        {!supplierCatalog ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50/70 px-5 py-2.5 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>
                <strong>supplier.csv not uploaded yet.</strong> Using built-in bedsheet SKU rules
                (31-, 30-, 01-31-). Upload <span className="font-mono">supplier.csv</span> in Setup
                for 100% exact supplier &amp; category mapping.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSetup();
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 text-xs font-medium text-amber-900 hover:bg-amber-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Upload in Setup
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-white px-5 py-2 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>
                Using <strong className="font-medium text-slate-900">{supplierCatalog.fileName}</strong>{' '}
                (<span className="font-mono tabular-nums">{supplierCatalog.totalRows}</span> SKUs mapped)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSetup();
              }}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              Update CSV in Setup
            </button>
          </div>
        )}

        {/* Filter Bar: 1. Category (BEDSHEET first) -> 2. Supplier (SGJP first) -> 3. Brand (LR first) */}
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-white px-5 py-4 sm:grid-cols-3">
          {/* Filter 1: Category */}
          <div className="space-y-1">
            <label
              htmlFor="download-filter-category"
              className="block text-xs font-semibold text-slate-700"
            >
              1. Category
            </label>
            <select
              id="download-filter-category"
              value={selectedCategory}
              onChange={(event) => {
                setSelectedCategory(event.target.value);
                setDownloadSuccess(null);
                setDownloadError(null);
              }}
              disabled={isDownloading}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 cursor-pointer"
            >
              {categoryOptions
                .filter((opt) => isBedsheetCategory(opt.value))
                .map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value} ({opt.count})
                  </option>
                ))}
              <option value={ALL_VALUE}>All Categories ({totalMatchedInPicklist})</option>
              {categoryOptions
                .filter((opt) => !isBedsheetCategory(opt.value))
                .map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value} ({opt.count})
                  </option>
                ))}
            </select>
          </div>

          {/* Filter 2: Supplier */}
          <div className="space-y-1">
            <label
              htmlFor="download-filter-supplier"
              className="block text-xs font-semibold text-slate-700"
            >
              2. Supplier
            </label>
            <select
              id="download-filter-supplier"
              value={selectedSupplier}
              onChange={(event) => {
                setSelectedSupplier(event.target.value);
                setDownloadSuccess(null);
                setDownloadError(null);
              }}
              disabled={isDownloading}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 cursor-pointer"
            >
              {supplierOptions
                .filter((opt) => isSgjpSupplier(opt.value))
                .map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value} ({opt.count})
                  </option>
                ))}
              <option value={ALL_VALUE}>
                All Suppliers ({supplierOptions.reduce((acc, o) => acc + o.count, 0)})
              </option>
              {supplierOptions
                .filter((opt) => !isSgjpSupplier(opt.value))
                .map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value} ({opt.count})
                  </option>
                ))}
            </select>
          </div>

          {/* Filter 3: Brand */}
          <div className="space-y-1">
            <label
              htmlFor="download-filter-brand"
              className="block text-xs font-semibold text-slate-700"
            >
              3. Brand
            </label>
            <select
              id="download-filter-brand"
              value={selectedBrand}
              onChange={(event) => {
                setSelectedBrand(event.target.value);
                setDownloadSuccess(null);
                setDownloadError(null);
              }}
              disabled={isDownloading}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 cursor-pointer"
            >
              <option value={ALL_VALUE}>
                All Brands ({brandOptions.reduce((acc, o) => acc + o.count, 0)})
              </option>
              {brandOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value} ({opt.count})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Selection summary bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/50 px-5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600">
            <span className="font-semibold text-slate-900 font-mono tabular-nums">
              {selectedDownloadItems.length} of {downloadableItems.length} images selected
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700">
              Total Qty: <strong className="text-slate-900">{totalSelectedQty}</strong>
            </span>
            {missingImageCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-amber-700">
                  <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
                  {missingImageCount} missing image (skipped)
                </span>
              </>
            )}
          </div>

          {downloadableItems.length > 0 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                disabled={isDownloading || selectedDownloadItems.length === downloadableItems.length}
                className="font-medium text-blue-700 hover:underline disabled:opacity-40 cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={handleDeselectAllFiltered}
                disabled={isDownloading || selectedDownloadItems.length === 0}
                className="font-medium text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-40 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Live Preview Grid */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {downloadableItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-6 py-12 text-center">
              <ImageOff className="h-7 w-7 text-slate-400" aria-hidden="true" />
              <p className="mt-2.5 text-sm font-medium text-slate-800">
                No matched images found for this filter
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Try changing Category, Supplier, or Brand above, or match more SKUs from the
                picklist table first.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {downloadableItems.map(({ row, match, meta }) => {
                const isIncluded = !excludedRowIds.has(row.rowId);
                const fileId = match!.file!.id;
                const thumbSrc =
                  match?.originalImageUrl ||
                  (fallbackThumbIds.has(fileId)
                    ? getPublicDriveThumbnailFallbackUrl(fileId)
                    : match?.thumbnailUrl || getPublicDriveThumbnailUrl(fileId));
                const qtyDisplay = row.qty.trim() || '1';

                return (
                  <div
                    key={row.rowId}
                    onClick={() => !isDownloading && toggleItemIncluded(row.rowId)}
                    className={`group relative flex flex-col overflow-hidden rounded-lg border transition-all cursor-pointer ${
                      isIncluded
                        ? 'border-emerald-500/70 bg-white ring-1 ring-emerald-500/20'
                        : 'border-slate-200 bg-slate-50/60 opacity-55'
                    }`}
                  >
                    {/* Preview Image with live miniature yellow corner Qty circle */}
                    <div className="relative aspect-square w-full overflow-hidden bg-slate-100">
                      <img
                        src={thumbSrc}
                        alt={`Preview for ${row.sku}`}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={() => {
                          if (!fallbackThumbIds.has(fileId)) {
                            setFallbackThumbIds((prev) => new Set(prev).add(fileId));
                          }
                        }}
                        className="h-full w-full object-cover"
                      />

                      {/* Live miniature preview of the exact yellow top-left Qty badge */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -left-4 -top-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#F6D03B] pl-3 pt-3 shadow-xs"
                      >
                        <span className="text-[11px] font-bold leading-none text-black tracking-tight">
                          Qty - {qtyDisplay}
                        </span>
                      </div>

                      {/* Selection checkmark top-right */}
                      <div
                        className={`absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded border text-white shadow-xs ${
                          isIncluded
                            ? 'border-emerald-600 bg-emerald-600'
                            : 'border-slate-300 bg-white/90 text-transparent'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </div>
                    </div>

                    {/* Card Details */}
                    <div className="p-2.5 space-y-1">
                      <div
                        className="truncate font-mono text-[11px] font-semibold text-slate-900"
                        title={row.sku}
                      >
                        {row.sku}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 text-[10px] text-slate-500">
                        <span className="truncate font-medium text-slate-700">{meta.supplier}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{meta.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{meta.brand}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer: Progress + Green Bulk Download Buttons */}
        <div className="border-t border-slate-200 bg-slate-50/80 px-5 py-4 space-y-3">
          {isDownloading && progress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-700">
                <span className="truncate font-medium">
                  Stamping {progress.completed} / {progress.total}
                  {progress.currentSku ? ` · ${progress.currentSku}` : ''}
                </span>
                <span className="font-mono tabular-nums font-semibold text-emerald-700">
                  {progressPercent}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-emerald-600 transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {downloadError && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{downloadError}</span>
            </div>
          )}

          {downloadSuccess && !isDownloading && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{downloadSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isDownloading}
              className="inline-flex h-10 items-center rounded-md border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-45"
            >
              Close
            </button>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleBulkDownload('individual')}
                disabled={isDownloading || selectedDownloadItems.length === 0}
                className="inline-flex h-10 items-center gap-1.5 rounded-md border border-emerald-600 bg-white px-3.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-50 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
              >
                {isDownloading && downloadMode === 'individual' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Downloading…
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Download Individual ({selectedDownloadItems.length})
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleBulkDownload('zip')}
                disabled={isDownloading || selectedDownloadItems.length === 0}
                className="inline-flex h-10 items-center gap-2 rounded-md bg-emerald-600 px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
              >
                {isDownloading && downloadMode === 'zip' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Preparing ZIP…
                  </>
                ) : (
                  <>
                    <FolderArchive className="h-4 w-4" aria-hidden="true" />
                    Download {selectedDownloadItems.length} Images (ZIP)
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
