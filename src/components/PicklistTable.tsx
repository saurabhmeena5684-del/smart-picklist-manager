import { useMemo, useState } from 'react';
import { AlertCircle, CalendarClock, Download, Expand, ImageOff, Loader2, Search } from 'lucide-react';
import type { PicklistRow, SelectionMode, SkuMatchResult } from '../types/picklist';

interface PicklistTableProps {
  fileName: string;
  pdfCreatedAt?: string;
  rows: PicklistRow[];
  pageCount: number;
  selectedRowIds: Set<string>;
  selectionMode: SelectionMode;
  matchResults: Record<string, SkuMatchResult>;
  matchedCount: number;
  isMatching: boolean;
  hasValidFolder: boolean;
  onSelectModeManual: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onToggleRow: (rowId: string) => void;
  onToggleVisibleRows: (visibleRowIds: string[], selectAllVisible: boolean) => void;
  onMatchSelected: () => void;
  onMatchSingleRow: (row: PicklistRow) => void;
  onOpenDownloads: () => void;
  onOpenFullImage: (rowId: string) => void;
  onThumbnailFallback: (rowId: string) => void;
}

export function PicklistTable({
  fileName,
  pdfCreatedAt,
  rows,
  pageCount,
  selectedRowIds,
  selectionMode,
  matchResults,
  matchedCount,
  isMatching,
  hasValidFolder,
  onSelectModeManual,
  onSelectAll,
  onClearSelection,
  onToggleRow,
  onToggleVisibleRows,
  onMatchSelected,
  onMatchSingleRow,
  onOpenDownloads,
  onOpenFullImage,
  onThumbnailFallback,
}: PicklistTableProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [pageFilter, setPageFilter] = useState<number | 'all'>('all');

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (pageFilter !== 'all' && row.pageNumber !== pageFilter) return false;
      if (!q) return true;
      return (
        row.sku.toLowerCase().includes(q) ||
        row.itemName.toLowerCase().includes(q) ||
        row.brand.toLowerCase().includes(q) ||
        String(row.serialNo) === q
      );
    });
  }, [rows, searchQuery, pageFilter]);

  const pageNumbers = useMemo(
    () => Array.from({ length: pageCount }, (_, i) => i + 1),
    [pageCount],
  );

  const selectedCount = selectedRowIds.size;
  const visibleRowIds = useMemo(() => filteredRows.map((r) => r.rowId), [filteredRows]);
  const allVisibleSelected =
    visibleRowIds.length > 0 && visibleRowIds.every((id) => selectedRowIds.has(id));
  const someVisibleSelected =
    !allVisibleSelected && visibleRowIds.some((id) => selectedRowIds.has(id));

  const matchButtonLabel =
    selectedCount > 1
      ? `Match Selected SKUs (${selectedCount})`
      : selectedCount === 1
        ? 'Match Selected SKU (1)'
        : 'Match Selected SKU';

  return (
    <section
      aria-label="Uploaded SKU table"
      className="border border-slate-200 rounded-lg bg-white overflow-hidden"
    >
      {/* Table toolbar: Sheet Name + Created Date/Time Box + Selection + Filter + Match */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 min-w-0">
          <h2 className="truncate max-w-[260px] sm:max-w-xs text-sm font-semibold text-slate-900" title={fileName}>
            {fileName}
          </h2>
          {pdfCreatedAt && (
            <div
              title="Exact PDF creation date and time from file metadata"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 whitespace-nowrap"
            >
              <CalendarClock className="h-3.5 w-3.5 text-blue-700 shrink-0" aria-hidden="true" />
              <span className="text-slate-500">Created:</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {pdfCreatedAt}
              </span>
            </div>
          )}
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-xs tabular-nums text-slate-600">
            Showing {filteredRows.length} of {rows.length}
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-xs tabular-nums font-medium text-blue-700">
            {selectedCount} selected
          </span>
          {selectedCount > 0 && (
            <button
              type="button"
              onClick={onClearSelection}
              disabled={isMatching}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 hover:underline whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Manual Select / Full Selection control beside Filter */}
          <div
            role="group"
            aria-label="SKU selection mode"
            className="flex items-center gap-0.5 rounded-md border border-slate-200 bg-white p-0.5"
          >
            <button
              type="button"
              onClick={onSelectModeManual}
              disabled={isMatching}
              className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                selectionMode === 'manual'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Manual Select
            </button>
            <button
              type="button"
              onClick={onSelectAll}
              disabled={isMatching || rows.length === 0}
              className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                selectionMode === 'all' && selectedCount === rows.length
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Select All ({rows.length})
            </button>
          </div>

          {/* Search filter */}
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter SKU, brand, or S.No."
              aria-label="Filter SKU rows"
              className="h-9 w-52 rounded-md border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
          </div>

          {/* Page filter */}
          {pageCount > 1 && (
            <div
              role="group"
              aria-label="Filter by PDF page"
              className="flex items-center gap-0.5 rounded-md border border-slate-200 bg-white p-0.5"
            >
              <button
                type="button"
                onClick={() => setPageFilter('all')}
                className={`rounded px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  pageFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All
              </button>
              {pageNumbers.map((page) => (
                <button
                  key={page}
                  type="button"
                  onClick={() => setPageFilter(page)}
                  className={`rounded px-2 py-1.5 font-mono text-xs tabular-nums font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    pageFilter === page
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  P{page}
                </button>
              ))}
            </div>
          )}

          {/* Primary Match Selected SKU action */}
          <button
            type="button"
            onClick={onMatchSelected}
            disabled={isMatching || selectedCount === 0}
            title={
              !hasValidFolder
                ? 'Click to configure your Google Drive folder in Setup'
                : undefined
            }
            className="inline-flex h-9 items-center gap-2 rounded-md bg-blue-700 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isMatching ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Matching…
              </>
            ) : (
              matchButtonLabel
            )}
          </button>

          {/* Bulk Downloads button right beside Match Selected SKUs once images are matched */}
          {matchedCount > 0 && (
            <button
              type="button"
              onClick={onOpenDownloads}
              disabled={isMatching}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Downloads ({matchedCount})
            </button>
          )}
        </div>
      </div>

      {/* Data table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th scope="col" className="w-12 px-4 py-3 text-center">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  ref={(input) => {
                    if (input) {
                      input.indeterminate = someVisibleSelected;
                    }
                  }}
                  onChange={(event) => onToggleVisibleRows(visibleRowIds, event.target.checked)}
                  aria-label={
                    allVisibleSelected ? 'Deselect all visible rows' : 'Select all visible rows'
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer accent-blue-700"
                />
              </th>
              <th scope="col" className="w-16 px-3 py-3 text-right">
                S.No.
              </th>
              <th scope="col" className="min-w-[230px] px-4 py-3">
                SKU
              </th>
              <th scope="col" className="min-w-[210px] px-4 py-3">
                Item Name
              </th>
              <th scope="col" className="w-36 px-4 py-3">
                Brand
              </th>
              <th scope="col" className="w-20 px-4 py-3 text-right">
                Qty
              </th>
              <th scope="col" className="w-64 px-4 py-3">
                Image
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-6 py-10 text-center text-sm text-slate-500">
                  No rows match &ldquo;{searchQuery}&rdquo;.
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const isSelected = selectedRowIds.has(row.rowId);
                const rowMatch = matchResults[row.rowId];
                const previewSrc = rowMatch?.originalImageUrl || rowMatch?.thumbnailUrl;

                return (
                  <tr
                    key={row.rowId}
                    onClick={() => onToggleRow(row.rowId)}
                    className={`transition-colors cursor-pointer ${
                      isSelected ? 'bg-blue-50/40' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td
                      className="px-4 py-3 text-center align-middle"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleRow(row.rowId)}
                        aria-label={`Select SKU ${row.sku}`}
                        className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer accent-blue-700"
                      />
                    </td>

                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-500 align-middle">
                      {row.serialNo}
                    </td>

                    <td className="px-4 py-3 align-middle">
                      <div className="font-mono text-xs font-medium text-slate-900 break-all">
                        {row.sku}
                      </div>
                    </td>

                    <td className="px-4 py-3 font-mono text-xs text-slate-600 break-all align-middle">
                      {row.itemName}
                    </td>

                    <td className="px-4 py-3 text-xs text-slate-700 align-middle">
                      {row.brand || '—'}
                    </td>

                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums font-medium text-slate-900 align-middle">
                      {row.qty || '—'}
                    </td>

                    <td
                      className="px-4 py-3 align-middle"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {rowMatch?.status === 'searching' ? (
                        <div className="flex items-center gap-2 text-xs text-slate-600">
                          <Loader2
                            className="h-4 w-4 animate-spin text-blue-700 shrink-0"
                            aria-hidden="true"
                          />
                          <span>Searching Drive…</span>
                        </div>
                      ) : rowMatch?.status === 'matched' && rowMatch.file ? (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onOpenFullImage(row.rowId)}
                            aria-label={`Open full-resolution image for ${row.sku}`}
                            className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-white transition-colors hover:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 cursor-zoom-in"
                          >
                            {previewSrc ? (
                              <img
                                src={previewSrc}
                                alt={`Matched product image for SKU ${row.sku}`}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                onError={() => {
                                  if (!rowMatch.originalImageUrl) {
                                    onThumbnailFallback(row.rowId);
                                  }
                                }}
                                className="h-full w-full object-contain p-0.5 transition-transform duration-150 group-hover:scale-105"
                              />
                            ) : (
                              <span className="flex h-full w-full items-center justify-center text-slate-400">
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              </span>
                            )}
                            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-900/0 opacity-0 transition-opacity group-hover:bg-slate-900/25 group-hover:opacity-100">
                              <Expand className="h-4 w-4 text-white drop-shadow" aria-hidden="true" />
                            </span>
                          </button>

                          <div className="min-w-0">
                            <div className="truncate font-mono text-xs font-medium text-emerald-700">
                              {rowMatch.file.name}
                            </div>
                            <button
                              type="button"
                              onClick={() => onOpenFullImage(row.rowId)}
                              className="mt-1 inline-flex items-center text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap cursor-pointer"
                            >
                              Open full resolution
                            </button>
                          </div>
                        </div>
                      ) : rowMatch?.status === 'not_found' ? (
                        <div className="flex items-center gap-2 text-xs font-medium text-red-700">
                          <ImageOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Image Not Found</span>
                        </div>
                      ) : rowMatch?.status === 'error' ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-red-700">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="line-clamp-2">{rowMatch.errorMessage}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onMatchSingleRow(row)}
                            className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                          >
                            Retry lookup
                          </button>
                        </div>
                      ) : isSelected ? (
                        <span className="text-xs text-blue-700 font-medium">Ready to match</span>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
